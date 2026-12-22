import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { PENDING_APPROVAL_ACCESS, SUMMARY_ACCESS, TREND_ACCESS, TREND_PERIODS } from "@/constants/dashboard";
import { ALL_PERMISSION_KEYS } from "@/constants/permissions";
import {
  chartCurrency,
  formatCount,
  formatDay,
  formatMoney,
  humanizeAction,
  isEmptySeries,
  orderByPrimaryCurrency,
  toAmountRows,
  toCountRows,
  toOrderRows,
} from "@/features/dashboard/dashboard-data";
import { STAT_CARDS, visibleStatCards } from "@/features/dashboard/StatGrid";
import { canSeeAnyTrend, visibleTrends } from "@/features/dashboard/TrendCharts";
import { visibleApprovalQueues } from "@/features/dashboard/PendingApprovals";
import { FULL_SECTIONS, trendsFixture } from "../msw/dashboard";

const require = createRequire(import.meta.url);
const backend = require("../../../backend/src/constants/dashboardAccess.js");

const superAdmin = { permissions: [], isSuperAdmin: true };
const admin = (...permissions) => ({ permissions, isSuperAdmin: false });

describe("dashboard permission map", () => {
  it("mirrors the backend's map exactly", () => {
    expect(SUMMARY_ACCESS).toEqual(backend.SUMMARY_ACCESS);
    expect(PENDING_APPROVAL_ACCESS).toEqual(backend.PENDING_APPROVAL_ACCESS);
    expect(TREND_ACCESS).toEqual(backend.TREND_ACCESS);
    expect([...TREND_PERIODS]).toEqual(backend.TREND_DAYS);
  });

  it("uses only the 22 existing permissions", () => {
    const used = [SUMMARY_ACCESS, PENDING_APPROVAL_ACCESS, TREND_ACCESS].flatMap((map) => Object.values(map).flat());
    for (const key of used) expect(ALL_PERMISSION_KEYS).toContain(key);
  });

  it("never lets reports.view unlock money", () => {
    for (const key of ["payments", "revenue"]) {
      expect(SUMMARY_ACCESS[key]).toEqual(["payments.view"]);
      expect(TREND_ACCESS[key]).toEqual(["payments.view"]);
    }
  });

  it("every stat card belongs to a known section", () => {
    for (const card of STAT_CARDS) expect(SUMMARY_ACCESS).toHaveProperty(card.section);
  });
});

describe("what each admin may see", () => {
  it("Super Admin: every card, queue and trend", () => {
    expect(visibleStatCards(FULL_SECTIONS, superAdmin)).toHaveLength(STAT_CARDS.length);
    expect(visibleApprovalQueues(FULL_SECTIONS, superAdmin)).toHaveLength(6);
    expect(Object.keys(visibleTrends(trendsFixture(7).series, superAdmin))).toHaveLength(5);
  });

  it("a card is hidden when the permission is missing, even if data arrived", () => {
    const labels = visibleStatCards(FULL_SECTIONS, admin("users.view")).map((c) => c.label);
    expect(labels).toEqual(["Total Users", "Total Customers"]);
    expect(Object.keys(visibleTrends(trendsFixture(7).series, admin("users.view")))).toEqual(["registrations"]);
    expect(visibleApprovalQueues(FULL_SECTIONS, admin("users.view"))).toEqual([]);
  });

  it("a card is hidden when the backend did not return its section (never shown as 0)", () => {
    expect(visibleStatCards({}, superAdmin)).toEqual([]);
    expect(visibleStatCards({ users: FULL_SECTIONS.users }, superAdmin).map((c) => c.key)).toEqual(["users", "customers"]);
  });

  it("canSeeAnyTrend decides whether the trends section exists", () => {
    expect(canSeeAnyTrend(admin("wallets.adjust"))).toBe(false);
    expect(canSeeAnyTrend(admin("audit_logs.view"))).toBe(false);
    expect(canSeeAnyTrend(admin("food_orders.view"))).toBe(true);
    expect(canSeeAnyTrend(null)).toBe(false);
  });
});

