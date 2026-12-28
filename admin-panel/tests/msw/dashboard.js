/**
 * MSW handlers for the dashboard endpoints, used ONLY by unit/component tests.
 * The shapes match GET /api/admin/dashboard/summary and /trends exactly; the
 * numbers are arbitrary test inputs (the real panel never sees these).
 */
import { http, HttpResponse } from "msw";
import { API } from "./server";

export const FULL_SECTIONS = {
  users: { total: 1234, byStatus: { ACTIVE: 1200, PENDING: 30, SUSPENDED: 4 }, customers: 1100 },
  providers: { active: 45, pendingApproval: 6 },
  riders: { active: 12, pendingApproval: 3 },
  roleRequests: { pending: 9, byRole: { SERVICE_PROVIDER: 6, SELLER: 0, EMPLOYER: 0, DOCTOR: 0, ADVOCATE: 0, RIDER: 3 } },
  services: { total: 80, active: 25, pendingApproval: 5, activeCategories: 8, activeServices: 25, activeProviderListings: 70 },
  serviceBookings: { total: 64, pending: 5, inProgress: 7, completed: 40, cancelledOrRejected: 10, openComplaints: 2, createdToday: 3, scheduledToday: 4 },
  products: { total: 300, active: 280, pendingApproval: 14 },
  jobs: { total: 40, active: 22, pendingApproval: 2 },
  restaurants: { total: 18, approved: 15, openNow: 9, pendingApproval: 3 },
  foodOrders: { total: 560, inProgress: 11, delivered: 520, cancelled: 29 },
  shoppingOrders: { total: 410, inProgress: 25, delivered: 370, cancelledOrReturned: 15 },
  payments: {
    total: 990,
    captured: 950,
    byStatus: { CREATED: 5, PENDING: 10, SUCCESS: 900, FAILED: 25, CANCELLED: 0, REFUNDED: 30, PARTIALLY_REFUNDED: 20 },
    amounts: [{ currency: "INR", collected: "250000.00", refunded: "5000.00", net: "245000.00" }],
  },
  revenue: { source: "commissions", commission: [{ currency: "INR", amount: "1250.50", records: 120 }] },
  recentActivity: [
    { id: 42, action: "ROLE_REQUEST_APPROVED", targetType: "user", createdAt: "2026-12-07T06:30:00.000Z", admin: { fullName: "Asha Admin" } },
    { id: 41, action: "ADMIN_LOGIN_SUCCESS", targetType: "user", createdAt: "2026-12-07T06:00:00.000Z", admin: { fullName: "Asha Admin" } },
  ],
  pendingApprovals: [
    { key: "ROLE_REQUESTS", count: 9 },
    { key: "SERVICE_LISTINGS", count: 5 },
    { key: "PRODUCTS", count: 14 },
    { key: "JOBS", count: 2 },
    { key: "RESTAURANTS", count: 3 },
    { key: "ADVERTISEMENTS", count: 0 },
  ],
};

/** Keeps only the named sections, like the backend does for a limited admin. */
export function sectionsWith(keys) {
  return Object.fromEntries(Object.entries(FULL_SECTIONS).filter(([k]) => keys.includes(k)));
}

/** Calendar days ending on `to` (UTC arithmetic, test-side only). */
export function datesFor(days, to = "2026-12-07") {
  const end = Date.parse(`${to}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => new Date(end - (days - 1 - i) * 86400000).toISOString().slice(0, 10));
}

const countSeries = (dates, perDay) => ({
  total: dates.length * perDay,
  points: dates.map((date) => ({ date, count: perDay })),
});

/** A /trends response. `empty: true` gives real zero series (nothing happened in the period). */
export function trendsFixture(days, { keys = ["registrations", "serviceBookings", "shoppingOrders", "foodOrders", "payments", "revenue"], empty = false } = {}) {
  const dates = datesFor(days);
  const perDay = empty ? 0 : 2;
  const all = {
    registrations: countSeries(dates, perDay),
    serviceBookings: countSeries(dates, perDay),
    shoppingOrders: countSeries(dates, perDay),
    foodOrders: countSeries(dates, empty ? 0 : 1),
    payments: empty
      ? { total: 0, currencies: [], totals: [], points: dates.map((date) => ({ date, count: 0, amounts: {} })) }
      : {
          total: dates.length,
          currencies: ["INR"],
          totals: [{ currency: "INR", amount: `${dates.length * 100}.00` }],
          points: dates.map((date) => ({ date, count: 1, amounts: { INR: "100.00" } })),
        },
    revenue: empty
      ? { currencies: [], totals: [], points: dates.map((date) => ({ date, amounts: {} })) }
      : {
          currencies: ["INR"],
          totals: [{ currency: "INR", amount: `${dates.length * 10}.00` }],
          points: dates.map((date) => ({ date, amounts: { INR: "10.00" } })),
        },
  };
  return {
    days,
    utcOffset: "+05:30",
    from: dates[0],
    to: dates.at(-1),
    series: Object.fromEntries(Object.entries(all).filter(([k]) => keys.includes(k))),
  };
}

const ok = (data) => HttpResponse.json({ success: true, message: "OK", data });

/**
 * Installs dashboard + health handlers and records what was requested.
 * @param {{ sections?: object, trends?: (days: number) => object, summaryStatus?: number, trendsStatus?: number, errorCode?: string }} [opts]
 */
export function dashboardBackend({ sections = FULL_SECTIONS, trends = (days) => trendsFixture(days), summaryStatus = 200, trendsStatus = 200, errorCode = "INTERNAL_ERROR" } = {}) {
  const calls = { summary: 0, trendDays: [], authHeaders: [] };
  const fail = (status) => HttpResponse.json({ success: false, message: "Something failed on the server", code: errorCode }, { status });
  const handlers = [
    http.get(`${API}/admin/dashboard/summary`, ({ request }) => {
      calls.summary += 1;
      calls.authHeaders.push(request.headers.get("authorization"));
      return summaryStatus === 200 ? ok({ generatedAt: "2026-12-07T06:45:00.000Z", sections }) : fail(summaryStatus);
    }),
    http.get(`${API}/admin/dashboard/trends`, ({ request }) => {
      const days = Number(new URL(request.url).searchParams.get("days"));
      calls.trendDays.push(days);
      return trendsStatus === 200 ? ok(trends(days)) : fail(trendsStatus);
    }),
    http.get(`${API}/health`, () => ok({ status: "ok", uptimeSeconds: 120 })),
    http.get(`${API}/health/db`, () => ok({ status: "connected", version: "10.4.32-MariaDB", responseTimeMs: 3 })),
  ];
  return { handlers, calls };
}
