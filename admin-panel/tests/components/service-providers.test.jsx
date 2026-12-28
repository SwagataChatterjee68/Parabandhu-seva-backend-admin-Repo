import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { screen, waitFor, within } from "@testing-library/react";
import { API, server } from "../msw/server";
import { navigation } from "../utils/navigation";
import { renderWithProviders } from "../utils/render";
import { AdminLayout } from "@/components/layout/AdminLayout";
import { ServiceProvidersView } from "@/features/service-providers/ServiceProvidersView";
import { readProviderFilters, toProviderQuery } from "@/features/service-providers/provider-list";
import { clearAccessToken, setAccessToken } from "@/lib/auth/token-store";

vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);
const session = vi.hoisted(() => ({ access: null }));
vi.mock("@/features/auth/AdminSessionProvider", () => ({ useAdminAccess: () => session.access }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

beforeEach(() => {
  setAccessToken({ accessToken: "test-access-token", accessTokenExpiresIn: 900 });
  session.access = { permissions: [], isSuperAdmin: true };
  toasts.warning.mockClear();
});
afterEach(() => clearAccessToken());

const provider = (over = {}) => ({
  publicId: "afb83544-092b-449b-9982-1bfcbb2764ec",
  fullName: "Ravi Das",
  displayName: "Ravi Fan Works",
  categoryName: "Electrician",
  accountStatus: "ACTIVE",
  verificationStatus: "APPROVED",
  rating: { average: 4.5, count: 8 },
  bookings: { total: 12, active: 1, completed: 9, cancelled: 1, rejected: 0, unanswered: 1 },
  complaints: { total: 2, open: 1 },
  money: { currency: "INR", collected: "6500.00", commission: "650.00" },
  createdAt: "2026-12-20T08:00:00.000Z",
  ...over,
});
const providers = (item) => {
  const queries = [];
  server.use(
    http.get(`${API}/admin/service-providers`, ({ request }) => {
      queries.push(Object.fromEntries(new URL(request.url).searchParams));
      return HttpResponse.json({
        success: true,
        data: { items: [item], statusCounts: { PENDING: 0, APPROVED: 1, REJECTED: 0, SUSPENDED: 0 }, pagination: { page: 1, pageSize: 20, total: 1 } },
      });
    })
  );
  return queries;
};

describe("Service providers page", () => {
  it("reads the URL filters and ignores unknown values", () => {
    expect(toProviderQuery(readProviderFilters(new URLSearchParams("status=PENDING&sort=rating&pageSize=7")))).toEqual({ status: "PENDING", sort: "rating", page: 1, pageSize: 20 });
    expect(toProviderQuery(readProviderFilters(new URLSearchParams("status=X&sort=y")))).toEqual({ sort: "newest", page: 1, pageSize: 20 });
  });

  it("shows the booking record, open complaints and money", async () => {
    const queries = providers(provider());
    renderWithProviders(<ServiceProvidersView />);
    const row = (await within(await screen.findByRole("table", { name: "Service Providers" })).findAllByRole("row"))[1];
    expect(row).toHaveTextContent(/Ravi Fan WorksElectrician.*4\.5 \(8\).*2\(1 open\)₹6,500\.00₹650\.00/);
    expect(within(row).getByRole("link", { name: "Bookings of Ravi Fan Works" })).toHaveAttribute("href", "/dashboard/service-bookings?q=Ravi%20Fan%20Works");
    expect(queries[0]).toEqual({ sort: "newest", page: "1", pageSize: "20" });
  });

  it("without the permissions: no money columns and no links", async () => {
    session.access = { permissions: ["providers.manage"], isSuperAdmin: false };
    providers(provider({ money: null }));
    renderWithProviders(<ServiceProvidersView />);
    const table = await screen.findByRole("table", { name: "Service Providers" });
    expect(within(table).queryByText("Commission")).not.toBeInTheDocument();
    expect(within(table).queryAllByRole("link")).toHaveLength(0);
  });
});

describe("Open complaints alert", () => {
  it("shows the number in the header and a message when it goes up", async () => {
    let disputed = 1;
    server.use(
      http.get(`${API}/admin/service-bookings`, () => HttpResponse.json({ success: true, data: { items: [], statusCounts: { DISPUTED: disputed }, pagination: {} } })),
      http.get(`${API}/admin/service-listings`, () => HttpResponse.json({ success: true, data: { items: [], counts: { total: 0, pendingApproval: 0 } } }))
    );
    navigation.set("/dashboard");
    const { queryClient } = renderWithProviders(<AdminLayout admin={{ fullName: "Asha Roy", email: "asha@example.com", roles: ["SUPER_ADMIN"] }}>x</AdminLayout>);
    const link = await screen.findByRole("link", { name: "Open complaints: 1" });
    expect(link).toHaveAttribute("href", "/dashboard/service-bookings?status=DISPUTED");
    expect(toasts.warning).not.toHaveBeenCalled();
    disputed = 2;
    await queryClient.refetchQueries({ queryKey: ["service-bookings", "open-complaints"] });
    expect(await screen.findByRole("link", { name: "Open complaints: 2" })).toBeInTheDocument();
    await waitFor(() => expect(toasts.warning).toHaveBeenCalledTimes(1));
  });
});