describe("chart data", () => {
  const series = {
    total: 3,
    points: [
      { date: "2026-12-05", count: 0 },
      { date: "2026-12-06", count: 1 },
      { date: "2026-12-07", count: 2 },
    ],
  };

  it("count series -> one row per day, values unchanged", () => {
    expect(toCountRows(series)).toEqual([
      { date: "2026-12-05", label: "5 Dec", count: 0 },
      { date: "2026-12-06", label: "6 Dec", count: 1 },
      { date: "2026-12-07", label: "7 Dec", count: 2 },
    ]);
    expect(toCountRows(undefined)).toEqual([]);
  });

  it("orders: merges shopping and food by date; a hidden series is left out, not zero", () => {
    const food = { total: 5, points: [{ date: "2026-12-06", count: 4 }, { date: "2026-12-05", count: 1 }] };
    expect(toOrderRows(series, food)).toEqual([
      { date: "2026-12-05", label: "5 Dec", shopping: 0, food: 1 },
      { date: "2026-12-06", label: "6 Dec", shopping: 1, food: 4 },
      { date: "2026-12-07", label: "7 Dec", shopping: 2 },
    ]);
    const onlyFood = toOrderRows(undefined, food);
    expect(onlyFood.every((row) => !("shopping" in row))).toBe(true);
  });

  it("money: plots one currency; days without a row are 0", () => {
    const payments = {
      currencies: ["USD", "INR"],
      points: [
        { date: "2026-12-06", count: 2, amounts: { INR: "150.50", USD: "10.00" } },
        { date: "2026-12-07", count: 0, amounts: {} },
      ],
    };
    expect(chartCurrency(payments.currencies)).toBe("INR");
    expect(toAmountRows(payments, "INR")).toEqual([
      { date: "2026-12-06", label: "6 Dec", amount: 150.5, count: 2 },
      { date: "2026-12-07", label: "7 Dec", amount: 0, count: 0 },
    ]);
    expect(toAmountRows(payments, "USD")[0].amount).toBe(10);
    expect(toAmountRows(payments, null)).toEqual([]);
    expect(chartCurrency(["USD", "EUR"])).toBe("USD");
    expect(chartCurrency([])).toBeNull();
  });

  it("empty series are detected so the UI shows an empty state", () => {
    expect(isEmptySeries({ total: 0, points: [] })).toBe(true);
    expect(isEmptySeries(series)).toBe(false);
    expect(isEmptySeries({ totals: [], points: [] })).toBe(true);
    expect(isEmptySeries({ totals: [{ currency: "INR", amount: "1.00" }] })).toBe(false);
    expect(isEmptySeries(undefined)).toBe(true);
  });

  it("the fixture's 7/30/90-day series have one point per day", () => {
    for (const days of TREND_PERIODS) {
      const t = trendsFixture(days);
      expect(toCountRows(t.series.registrations)).toHaveLength(days);
      expect(toAmountRows(t.series.payments, "INR")).toHaveLength(days);
    }
  });
});

describe("formatting", () => {
  it("formats counts and money the Indian way", () => {
    expect(formatCount(1234567)).toBe("12,34,567");
    expect(formatCount(0)).toBe("0");
    expect(formatMoney("1250.5", "INR")).toBe("₹1,250.50");
    expect(formatMoney("245000.00", "INR")).toBe("₹2,45,000.00");
    expect(formatMoney("10.10", "USD")).toMatch(/10\.10/);
    expect(formatMoney("not-a-number", "INR")).toBe("—");
  });

  it("never shifts calendar days by the browser time zone", () => {
    expect(formatDay("2026-01-01")).toBe("1 Jan");
    expect(formatDay("2026-12-31")).toBe("31 Dec");
  });

  it("puts INR first and humanizes audit actions", () => {
    expect(orderByPrimaryCurrency([{ currency: "USD" }, { currency: "INR" }]).map((x) => x.currency)).toEqual(["INR", "USD"]);
    expect(humanizeAction("ROLE_REQUEST_APPROVED")).toBe("Role request approved");
    expect(humanizeAction("")).toBe("Unknown action");
  });
});
