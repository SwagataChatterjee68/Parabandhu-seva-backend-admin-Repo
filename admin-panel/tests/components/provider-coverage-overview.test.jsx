import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { ProviderCoverageCard } from "@/features/provider-coverage/ProviderCoverageCard";
import { ServiceListingsView } from "@/features/service-listings/ServiceListingsView";
import { setAccessToken } from "@/lib/auth/token-store";
import { API, server } from "../msw/server";
import { coverageBackend } from "../msw/provider-coverage";
import { renderWithProviders } from "../utils/render";

const { session, navState, toasts } = vi.hoisted(() => ({
  session: { access: { permissions: ["roles.review", "services.approve"], isSuperAdmin: false } },
  navState: { pathname: "/dashboard/service-listings", search: "", push: vi.fn(), replace: vi.fn() },
  toasts: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("sonner", () => ({ toast: toasts }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navState.push, replace: navState.replace }),
  usePathname: () => navState.pathname,
  useSearchParams: () => new URLSearchParams(navState.search),
}));

const PROVIDER_A = "0b6d1c6e-1111-4c4c-9e9e-000000000001";
const PROVIDER_B = "0b6d1c6e-2222-4c4c-9e9e-000000000002";
const SVC_1 = "1aa5c7b4-c5f2-45d7-8118-9c8fbf47aafd";
const SVC_2 = "2bb6d8c5-d6f3-45d7-8118-9c8fbf47aafe";

function fullOverview(over = {}) {
  return {
    provider: {
      userPublicId: PROVIDER_A,
      fullName: "Swagata Chatterjee",
      displayName: "Swagata Services",
      accountStatus: "ACTIVE",
      verificationStatus: "APPROVED",
    },
    baseLocation: {
      isSet: true,
      latitude: 22.5726,
      longitude: 88.3639,
      locality: "Andul",
      city: "Howrah",
      district: "Howrah",
      state: "West Bengal",
      postalCode: "711302",
      countryCode: "IN",
      updatedAt: "2026-12-17T08:00:00.000Z",
    },
    settings: {
      defaultRadiusKm: 10,
      maxRadiusKm: 50,
      maxAreasPerListing: 5,
      allowProviderCoverageUpdatesAfterApproval: true,
      source: "stored",
      storedValueInvalid: false,
    },
    listings: [
      {
        listingId: 101,
        title: "AC Repair & Servicing",
        status: "PUBLISHED",
        approvedAt: "2026-12-16T10:00:00.000Z",
        service: { publicId: SVC_1, name: "AC Repair & Servicing" },
        categoryName: "AC Repair",
        coverageRadiusKm: 60,
        maxRadiusKm: 50,
        radiusStatus: "ABOVE_MAXIMUM",
        listingLocation: { latitude: 22.58, longitude: 88.37, isSet: true },
        effectiveCentre: "LISTING_LOCATION",
        additionalServiceAreas: {
          maxPerListing: 5,
          count: 2,
          remaining: 3,
          items: [
            {
              id: 11,
              listingId: 101,
              areaType: "LOCALITY",
              descriptiveValue: "Salt Lake Sector V",
              centre: { latitude: 22.5735, longitude: 88.4331 },
              radiusKm: 5,
              radiusStatus: "WITHIN_MAXIMUM",
              createdAt: "2026-12-17T07:00:00.000Z",
              updatedAt: "2026-12-17T07:30:00.000Z",
            },
            {
              id: 12,
              listingId: 101,
              areaType: "PIN_CODE",
              descriptiveValue: "700091",
              centre: { latitude: 22.574, longitude: 88.434 },
              radiusKm: 4,
              radiusStatus: "WITHIN_MAXIMUM",
              createdAt: "2026-12-17T07:10:00.000Z",
              updatedAt: null,
            },
          ],
        },
        createdAt: "2026-12-15T10:00:00.000Z",
        updatedAt: "2026-12-17T08:00:00.000Z",
      },
      {
        listingId: 102,
        title: "Home Cleaning",
        status: "PENDING_APPROVAL",
        approvedAt: null,
        service: { publicId: SVC_2, name: "Home Cleaning" },
        categoryName: "Cleaning",
        coverageRadiusKm: 15,
        maxRadiusKm: 50,
        radiusStatus: "WITHIN_MAXIMUM",
        listingLocation: { latitude: null, longitude: null, isSet: false },
        effectiveCentre: "PROVIDER_BASE_LOCATION",
        additionalServiceAreas: { maxPerListing: 5, count: 0, remaining: 5, items: [] },
        createdAt: "2026-12-16T10:00:00.000Z",
        updatedAt: "2026-12-17T08:00:00.000Z",
      },
      {
        listingId: 103,
        title: "Unpinned No Base",
        status: "DRAFT",
        approvedAt: null,
        service: { publicId: SVC_2, name: "Deep Cleaning" },
        categoryName: "Cleaning",
        coverageRadiusKm: 10,
        maxRadiusKm: 50,
        radiusStatus: "WITHIN_MAXIMUM",
        listingLocation: { latitude: null, longitude: null, isSet: false },
        effectiveCentre: "NO_COVERAGE_CENTRE",
        additionalServiceAreas: { maxPerListing: 5, count: 0, remaining: 5, items: [] },
        createdAt: "2026-12-16T10:00:00.000Z",
        updatedAt: "2026-12-17T08:00:00.000Z",
      },
    ],
    pagination: { page: 1, pageSize: 20, total: 3 },
    requestedServices: [
      { service: { publicId: SVC_1, name: "AC Repair & Servicing" }, coverageRadiusKm: 60, effectiveRadiusKm: 60, radiusStatus: "ABOVE_MAXIMUM" },
      { service: { publicId: SVC_2, name: "Home Cleaning" }, coverageRadiusKm: null, effectiveRadiusKm: 10, radiusStatus: "USES_DEFAULT" },
    ],
    providerWideServiceAreas: {
      source: "LEGACY_PROVIDER_WIDE",
      count: 1,
      items: [
        {
          id: 99,
          listingId: null,
          areaType: "CITY",
          descriptiveValue: "Howrah",
          centre: { latitude: 22.5958, longitude: 88.2636 },
          radiusKm: 12,
          radiusStatus: "WITHIN_MAXIMUM",
          createdAt: "2026-12-15T06:00:00.000Z",
          updatedAt: null,
        },
      ],
    },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: ["roles.review", "services.approve"], isSuperAdmin: false };
  navState.pathname = "/dashboard/service-listings";
  navState.search = "";
});

