import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { API, server } from "../msw/server";
import { renderWithProviders } from "../utils/render";
import { NAV_ITEMS } from "@/constants/navigation";
import { CommissionView } from "@/features/commissions/CommissionView";
import { exampleText } from "@/features/commissions/commission-schema";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts, Toaster: () => null }));

const URL = `${API}/admin/settings/commission`;
const rule = (commissionPercent, isActive = true) => ({
  commissionPercent,
  isActive,
  effectiveFrom: "2026-12-28T08:00:00.000Z",
  effectiveUntil: isActive ? null : "2026-12-28T09:00:00.000Z",
});
const view = (history) => ({
  commissionPercent: history[0]?.commissionPercent ?? null,
  limits: { min: 0, max: 50 },
  version: history.length ? String(history.length) : "none",
  history,
});
const backend = (history = []) => {
  const puts = [];
  let current = view(history);
  server.use(
    http.get(URL, () => HttpResponse.json({ success: true, data: current })),
    http.put(URL, async ({ request }) => {
      const body = await request.json();
      puts.push(body);
      if (body.expectedVersion !== current.version) {
        return HttpResponse.json({ success: false, message: "The commission was changed by someone else", code: "SETTINGS_CHANGED" }, { status: 409 });
      }
      current = view([rule(body.commissionPercent.toFixed(2)), ...current.history.map((h) => ({ ...h, isActive: false }))]);
      return HttpResponse.json({ success: true, data: { ...current, changed: true } });
    })
  );
  return { puts, changeElsewhere: () => (current = view([rule("15.00"), rule("10.00", false)])) };
};
const type = async (user, value) => {
  const input = await screen.findByLabelText("Commission");
  await user.clear(input);
  await user.type(input, value);
  await user.click(screen.getByRole("button", { name: "Save commission" }));
};

beforeEach(() => setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 }));
afterEach(() => clearAccessToken());

describe("Service commission", () => {
  it("is in the sidebar for commissions.manage", () => {
    expect(NAV_ITEMS.find((i) => i.key === "commissions")).toMatchObject({ href: "/dashboard/commissions", permissions: ["commissions.manage"], available: true });
    expect(exampleText("12.5")).toBe("On a ₹1,000 job: platform ₹125, provider ₹875.");
  });

  it("validates, asks first, then saves the new percentage", async () => {
    const { puts } = backend();
    const user = userEvent.setup();
    renderWithProviders(<CommissionView />);
    expect(await screen.findByText("Now: Not set (no commission)")).toBeInTheDocument();
    await type(user, "60");
    expect(await screen.findByText("Must be at most 50%")).toBeInTheDocument();
    await type(user, "12.5");
    const dialog = await screen.findByRole("alertdialog");
    expect(puts).toEqual([]);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(puts).toEqual([{ commissionPercent: 12.5, expectedVersion: "none" }]));
    expect(await screen.findByText("Now: 12.5%")).toBeInTheDocument();
    expect(toasts.success).toHaveBeenCalledWith("Service Commission saved.");
  });

  it("offers a reload when someone else changed it", async () => {
    const b = backend([rule("10.00")]);
    const user = userEvent.setup();
    renderWithProviders(<CommissionView />);
    await screen.findByText("Now: 10%");
    b.changeElsewhere();
    await type(user, "20");
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("button", { name: "Reload current value" }));
    await waitFor(() => expect(screen.getByLabelText("Commission")).toHaveValue("15"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
