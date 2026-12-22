import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { API, server } from "../msw/server";
import { renderWithProviders } from "../utils/render";
import { PrivacyPolicyView } from "@/features/privacy-policy/PrivacyPolicyView";
import { NAV_ITEMS } from "@/constants/navigation";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const session = vi.hoisted(() => ({ access: { permissions: [], isSuperAdmin: true } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: [], isSuperAdmin: true };
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

const PATH = `${API}/admin/settings/privacy-policy`;
const POLICY = {
  title: "Privacy Policy",
  content: "This policy explains how we use your information.\n\n## Contact\nWrite to us at any time.",
  effectiveDate: "2027-01-01",
};

/** In-memory stand-in for the admin endpoint, with the version check. */
function policyBackend({ policy = null, canEdit = true } = {}) {
  const state = { policy, version: policy ? "v1" : "default", puts: [] };
  const view = () => ({
    policy: state.policy,
    version: state.version,
    updatedAt: state.policy ? "2026-12-21T09:00:00.000Z" : null,
    updatedBy: state.policy ? { fullName: "Asha Roy" } : null,
    canEdit,
  });
  server.use(
    http.get(PATH, () => HttpResponse.json({ success: true, message: "ok", data: view() })),
    http.put(PATH, async ({ request }) => {
      const { expectedVersion, ...next } = await request.json();
      state.puts.push({ expectedVersion, ...next });
      if (expectedVersion !== state.version) {
        return HttpResponse.json({ success: false, message: "The privacy policy was changed by someone else.", code: "SETTINGS_CHANGED" }, { status: 409 });
      }
      state.policy = next;
      state.version = "v2";
      return HttpResponse.json({ success: true, message: "ok", data: { ...view(), changed: ["content"] } });
    })
  );
  return state;
}

const save = () => screen.getByRole("button", { name: "Save and publish" });
const publish = async (user) => {
  await user.click(save());
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Publish" }));
};

describe("Privacy Policy page", () => {
  it("is in the sidebar for every admin", () => {
    expect(NAV_ITEMS.find((i) => i.key === "privacy-policy")).toMatchObject({ href: "/dashboard/privacy-policy", permissions: [], available: true });
  });

  it("publishes the first policy after a confirmation", async () => {
    const state = policyBackend();
    const user = userEvent.setup();
    renderWithProviders(<PrivacyPolicyView />);
    expect(await screen.findByText("Not published yet")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Text"), { target: { value: POLICY.content } });
    const preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByText("Contact")).toBeInTheDocument(); // the "## " heading, without the marks

    await user.click(save());
    expect(await screen.findByText("Choose the effective date")).toBeInTheDocument();
    expect(state.puts).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Effective from"), { target: { value: POLICY.effectiveDate } });
    await publish(user);
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    expect(state.puts).toEqual([{ ...POLICY, expectedVersion: "default" }]);
    expect(await screen.findByText("Live in the app")).toBeInTheDocument();
    await waitFor(() => expect(save()).toBeDisabled());
  });

  it("keeps the typed text when someone else saved first, and can reload", async () => {
    const state = policyBackend({ policy: POLICY });
    const user = userEvent.setup();
    renderWithProviders(<PrivacyPolicyView />);
    await waitFor(() => expect(screen.getByLabelText("Text")).toHaveValue(POLICY.content));

    state.version = "v9";
    state.policy = { ...POLICY, title: "Newer title" };
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "My title" } });
    await publish(user);
    expect(await screen.findByRole("alert")).toHaveTextContent("changed by someone else");
    expect(screen.getByLabelText("Title")).toHaveValue("My title");
    expect(save()).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Reload current policy" }));
    await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue("Newer title"));
  });

  it("is read-only for other admins", async () => {
    session.access = { permissions: [], isSuperAdmin: false };
    policyBackend({ policy: POLICY, canEdit: false });
    renderWithProviders(<PrivacyPolicyView />);
    expect(await screen.findByRole("note")).toHaveTextContent("Only a Super Admin can change it");
    expect(screen.getByLabelText("Text")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save and publish" })).toBeNull();
  });
});
