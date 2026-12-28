/**
 * Platform commission on Local Service bookings.
 *
 *   GET /api/admin/settings/commission   commissions.manage
 *   PUT /api/admin/settings/commission   commissions.manage { commissionPercent, expectedVersion }
 */
import { apiRequest } from "./client";

/** @param {AbortSignal} [signal] */
export const getCommission = (signal) => apiRequest("/admin/settings/commission", { auth: true, signal });

/** @param {{ commissionPercent: number, expectedVersion: string }} body */
export const saveCommission = (body) => apiRequest("/admin/settings/commission", { auth: true, method: "PUT", body });

export const commissionKeys = { all: ["service-commission"] };
