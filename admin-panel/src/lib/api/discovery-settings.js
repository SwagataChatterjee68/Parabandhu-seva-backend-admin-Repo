/**
 * Customer discovery settings (Phase 6.4).
 *
 *   GET /api/admin/settings/discovery   services.approve (read)
 *   PUT /api/admin/settings/discovery   Super Admin only (complete settings object)
 */
import { apiRequest } from "./client";

/** @param {AbortSignal} [signal] */
export const getDiscoverySettings = (signal) => apiRequest("/admin/settings/discovery", { auth: true, signal });

/** @param {Record<string, number | boolean>} settings all 10 settings */
export const saveDiscoverySettings = (settings) =>
  apiRequest("/admin/settings/discovery", { auth: true, method: "PUT", body: settings });

export const discoverySettingsKeys = {
  all: ["discovery-settings"],
};
