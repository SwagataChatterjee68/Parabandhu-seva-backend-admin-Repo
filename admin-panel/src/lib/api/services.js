/**
 * Admin Service Categories endpoints (requires `services.approve`).
 *
 *   GET    /api/admin/service-categories
 *   POST   /api/admin/service-categories
 *   GET    /api/admin/service-categories/:id
 *   PATCH  /api/admin/service-categories/:id
 *   PATCH  /api/admin/service-categories/:id/status
 *   DELETE /api/admin/service-categories/:id
 *
 * Admin Service Catalog endpoints (requires `services.approve`):
 *   GET    /api/admin/services
 *   POST   /api/admin/services
 *   GET    /api/admin/services/:publicId
 *   PATCH  /api/admin/services/:publicId
 *   PATCH  /api/admin/services/:publicId/status
 *   PATCH  /api/admin/services/:publicId/publish
 *   GET    /api/admin/services/:publicId/listings
 *   POST   /api/admin/service-listings/:id/decision
 */
import { apiRequest } from "./client";

/**
 * @param {{ q?: string, isActive?: string | boolean, parentId?: number | string, page?: number, pageSize?: number }} params
 * @param {AbortSignal} [signal]
 */
export const listServiceCategories = (params, signal) =>
  apiRequest("/admin/service-categories", { auth: true, signal, query: params });

/**
 * @param {number | string} id
 * @param {AbortSignal} [signal]
 */
export const getServiceCategory = (id, signal) =>
  apiRequest(`/admin/service-categories/${encodeURIComponent(String(id))}`, { auth: true, signal });

/**
 * @param {{ name: string, slug?: string, parentId?: number | null, description?: string | null, sortOrder?: number, isActive?: boolean }} body
 */
export const createServiceCategory = (body) =>
  apiRequest("/admin/service-categories", { auth: true, method: "POST", body });

/**
 * @param {number | string} id
 * @param {{ name?: string, slug?: string, parentId?: number | null, description?: string | null, sortOrder?: number, isActive?: boolean }} body
 */
export const updateServiceCategory = (id, body) =>
  apiRequest(`/admin/service-categories/${encodeURIComponent(String(id))}`, { auth: true, method: "PATCH", body });

/**
 * @param {number | string} id
 * @param {boolean} isActive
 */
export const setServiceCategoryStatus = (id, isActive) =>
  apiRequest(`/admin/service-categories/${encodeURIComponent(String(id))}/status`, {
    auth: true,
    method: "PATCH",
    body: { isActive },
  });

/**
 * @param {number | string} id
 */
export const deleteServiceCategory = (id) =>
  apiRequest(`/admin/service-categories/${encodeURIComponent(String(id))}`, { auth: true, method: "DELETE" });

export const serviceCategoryKeys = {
  all: ["service-categories"],
  lists: () => ["service-categories", "list"],
  list: (params) => ["service-categories", "list", params],
  allOptions: () => ["service-categories", "options"],
  detail: (id) => ["service-categories", "detail", String(id)],
};

// --- Service Catalog ---

/**
 * @param {{ q?: string, categoryId?: number | string, status?: string, isPublished?: string | boolean, sort?: string, page?: number, pageSize?: number }} params
 * @param {AbortSignal} [signal]
 */
export const listServices = (params, signal) =>
  apiRequest("/admin/services", { auth: true, signal, query: params });

/**
 * @param {string} publicId
 * @param {AbortSignal} [signal]
 */
export const getService = (publicId, signal) =>
  apiRequest(`/admin/services/${encodeURIComponent(publicId)}`, { auth: true, signal });

/**
 * @param {{ name: string, categoryId: number, slug?: string, description?: string | null, includedServices?: string[], excludedServices?: string[], additionalCharges?: Array<{ title: string, description?: string | null }>, termsAndConditions?: string | null, serviceInstructions?: string | null, imageUrl?: string | null, pricingType?: string, price?: string | null, currency?: string, status?: string, isPublished?: boolean }} body
 */
export const createService = (body) =>
  apiRequest("/admin/services", { auth: true, method: "POST", body });

/**
 * @param {string} publicId
 * @param {Record<string, unknown>} body
 */
export const updateService = (publicId, body) =>
  apiRequest(`/admin/services/${encodeURIComponent(publicId)}`, { auth: true, method: "PATCH", body });

/**
 * @param {string} publicId
 * @param {"ACTIVE" | "INACTIVE"} status
 */
export const setServiceStatus = (publicId, status) =>
  apiRequest(`/admin/services/${encodeURIComponent(publicId)}/status`, {
    auth: true,
    method: "PATCH",
    body: { status },
  });

/**
 * @param {string} publicId
 * @param {boolean} isPublished
 */
export const setServicePublished = (publicId, isPublished) =>
  apiRequest(`/admin/services/${encodeURIComponent(publicId)}/publish`, {
    auth: true,
    method: "PATCH",
    body: { isPublished },
  });

export const serviceCatalogKeys = {
  all: ["service-catalog"],
  lists: () => ["service-catalog", "list"],
  list: (params) => ["service-catalog", "list", params],
  detail: (publicId) => ["service-catalog", "detail", publicId],
  listings: (publicId, params) => ["service-catalog", "listings", publicId, params],
};

export const serviceListingKeys = {
  all: ["service-listings"],
  lists: () => ["service-listings", "list"],
  list: (params) => ["service-listings", "list", params],
  detail: (id) => ["service-listings", "detail", String(id)],
  counts: () => ["service-listings", "counts"],
};

// --- All provider service listings (admin) ---
//   GET  /api/admin/service-listings
//   GET  /api/admin/service-listings/:id
//   POST /api/admin/service-listings/:id/decision

/**
 * @param {{ q?: string, categoryId?: string | number, servicePublicId?: string, providerPublicId?: string, status?: string, sort?: string, page?: number, pageSize?: number }} [params]
 * @param {AbortSignal} [signal]
 */
export const listAllServiceListings = (params = {}, signal) =>
  apiRequest("/admin/service-listings", { auth: true, signal, query: params });

/**
 * @param {number | string} listingId
 * @param {AbortSignal} [signal]
 */
export const getServiceListing = (listingId, signal) =>
  apiRequest(`/admin/service-listings/${encodeURIComponent(String(listingId))}`, { auth: true, signal });

// --- Provider listings of a catalog service ---
//   GET  /api/admin/services/:publicId/listings
//   POST /api/admin/service-listings/:id/decision

/**
 * @param {string} publicId catalog service
 * @param {{ status?: string, page?: number, pageSize?: number }} params
 * @param {AbortSignal} [signal]
 */
export const listServiceListings = (publicId, params, signal) =>
  apiRequest(`/admin/services/${encodeURIComponent(publicId)}/listings`, { auth: true, signal, query: params });

/**
 * @param {number | string} listingId
 * @param {{ decision: "APPROVE" | "REJECT", note?: string }} body
 */
export const decideServiceListing = (listingId, body) =>
  apiRequest(`/admin/service-listings/${encodeURIComponent(String(listingId))}/decision`, {
    auth: true,
    method: "POST",
    body,
  });

