/**
 * Admin service bookings (Phase 6.8A). Read-only: no endpoint here changes a booking.
 *
 *   GET /api/admin/service-bookings                 services.approve (list + statusCounts)
 *   GET /api/admin/service-bookings/:bookingId      services.approve (detail + events)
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
