import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { NAV_GROUPS } from "@/constants/navigation";
import { PERMISSIONS } from "@/constants/permissions";
import { filterNavigation } from "@/lib/auth/permissions";
import { AdminLayout } from "@/components/layout/AdminLayout";
import { SidebarNav, findActiveNavKey } from "@/components/layout/SidebarNav";
import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { ServiceListingsView } from "@/features/service-listings/ServiceListingsView";
import { PendingApprovalsView } from "@/features/service-listings/PendingApprovalsView";
import { ServiceListingDetailView } from "@/features/service-listings/ServiceListingDetailView";
import { API, server } from "../msw/server";
import { renderWithProviders } from "../utils/render";
import { setAccessToken } from "@/lib/auth/token-store";

const { toasts, navState, session } = vi.hoisted(() => ({
  toasts: { success: vi.fn(), error: vi.fn() },
  navState: { pathname: "/dashboard/service-listings", search: "", push: vi.fn(), replace: vi.fn() },
  session: {
    access: { permissions: ["services.approve"], isSuperAdmin: false },
    admin: { fullName: "Test Admin", roles: ["ADMIN"] },
  },
}));

vi.mock("sonner", () => ({ toast: toasts }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push, replace: navState.replace }),
  usePathname: () => navState.pathname,
  useSearchParams: () => new URLSearchParams(navState.search),
  useParams: () => ({ id: "1" }),
}));
vi.mock("@/features/auth/AdminSessionProvider", () => ({
  useAdminAccess: () => session.access,
  useAdminSession: () => ({ admin: session.admin, access: session.access, signOut: vi.fn() }),
}));

const SERVICE_ID = "1aa5c7b4-c5f2-45d7-8118-9c8fbf47aafd";

function makeListing(over = {}) {
  return {
    id: 1,
    title: "AC Repair & Servicing",
    slug: "ac-repair-servicing-abcd1234",
    description: "I am an AC mechanic",
    serviceType: "LOCAL",
    status: "PENDING_APPROVAL",
    pricing: { pricingModel: "FIXED", basePrice: "200.00", currency: "INR" },
    location: { latitude: null, longitude: null, serviceRadiusKm: 10 },
    approval: { note: null, approvedAt: null, everApproved: false },
    catalog: {
      publicId: SERVICE_ID,
      name: "AC Repair & Servicing",
      slug: "ac-repair-servicing",
      status: "ACTIVE",
      isPublished: true,
      category: { id: 2, name: "AC Repair", isActive: true },
      defaultPricing: { pricingType: "QUOTE", price: null, currency: "INR" },
      eligibleForListings: true,
      unavailableReasons: [],
    },
    provider: {
      providerId: 1,
      userPublicId: "user-1",
      fullName: "Swagata Chatterjee",
      displayName: "Swagata Chatterjee Provider",
      verificationStatus: "APPROVED",
      headline: "I am a AC service provider",
      bio: "I am a AC mechanic",
      experienceYears: 2,
      serviceArea: "Andul Chowdhury Para",
      availableTimings: "6 days ( 10 am to 7 pm )",
    },
    images: [],
    createdAt: "2026-12-16T10:00:00.000Z",
    updatedAt: "2026-12-16T10:05:00.000Z",
    ...over,
  };
}

