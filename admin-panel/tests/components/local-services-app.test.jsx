import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { API, server } from "../msw/server";
import { renderWithProviders } from "../utils/render";
import { LocalServicesAppView } from "@/features/local-services-app/LocalServicesAppView";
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

const PATH = `${API}/admin/settings/local-services-app`;
const id = (n) => `22222222-2222-4222-8222-00000000000${n}`;
const SERVICES = [
  { publicId: id(1), name: "AC Repair", category: { name: "Appliances" } },
  { publicId: id(2), name: "Home Cleaning", category: { name: "Cleaning" } },
];

function backend(initial = {}) {
  const state = { popularServices: [], trust: null, help: null, version: "default", canEdit: true, puts: [], ...initial };
  const view = () => ({
    popularServices: state.popularServices,
    trust: state.trust,
    help: state.help,
    version: state.version,
    updatedAt: null,
    updatedBy: null,
    canEdit: state.canEdit,
  });
  server.use(
    http.get(PATH, () => HttpResponse.json({ success: true, message: "ok", data: view() })),
    http.put(PATH, async ({ request }) => {
      const body = await request.json();
      state.puts.push(body);
      if (body.expectedVersion !== state.version) {
        return HttpResponse.json({ success: false, message: "This page was changed by someone else.", code: "SETTINGS_CHANGED" }, { status: 409 });
      }
      state.popularServices = body.popularServiceIds.map((pid) => {
        const s = SERVICES.find((x) => x.publicId === pid);
        return { publicId: pid, name: s.name, categoryName: s.category.name, visible: true };
      });
      state.trust = body.trust;
      state.help = body.help;
      state.version = "v2";
      return HttpResponse.json({ success: true, message: "Saved", data: { ...view(), changed: [] } });
    }),
    http.get(`${API}/admin/services`, () =>
      HttpResponse.json({ success: true, message: "ok", data: { items: SERVICES, pagination: { page: 1, pageSize: 10, total: 2 } } })
    )
  );
  return state;
}

const save = () => screen.getByRole("button", { name: "Save and publish" });
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("Local Services app page", () => {
  it("chooses and orders popular services; empty pages stay unpublished", async () => {
    const state = backend();
    const user = userEvent.setup();
    renderWithProviders(<LocalServicesAppView />);
    await user.click(await screen.findByRole("button", { name: "Add AC Repair" }));
    await user.click(screen.getByRole("button", { name: "Add Home Cleaning" }));
    await user.click(screen.getByRole("button", { name: "Move Home Cleaning up" }));
    const chosen = within(screen.getByRole("list", { name: "Chosen services" })).getAllByRole("listitem");
    expect(chosen.map((li) => li.textContent)).toEqual([expect.stringContaining("Home Cleaning"), expect.stringContaining("AC Repair")]);
    expect(screen.queryByRole("button", { name: "Add AC Repair" })).toBeNull();

    await user.click(save());
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    expect(state.puts).toEqual([{ popularServiceIds: [id(2), id(1)], trust: null, help: null, expectedVersion: "default" }]);
    expect(screen.getAllByText("Not published yet")).toHaveLength(2);
  });

  it("checks and saves the Trust and Help pages", async () => {
    const state = backend();
    const user = userEvent.setup();
    renderWithProviders(<LocalServicesAppView />);
    await screen.findByLabelText("Trust text");
    type("Trust text", "Too short");
    type("WhatsApp number", "9876543210");
    await user.click(screen.getByRole("button", { name: "Add a question" }));
    await user.click(save());
    expect(await screen.findByText("Text must be at least 20 characters")).toBeInTheDocument();
    expect(screen.getByText(/with country code/)).toBeInTheDocument();
    expect(screen.getByText("Write the question")).toBeInTheDocument();
    expect(state.puts).toHaveLength(0);

    type("Trust text", "Every provider is approved by our team.");
    type("WhatsApp number", "+91 98765 43210");
    type("Question 1", "How do I cancel?");
    type("Answer 1", "Open My Bookings.");
    await user.click(save());
    await waitFor(() => expect(state.puts).toHaveLength(1));
    expect(state.puts[0]).toMatchObject({
      trust: { title: "Why trust us", content: "Every provider is approved by our team." },
      help: { phone: null, whatsapp: "+919876543210", email: null, hours: null, faqs: [{ question: "How do I cancel?", answer: "Open My Bookings." }] },
    });
    await waitFor(() => expect(screen.getAllByText("Live in the app")).toHaveLength(2));
  });

  it("keeps the typed text when someone else saved first, and can reload", async () => {
    const state = backend();
    const user = userEvent.setup();
    renderWithProviders(<LocalServicesAppView />);
    await screen.findByLabelText("Support phone");
    type("Support phone", "98765 43210");
    state.version = "v9";
    state.help = { phone: "1800 123 456", whatsapp: null, email: null, hours: null, faqs: [] };
    await user.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("changed by someone else");
    expect(screen.getByLabelText("Support phone")).toHaveValue("98765 43210");
    await user.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.getByLabelText("Support phone")).toHaveValue("1800 123 456"));
  });

  it("is read-only for other admins", async () => {
    session.access = { permissions: ["services.approve"], isSuperAdmin: false };
    backend({ canEdit: false, popularServices: [{ publicId: id(1), name: "AC Repair", categoryName: "Appliances", visible: false }] });
    renderWithProviders(<LocalServicesAppView />);
    expect(await screen.findByRole("note")).toHaveTextContent("Only a Super Admin can change it");
    expect(screen.getByText("Hidden in app")).toBeInTheDocument();
    expect(screen.getByLabelText("Trust text")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save and publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove AC Repair" })).toBeNull();
  });
});
