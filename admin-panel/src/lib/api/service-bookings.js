/**
 * Admin service bookings (Phase 6.8A) and support actions.
 *
 *   GET /api/admin/service-bookings                 services.approve (list + statusCounts)
 *   GET /api/admin/service-bookings/:bookingId      services.approve (detail + events)
 *   POST  .../:bookingId/cancel        services.approve { reason }
 *   POST  .../:bookingId/complete      services.approve { finalAmount, reason }
 *   PATCH .../:bookingId/final-amount  services.approve { finalAmount, reason }
 *   POST  .../:bookingId/resolve-dispute  services.approve { reason, finalAmount? }
 *   DELETE .../:bookingId/review       services.approve { reason }
 *   GET /api/admin/settings/service-booking         services.approve
 *   PUT /api/admin/settings/service-booking         Super Admin { cancelCutoffMinutes, expectedVersion }
 */
import { apiRequest } from "./client";

/**
 * @param {{ page?: number, pageSize?: number, search?: string, status?: string, servicePublicId?: string, fromDate?: string, toDate?: string, sortBy?: "createdAt" | "scheduledAt", sortOrder?: "asc" | "desc" }} params
 * @param {AbortSignal} [signal]
 */
export const listServiceBookings = (params, signal) =>
  apiRequest("/admin/service-bookings", { auth: true, signal, query: params });

/**
 * @param {number | string} bookingId
 * @param {AbortSignal} [signal]
 */
export const getServiceBooking = (bookingId, signal) =>
  apiRequest(`/admin/service-bookings/${encodeURIComponent(String(bookingId))}`, { auth: true, signal });

const bookingAction = (bookingId, path, method, body) =>
  apiRequest(`/admin/service-bookings/${encodeURIComponent(String(bookingId))}/${path}`, { auth: true, method, body });

/** Each action resolves to the updated booking detail. finalAmount is left out for a free service. */
/** @param {number | string} bookingId @param {{ reason: string }} body */
export const cancelServiceBooking = (bookingId, body) => bookingAction(bookingId, "cancel", "POST", body);

/** @param {number | string} bookingId @param {{ finalAmount?: string, reason: string }} body */
export const completeServiceBooking = (bookingId, body) => bookingAction(bookingId, "complete", "POST", body);

/** @param {number | string} bookingId @param {{ finalAmount?: string, reason: string }} body */
export const correctServiceBookingAmount = (bookingId, body) => bookingAction(bookingId, "final-amount", "PATCH", body);

/** @param {number | string} bookingId @param {{ finalAmount?: string, reason: string }} body */
export const resolveServiceBookingDispute = (bookingId, body) => bookingAction(bookingId, "resolve-dispute", "POST", body);

/** @param {number | string} bookingId @param {{ reason: string }} body */
export const removeServiceBookingReview = (bookingId, body) => bookingAction(bookingId, "review", "DELETE", body);

/** @param {AbortSignal} [signal] */
export const getServiceBookingSettings = (signal) => apiRequest("/admin/settings/service-booking", { auth: true, signal });

/** @param {{ cancelCutoffMinutes: number, expectedVersion: string }} body */
export const saveServiceBookingSettings = (body) =>
  apiRequest("/admin/settings/service-booking", { auth: true, method: "PUT", body });

export const serviceBookingKeys = {
  all: ["service-bookings"],
  list: (params) => ["service-bookings", "list", params],
  detail: (bookingId) => ["service-bookings", "detail", String(bookingId)],
};

export const serviceBookingSettingsKeys = {
  all: ["service-booking-settings"],
};
