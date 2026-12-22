/**
 * Admin Provider Coverage endpoints (Phase 6.9 & Phase 6.11):
 *
 *   GET   /api/admin/settings/provider-coverage                                 services.approve
 *   PUT   /api/admin/settings/provider-coverage                                 Super Admin
 *   PATCH /api/admin/provider-coverage/:userPublicId/services/:servicePublicId  roles.review
 *   GET   /api/admin/providers/:userPublicId/coverage                           roles.review
 */
import { apiRequest } from "./client";

/** @param {AbortSignal} [signal] */
export const getProviderCoverageSettings = (signal) =>
  apiRequest("/admin/settings/provider-coverage", { auth: true, signal });

/**
 * @param {{ defaultRadiusKm: number, maxRadiusKm: number, maxAreasPerListing: number,
 *   allowProviderCoverageUpdatesAfterApproval: boolean, expectedVersion: string }} body
 */
export const saveProviderCoverageSettings = (body) =>
  apiRequest("/admin/settings/provider-coverage", { auth: true, method: "PUT", body });

/**
 * Corrects the coverage radius saved for one service of one provider (the requested
 * service and the listing, whichever exist). Never changes an approval status.
 * @param {string} userPublicId
 * @param {string} servicePublicId
 * @param {{ coverageRadiusKm: number, note?: string }} body
 */
export const correctProviderServiceRadius = (userPublicId, servicePublicId, body) =>
  apiRequest(`/admin/provider-coverage/${encodeURIComponent(userPublicId)}/services/${encodeURIComponent(servicePublicId)}`, {
    auth: true,
    method: "PATCH",
    body,
  });

/**
 * Read-only Provider Coverage Overview (Phase 6.11).
 * @param {string} userPublicId
 * @param {{ page?: number, pageSize?: number }} [params]
 * @param {AbortSignal} [signal]
 */
export const getProviderCoverageOverview = (userPublicId, params = {}, signal) =>
  apiRequest(`/admin/providers/${encodeURIComponent(userPublicId)}/coverage`, {
    auth: true,
    signal,
    query: params,
  });

export const providerCoverageSettingsKeys = {
  all: ["provider-coverage-settings"],
};

export const providerCoverageKeys = {
  all: ["provider-coverage"],
  overview: (userPublicId, params = {}) => ["provider-coverage", "overview", userPublicId, params],
};

/** Error code of a radius above the current maximum (approval 409 and correction 400). */
export const RADIUS_ABOVE_MAXIMUM = "COVERAGE_RADIUS_ABOVE_MAXIMUM";
