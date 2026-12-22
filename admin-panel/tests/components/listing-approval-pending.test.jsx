// Phase 6.10 bug fix: the listing approval confirmation must show its loading state
// (ConfirmDialog `pending`) and must not send a second decision while one is running.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { API, server } from "../msw/server";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { ServiceListingDetailView } from "@/features/service-listings/ServiceListingDetailView";
import { PendingApprovalsView } from "@/features/service-listings/PendingApprovalsView";
import { ServiceListingsView } from "@/features/service-listings/ServiceListingsView";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const session = vi.hoisted(() => ({ access: { permissions: ["services.approve"], isSuperAdmin: false } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const SVC = "22222222-2222-4222-8222-0000000000b1";

const listing = {
  id: 9,
  title: "Plumbing by Demo",
  slug: "plumbing-by-demo",
  description: "Taps and pipes",
  serviceType: "LOCAL",
  status: "PENDING_APPROVAL",
  pricing: { pricingModel: "FIXED", basePrice: "299.00", currency: "INR" },
  location: { latitude: null, longitude: null, serviceRadiusKm: "10.00" },
  approval: { note: null, approvedAt: null, everApproved: false },
  catalog: {
    publicId: SVC,
    name: "Plumbing",
    slug: "plumbing",
    status: "ACTIVE",
    isPublished: true,
    category: { id: 3, name: "Home Repairs", isActive: true },
    defaultPricing: { pricingType: "QUOTE", price: null, currency: "INR" },
    eligibleForListings: true,
    unavailableReasons: [],
  },
  provider: { providerId: 8, userPublicId: "11111111-1111-4111-8111-000000000008", fullName: "Demo Provider", displayName: "Demo Plumbing", verificationStatus: "APPROVED" },
  images: [],
  createdAt: "2026-12-16T10:00:00.000Z",
  updatedAt: "2026-12-16T10:05:00.000Z",
};

/** Listing API whose decision response is held until release() is called. */
function heldDecisionBackend() {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const calls = { decide: [] };
  const ok = (data) => HttpResponse.json({ success: true, message: "OK", data });
  const handlers = [
    http.get(`${API}/admin/service-listings`, () =>
      ok({ items: [listing], pagination: { page: 1, pageSize: 20, total: 1 }, counts: { total: 1, pendingApproval: 1 } })
    ),
    http.get(`${API}/admin/service-listings/:id`, () => ok({ listing })),
    http.get(`${API}/admin/service-categories`, () => ok({ items: [], pagination: { page: 1, pageSize: 50, total: 0 } })),
    http.get(`${API}/admin/services`, () => ok({ items: [], pagination: { page: 1, pageSize: 50, total: 0 } })),
    http.get(`${API}/admin/settings/provider-coverage`, () =>
      ok({
        settings: { defaultRadiusKm: 10, maxRadiusKm: 50, maxAreasPerListing: 5, allowProviderCoverageUpdatesAfterApproval: true },
        source: "default",
        version: "default",
        canEdit: false,
      })
    ),
    http.post(`${API}/admin/service-listings/:id/decision`, async ({ request }) => {
      calls.decide.push(await request.json());
      await gate;
      return ok({ listing: { ...listing, status: "PUBLISHED" } });
    }),
  ];
  return { handlers, calls, release: () => release() };
}

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: ["services.approve"], isSuperAdmin: false };
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

const SCREENS = [
  ["listing detail", "/dashboard/service-listings/9", () => <ServiceListingDetailView listingId="9" />],
  ["Pending Approvals", "/dashboard/service-listings/pending-approvals", () => <PendingApprovalsView />],
  ["Service Listings", "/dashboard/service-listings", () => <ServiceListingsView />],
];

describe("Listing approval dialog: loading state while the request runs", () => {
  it.each(SCREENS)("%s: shows the spinner, blocks a second click, then closes", async (_name, path, render) => {
    navigation.reset(path, "");
    const backend = heldDecisionBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(render());

    await user.click((await screen.findAllByRole("button", { name: "Approve" }))[0]);
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Approve" });
    await user.click(confirm);

    await waitFor(() => expect(backend.calls.decide).toHaveLength(1));
    // Pending: confirm and cancel are disabled and the spinner is shown.
    await waitFor(() => expect(confirm).toBeDisabled());
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(dialog.querySelector(".animate-spin")).not.toBeNull();
    expect(within(dialog).getByRole("textbox")).toBeDisabled();

    // A second click (or Enter) sends nothing more.
    await user.click(confirm);
    await user.keyboard("{Enter}");
    expect(backend.calls.decide).toHaveLength(1);

    backend.release();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(toasts.success).toHaveBeenCalledWith("Listing approved.");
    expect(backend.calls.decide).toEqual([{ decision: "APPROVE" }]);
  });
});