describe("Provider Coverage Overview (Phase 6.12)", () => {
  it("calls GET /api/admin/providers/:userPublicId/coverage and renders summary, base location, multiple listings, areas, legacy areas, and requested services", async () => {
    const cov = coverageBackend({ overview: fullOverview() });
    server.use(...cov.handlers);

    renderWithProviders(<ProviderCoverageCard userPublicId={PROVIDER_A} />);

    expect(await screen.findByText("Swagata Services")).toBeInTheDocument();
    expect(cov.calls.overview[0].userPublicId).toBe(PROVIDER_A);

    // Base Location
    expect(screen.getByText("Andul, Howrah, Howrah, West Bengal 711302, IN")).toBeInTheDocument();
    expect(screen.getByText("22.5726, 88.3639")).toBeInTheDocument();

    // Multiple listings + all 3 effective centres + ABOVE_MAXIMUM warning
    expect(screen.getByRole("link", { name: "AC Repair & Servicing" })).toHaveAttribute("href", "/dashboard/service-listings/101");
    expect(screen.getByText(/Saved radius \(60 km\) exceeds the current maximum \(50 km\)/)).toBeInTheDocument();
    expect(screen.getByText("Listing map pin (LISTING_LOCATION)")).toBeInTheDocument();
    expect(screen.getByText("Provider Base Location (PROVIDER_BASE_LOCATION)")).toBeInTheDocument();
    expect(screen.getByText("No coverage centre (NO_COVERAGE_CENTRE)")).toBeInTheDocument();

    // Additional Service Areas grouped under listing 101 + empty state for listing 102
    expect(screen.getByText("Additional Areas: 2 / 5")).toBeInTheDocument();
    expect(screen.getByText("3 remaining")).toBeInTheDocument();
    expect(screen.getByText("Salt Lake Sector V")).toBeInTheDocument();
    expect(screen.getByText("700091")).toBeInTheDocument();
    expect(screen.getAllByText("No Additional Service Areas for this listing.").length).toBeGreaterThan(0);

    // Legacy provider-wide areas separate
    expect(screen.getByText("Legacy Provider-wide Service Areas (1)")).toBeInTheDocument();
    expect(screen.getByText(/not counted against the per-listing limit/)).toBeInTheDocument();
    expect(screen.getByText("Howrah")).toBeInTheDocument();

    // Requested services distinguish default radius
    expect(screen.getByText("Uses default radius (10 km)")).toBeInTheDocument();
  });

  it("handles 401/403 and error retry, and enforces roles.review permission independently of services.approve", async () => {
    // 1. services.approve WITHOUT roles.review -> no overview call, no Correct radius button
    session.access = { permissions: ["services.approve"], isSuperAdmin: false };
    const covNoReview = coverageBackend({ overview: fullOverview() });
    server.use(...covNoReview.handlers);
    const view1 = renderWithProviders(<ProviderCoverageCard userPublicId={PROVIDER_A} />);
    expect(await screen.findByText(/requires the role review permission/i)).toBeInTheDocument();
    expect(covNoReview.calls.overview).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Correct radius" })).not.toBeInTheDocument();
    view1.unmount();

    // 2. roles.review WITHOUT services.approve -> overview still loads and settings from overview are shown
    session.access = { permissions: ["roles.review"], isSuperAdmin: false };
    const covReviewOnly = coverageBackend({ overview: fullOverview() });
    server.use(...covReviewOnly.handlers);
    const view2 = renderWithProviders(<ProviderCoverageCard userPublicId={PROVIDER_A} />);
    expect(await screen.findByText("Swagata Services")).toBeInTheDocument();
    expect(covReviewOnly.calls.get).toBe(0);
    expect(covReviewOnly.calls.overview).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Correct radius" }).length).toBeGreaterThan(0);
    view2.unmount();

    // 3. 403 response handled cleanly
    server.use(...coverageBackend({ overviewError: { status: 403, body: { message: "Forbidden", code: "PERMISSION_DENIED" } } }).handlers);
    const view3 = renderWithProviders(<ProviderCoverageCard userPublicId={PROVIDER_A} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden");
    view3.unmount();

    // 4. 500 error offers Retry and recovers
    let fail = true;
    server.use(
      http.get(`${API}/admin/providers/:userPublicId/coverage`, () =>
        fail
          ? HttpResponse.json({ success: false, message: "Server error", code: "INTERNAL_ERROR" }, { status: 500 })
          : HttpResponse.json({ success: true, message: "OK", data: fullOverview() })
      ),
      ...coverageBackend().handlers.filter((h) => !String(h.info?.path || "").includes("/providers/"))
    );
    const user = userEvent.setup();
    renderWithProviders(<ProviderCoverageCard userPublicId={PROVIDER_A} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Server error");
    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Swagata Services")).toBeInTheDocument();
  });

  it("clears stale provider data when switching to another provider", async () => {
    const cov = coverageBackend({
      overview: ({ userPublicId }) =>
        userPublicId === PROVIDER_A
          ? fullOverview()
          : fullOverview({
              provider: { userPublicId: PROVIDER_B, fullName: "Ravi Kumar", displayName: "Ravi Plumbing", accountStatus: "ACTIVE", verificationStatus: "APPROVED" },
              listings: [],
              pagination: { page: 1, pageSize: 20, total: 0 },
            }),
    });
    server.use(...cov.handlers);

    const view = renderWithProviders(<ProviderCoverageCard userPublicId={PROVIDER_A} />);
    expect(await screen.findByText("Swagata Services")).toBeInTheDocument();

    view.unmount();
    renderWithProviders(<ProviderCoverageCard userPublicId={PROVIDER_B} />);
    expect(await screen.findByText("Ravi Plumbing")).toBeInTheDocument();
    expect(screen.queryByText("Swagata Services")).not.toBeInTheDocument();
  });
});

describe("Provider-filtered Service Listings (Phase 6.12)", () => {
  function setupListings() {
    const allItems = [
      {
        id: 1,
        title: "AC Repair & Servicing",
        status: "PUBLISHED",
        pricing: { pricingModel: "FIXED", basePrice: "200.00", currency: "INR" },
        catalog: { publicId: SVC_1, name: "AC Repair & Servicing", category: { id: 2, name: "AC Repair" }, eligibleForListings: true },
        provider: { providerId: 1, userPublicId: PROVIDER_A, fullName: "Swagata Chatterjee", displayName: "Swagata Services", verificationStatus: "APPROVED" },
        updatedAt: "2026-12-17T08:00:00.000Z",
      },
      {
        id: 2,
        title: "Home Cleaning",
        status: "PENDING_APPROVAL",
        pricing: { pricingModel: "FIXED", basePrice: "300.00", currency: "INR" },
        catalog: { publicId: SVC_2, name: "Home Cleaning", category: { id: 1, name: "Cleaning" }, eligibleForListings: true },
        provider: { providerId: 2, userPublicId: PROVIDER_B, fullName: "Ravi Kumar", displayName: "Ravi Plumbing", verificationStatus: "APPROVED" },
        updatedAt: "2026-12-17T08:00:00.000Z",
      },
    ];
    const calls = [];
    server.use(
      http.get(`${API}/admin/service-categories`, () =>
        HttpResponse.json({ success: true, message: "OK", data: { items: [{ id: 1, name: "Cleaning" }, { id: 2, name: "AC Repair" }], pagination: { page: 1, pageSize: 50, total: 2 } } })
      ),
      http.get(`${API}/admin/services`, () =>
        HttpResponse.json({ success: true, message: "OK", data: { items: [{ publicId: SVC_1, name: "AC Repair & Servicing" }, { publicId: SVC_2, name: "Home Cleaning" }], pagination: { page: 1, pageSize: 50, total: 2 } } })
      ),
      http.get(`${API}/admin/service-listings`, ({ request }) => {
        const url = new URL(request.url);
        const query = Object.fromEntries(url.searchParams.entries());
        calls.push(query);
        const filtered = allItems.filter((item) => {
          if (query.providerPublicId && item.provider.userPublicId !== query.providerPublicId) return false;
          if (query.status && item.status !== query.status) return false;
          if (query.categoryId && String(item.catalog.category.id) !== query.categoryId) return false;
          if (query.servicePublicId && item.catalog.publicId !== query.servicePublicId) return false;
          if (query.q && !`${item.title} ${item.provider.displayName}`.toLowerCase().includes(query.q.toLowerCase())) return false;
          return true;
        });
        return HttpResponse.json({
          success: true,
          message: "OK",
          data: { items: filtered, pagination: { page: Number(query.page || 1), pageSize: 20, total: filtered.length }, counts: { total: 2, pendingApproval: 1 } },
        });
      })
    );
    return calls;
  }

  it("displays Provider Public ID input, validates malformed input, applies trimmed UUID, resets page, combines with other filters, and clears", async () => {
    const calls = setupListings();
    navState.search = "page=2";
    const user = userEvent.setup();
    renderWithProviders(<ServiceListingsView />);

    expect(await screen.findAllByText("Swagata Services")).not.toHaveLength(0);
    const providerInput = screen.getByLabelText("Provider public ID");
    const applyBtn = screen.getByRole("button", { name: "Apply" });

    // Invalid input handling: shows validation error and does NOT update URL or call API with malformed value
    await user.type(providerInput, "not-a-uuid");
    await user.click(applyBtn);
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a valid provider public ID (UUID).");
    expect(navState.replace).not.toHaveBeenCalled();

    // Entering an arbitrary valid UUID (with surrounding spaces) trims, updates URL, and resets pagination to page=1
    const ARBITRARY_UUID = "0b6d1c6e-9999-4c4c-9e9e-000000000099";
    await user.clear(providerInput);
    await user.type(providerInput, `  ${ARBITRARY_UUID}  `);
    await user.click(applyBtn);

    expect(navState.replace).toHaveBeenCalledWith(expect.stringContaining(`providerPublicId=${ARBITRARY_UUID}`), { scroll: false });
    expect(navState.replace).toHaveBeenCalledWith(expect.stringContaining("page=1"), { scroll: false });

    // Simulate URL updated with providerPublicId + status + category + service + search
    navState.search = `providerPublicId=${PROVIDER_A}&status=PUBLISHED&categoryId=2&servicePublicId=${SVC_1}&q=AC&page=1`;
    renderWithProviders(<ServiceListingsView />);
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.providerPublicId === PROVIDER_A &&
            c.status === "PUBLISHED" &&
            c.categoryId === "2" &&
            c.servicePublicId === SVC_1 &&
            c.q === "AC"
        )
      ).toBe(true)
    );
    expect(screen.getByRole("link", { name: "Provider Coverage Overview" })).toHaveAttribute(
      "href",
      `/dashboard/role-requests/${PROVIDER_A}/SERVICE_PROVIDER`
    );

    await user.click(screen.getByRole("button", { name: "Clear provider" }));
    expect(navState.replace).toHaveBeenLastCalledWith(
      `/dashboard/service-listings?status=PUBLISHED&categoryId=2&servicePublicId=${SVC_1}&q=AC&page=1`,
      { scroll: false }
    );
  });

  it("ProviderCoverageCard links to /dashboard/service-listings?providerPublicId=...", async () => {
    const cov = coverageBackend({ overview: fullOverview() });
    server.use(...cov.handlers);
    renderWithProviders(<ProviderCoverageCard userPublicId={PROVIDER_A} />);
    const link = await screen.findByRole("link", { name: "View provider's listings" });
    expect(link).toHaveAttribute("href", `/dashboard/service-listings?providerPublicId=${PROVIDER_A}`);
  });
});

