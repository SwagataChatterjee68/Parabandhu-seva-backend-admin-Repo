/**
 * Admin dashboard endpoints (backend/docs/API.md, section 5).
 *
 *   GET /api/admin/dashboard/summary         -> { generatedAt, sections }
 *   GET /api/admin/dashboard/trends?days=N   -> { days, utcOffset, from, to, series }
 *
 * Both are filtered by the admin's permissions on the server: a section the
 * admin may not see is simply absent from the response.
 */
import { apiRequest } from "./client";

/** @param {AbortSignal} [signal] */
export const getDashboardSummary = (signal) => apiRequest("/admin/dashboard/summary", { auth: true, signal });

/**
 * @param {7 | 30 | 90} days
 * @param {AbortSignal} [signal]
 */
export const getDashboardTrends = (days, signal) =>
  apiRequest("/admin/dashboard/trends", { auth: true, signal, query: { days } });

export const dashboardKeys = {
  all: ["dashboard"],
  summary: () => ["dashboard", "summary"],
  trends: (days) => ["dashboard", "trends", days],
};
