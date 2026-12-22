import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "../msw/server";
import { SERVICE_ITEMS, SVC_ID_1, SVC_ID_2, serviceCatalogBackend } from "../msw/services";
import { renderWithProviders } from "../utils/render";
import { navigation } from "../utils/navigation";
import { ServiceDetailView } from "@/features/services/ServiceDetailView";
import { ServiceListingsCard, listingFlags } from "@/features/services/ServiceListingsCard";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);

const session = vi.hoisted(() => ({ access: { permissions: [], isSuperAdmin: true } }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  navigation.reset(`/dashboard/services/${SVC_ID_1}`, "");
  toasts.success.mockClear();
  toasts.error.mockClear();
});
afterEach(() => clearAccessToken());

const rowFor = (table, title) => within(table).getByText(title).closest("tr");

describe("Provider listings on the service detail page", () => {
  it("shows provider pricing separately from the catalog default pricing, with statuses and flags", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    renderWithProviders(<ServiceDetailView publicId={SVC_ID_1} />);

    const table = await screen.findByRole("table", { name: "Provider listings" });
    expect(screen.getByTestId("catalog-default-price")).toHaveTextContent("INR 1499.00");
    expect(screen.getByText("Accepting listings")).toBeInTheDocument();

    const asha = rowFor(table, "Deep clean by Asha");
    expect(within(asha).getByText("INR 1299.00")).toBeInTheDocument();
    expect(within(asha).getByText("Pending approval")).toBeInTheDocument();
    expect(within(asha).getByText("Awaiting approval")).toBeInTheDocument();

    const ravi = rowFor(table, "Hourly cleaning by Ravi");
    expect(within(ravi).getByText("INR 350.00")).toBeInTheDocument();
    expect(within(ravi).getByText("Hourly rate")).toBeInTheDocument();
    expect(within(ravi).getByRole("button", { name: "Deactivate Hourly cleaning by Ravi" })).toBeInTheDocument();

    const mina = rowFor(table, "Cleaning by Mina");
    expect(within(mina).getByText("Quote")).toBeInTheDocument();
    expect(within(mina).getByText("Provider not approved")).toBeInTheDocument();
    expect(within(mina).getByRole("button", { name: "Approve Cleaning by Mina" })).toBeDisabled();

    expect(backend.calls.listings[0].publicId).toBe(SVC_ID_1);
  });

  it("approves a pending listing and sends the decision to the backend", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceListingsCard publicId={SVC_ID_1} />);

    const table = await screen.findByRole("table", { name: "Provider listings" });
    await user.click(within(table).getByRole("button", { name: "Approve Deep clean by Asha" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    await waitFor(() => expect(backend.calls.decisions).toEqual([{ id: 101, body: { decision: "APPROVE" } }]));
    expect(toasts.success).toHaveBeenCalledWith("Listing approved.");
    await waitFor(() => expect(within(rowFor(table, "Deep clean by Asha")).getByText("Published")).toBeInTheDocument());
  });

  it("requires a reason to reject, and deactivating a live listing sends REJECT with the note", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceListingsCard publicId={SVC_ID_1} />);

    const table = await screen.findByRole("table", { name: "Provider listings" });
    await user.click(within(table).getByRole("button", { name: "Deactivate Hourly cleaning by Ravi" }));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Deactivate" });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Reason (shown to the provider)"), "Customer complaints");
    await user.click(confirm);

    await waitFor(() =>
      expect(backend.calls.decisions).toEqual([{ id: 102, body: { decision: "REJECT", note: "Customer complaints" } }])
    );
    expect(toasts.success).toHaveBeenCalledWith("Listing rejected.");
  });

  it("filters by listing status", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    const user = userEvent.setup();
    renderWithProviders(<ServiceListingsCard publicId={SVC_ID_1} />);
    await screen.findByRole("table", { name: "Provider listings" });

    await user.selectOptions(screen.getByRole("combobox", { name: "Listing status" }), "PUBLISHED");
    await waitFor(() => expect(backend.calls.listings.at(-1).query.status).toBe("PUBLISHED"));
    await waitFor(() => expect(screen.queryByText("Deep clean by Asha")).not.toBeInTheDocument());
    expect(screen.getByText("Hourly cleaning by Ravi")).toBeInTheDocument();
  });

  it("flags an inactive/unpublished catalog service and shows the empty state", async () => {
    const backend = serviceCatalogBackend();
    server.use(...backend.handlers);
    renderWithProviders(<ServiceListingsCard publicId={SVC_ID_2} />);

    expect(await screen.findByText("No provider listings yet")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Not accepting listings: service inactive, service unpublished, category inactive");
  });

  it("listingFlags marks live listings hidden when the catalog service is unavailable", () => {
    const listing = { status: "PUBLISHED", provider: { verificationStatus: "APPROVED" } };
    expect(listingFlags(listing, { eligibleForListings: true })).toEqual([]);
    expect(listingFlags(listing, { eligibleForListings: false })).toEqual(["Hidden: service unavailable"]);
    expect(listingFlags({ status: "PAUSED", provider: { verificationStatus: "APPROVED" } }, { eligibleForListings: true })).toEqual(["Not live"]);
    expect(SERVICE_ITEMS[0].price).toBe("1499.00");
  });
});