function setupListingsBackend(initialItems = [makeListing()], { error = false } = {}) {
  let items = initialItems.map((i) => ({ ...i }));
  const calls = { list: [], decide: [] };

  const handlers = [
    http.get(`${API}/admin/service-categories`, () =>
      HttpResponse.json({
        success: true,
        message: "OK",
        data: { items: [{ id: 2, name: "AC Repair", slug: "ac-repair", isActive: true }], pagination: { page: 1, pageSize: 50, total: 1 } },
      })
    ),
    http.get(`${API}/admin/services`, () =>
      HttpResponse.json({
        success: true,
        message: "OK",
        data: { items: [{ publicId: SERVICE_ID, name: "AC Repair & Servicing" }], pagination: { page: 1, pageSize: 50, total: 1 } },
      })
    ),
    http.get(`${API}/admin/service-listings`, ({ request }) => {
      if (error) return HttpResponse.json({ success: false, message: "Database error" }, { status: 500 });
      const url = new URL(request.url);
      const q = (url.searchParams.get("q") || "").toLowerCase();
      const status = url.searchParams.get("status") || "";
      const categoryId = url.searchParams.get("categoryId") || "";
      const servicePublicId = url.searchParams.get("servicePublicId") || "";
      const page = Number(url.searchParams.get("page") || 1);
      const pageSize = Number(url.searchParams.get("pageSize") || 20);
      calls.list.push({ q, status, categoryId, servicePublicId, page, pageSize });

      const filtered = items.filter((item) => {
        if (status && item.status !== status) return false;
        if (categoryId && String(item.catalog?.category?.id) !== categoryId) return false;
        if (servicePublicId && item.catalog?.publicId !== servicePublicId) return false;
        if (q) {
          const hay = `${item.provider?.fullName} ${item.provider?.displayName} ${item.title} ${item.catalog?.name}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      const start = (page - 1) * pageSize;
      return HttpResponse.json({
        success: true,
        message: "OK",
        data: {
          items: filtered.slice(start, start + pageSize),
          pagination: { page, pageSize, total: filtered.length },
          counts: {
            total: items.length,
            pendingApproval: items.filter((i) => i.status === "PENDING_APPROVAL").length,
          },
        },
      });
    }),
    http.get(`${API}/admin/service-listings/:id`, ({ params }) => {
      const found = items.find((i) => String(i.id) === String(params.id));
      if (!found) return HttpResponse.json({ success: false, message: "Service listing not found", code: "LISTING_NOT_FOUND" }, { status: 404 });
      return HttpResponse.json({ success: true, message: "OK", data: { listing: found } });
    }),
    http.post(`${API}/admin/service-listings/:id/decision`, async ({ params, request }) => {
      const body = await request.json();
      calls.decide.push({ id: params.id, ...body });
      items = items.map((i) =>
        String(i.id) === String(params.id)
          ? {
              ...i,
              status: body.decision === "APPROVE" ? "PUBLISHED" : "REJECTED",
              approval: {
                note: body.note ?? null,
                approvedAt: body.decision === "APPROVE" ? "2026-12-16T12:00:00.000Z" : i.approval.approvedAt,
                everApproved: body.decision === "APPROVE" || i.approval.everApproved,
              },
            }
          : i
      );
      const updated = items.find((i) => String(i.id) === String(params.id));
      return HttpResponse.json({ success: true, message: "OK", data: { listing: updated } });
    }),
  ];

  return { handlers, calls };
}

beforeEach(() => {
  vi.clearAllMocks();
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  navState.pathname = "/dashboard/service-listings";
  navState.search = "";
  session.access = { permissions: ["services.approve"], isSuperAdmin: false };
  session.admin = { fullName: "Test Admin", roles: ["ADMIN"] };
});

describe("Sidebar navigation & live badges", () => {
  it("activates Service Listings and Pending Approvals without activating Service Providers or Provider Approvals", () => {
    const servicesGroup = NAV_GROUPS.find((g) => g.key === "services");
    const byKey = Object.fromEntries(servicesGroup.items.map((i) => [i.key, i]));
    expect(byKey["service-listings"].available).toBe(true);
    expect(byKey["service-listing-pending-approvals"].available).toBe(true);
    expect(byKey.providers.available).toBe(true);
    expect(byKey["provider-approvals"].available).toBe(true);
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/providers")).toBe("providers");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/providers", "status=PENDING")).toBe("provider-approvals");

    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/service-listings")).toBe("service-listings");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/service-listings/pending-approvals")).toBe("service-listing-pending-approvals");
    expect(findActiveNavKey(NAV_GROUPS, "/dashboard/service-listings/1")).toBe("service-listings");
  });

  it("renders live total and pending approval badge counts in the sidebar and hides them without permission", async () => {
    server.use(
      ...setupListingsBackend([
        makeListing({ id: 1, status: "PENDING_APPROVAL" }),
        makeListing({ id: 2, status: "PUBLISHED" }),
        makeListing({ id: 3, status: "PAUSED" }),
      ]).handlers
    );

    const groups = filterNavigation(NAV_GROUPS, session.access);
    renderWithProviders(
      <AdminLayout navGroups={groups} admin={session.admin}>
        <div>Child</div>
      </AdminLayout>
    );

    expect(await screen.findByTestId("sidebar-badge-service-listings")).toHaveTextContent("3");
    expect(screen.getByTestId("sidebar-badge-service-listing-pending-approvals")).toHaveTextContent("1");

    const restricted = filterNavigation(NAV_GROUPS, { permissions: ["users.view"], isSuperAdmin: false });
    expect(restricted.some((g) => g.items.some((i) => i.key === "service-listings"))).toBe(false);
  });

  it("removes the Soon label from Service Listings", () => {
    renderWithProviders(<SidebarNav groups={NAV_GROUPS} pathname="/dashboard/service-listings" />);
    const link = screen.getByRole("link", { name: "Service Listings" });
    expect(link).toHaveAttribute("href", "/dashboard/service-listings");
    expect(within(link).queryByText("Soon")).not.toBeInTheDocument();
  });
});

describe("Service Listings page", () => {
  it("renders listings with provider pricing, status, filters, and pagination", async () => {
    const items = Array.from({ length: 21 }, (_, idx) =>
      makeListing({
        id: idx + 1,
        title: `Service ${idx + 1}`,
        status: idx === 0 ? "PENDING_APPROVAL" : "PUBLISHED",
      })
    );
    const backend = setupListingsBackend(items);
    server.use(...backend.handlers);

    const user = userEvent.setup();
    renderWithProviders(<ServiceListingsView />);

    expect(await screen.findAllByText("Swagata Chatterjee Provider")).not.toHaveLength(0);
    expect(screen.getAllByText(/INR 200\.00/).length).toBeGreaterThan(0);

    await user.selectOptions(screen.getByLabelText("Listing status"), "PENDING_APPROVAL");
    await waitFor(() => expect(navState.replace).toHaveBeenCalled());
  });

  it("shows empty and error/retry states", async () => {
    server.use(...setupListingsBackend([], { error: true }).handlers);
    renderWithProviders(<ServiceListingsView />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Database error");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();

    server.use(...setupListingsBackend([]).handlers);
    renderWithProviders(<ServiceListingsView />);
    expect(await screen.findByText("No provider listings yet")).toBeInTheDocument();
  });
});

describe("Pending Approvals page & badge refresh", () => {
  it("shows only PENDING_APPROVAL listings, approves/rejects with required reason, and refreshes sidebar badges", async () => {
    const backend = setupListingsBackend([
      makeListing({ id: 1, status: "PENDING_APPROVAL" }),
      makeListing({ id: 2, status: "PUBLISHED", provider: { ...makeListing().provider, fullName: "Already Live", displayName: "Already Live" } }),
    ]);
    server.use(...backend.handlers);
    navState.pathname = "/dashboard/service-listings/pending-approvals";

    const groups = filterNavigation(NAV_GROUPS, session.access);
    const user = userEvent.setup();
    renderWithProviders(
      <AdminLayout navGroups={groups} admin={session.admin}>
        <PendingApprovalsView />
      </AdminLayout>
    );

    expect(await screen.findByTestId("sidebar-badge-service-listing-pending-approvals")).toHaveTextContent("1");
    expect(screen.queryByText("Already Live")).not.toBeInTheDocument();

    // Test rejection reason validation
    await user.click(screen.getAllByRole("button", { name: "Reject" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(within(dialog).getByText(/at least 3 characters/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    // Approve listing
    await user.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    const approveDialog = await screen.findByRole("alertdialog");
    await user.click(within(approveDialog).getByRole("button", { name: "Approve" }));

    await waitFor(() => expect(backend.calls.decide).toHaveLength(1));
    expect(backend.calls.decide[0].decision).toBe("APPROVE");
    await waitFor(() => expect(screen.getByTestId("sidebar-badge-service-listing-pending-approvals")).toHaveTextContent("0"));
  });

  it("hides Approve button when listing is ineligible for approval", async () => {
    server.use(
      ...setupListingsBackend([
        makeListing({
          id: 5,
          status: "PENDING_APPROVAL",
          catalog: { ...makeListing().catalog, eligibleForListings: false, unavailableReasons: ["CATALOG_UNPUBLISHED"] },
        }),
      ]).handlers
    );
    renderWithProviders(<PendingApprovalsView />);
    expect(await screen.findAllByText(/unpublished/i)).not.toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Reject" }).length).toBeGreaterThan(0);
  });
});

describe("Listing Detail page & permission guard", () => {
  it("distinguishes Admin Catalog Default Pricing from Provider's Own Pricing", async () => {
    server.use(...setupListingsBackend([makeListing()]).handlers);
    renderWithProviders(<ServiceListingDetailView listingId="1" />);

    expect(await screen.findByText("Admin Catalog Default Pricing")).toBeInTheDocument();
    expect(screen.getByText("Provider's Own Pricing")).toBeInTheDocument();
    expect(screen.getByText("Quote based")).toBeInTheDocument();
    expect(screen.getByText("INR 200.00")).toBeInTheDocument();
    expect(screen.getByText("Andul Chowdhury Para")).toBeInTheDocument();
  });

  it("blocks access without services.approve permission", () => {
    session.access = { permissions: [PERMISSIONS.USERS_VIEW], isSuperAdmin: false };
    renderWithProviders(
      <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
        <div>Protected</div>
      </PermissionGuard>
    );
    expect(screen.queryByText("Protected")).not.toBeInTheDocument();
  });
});

