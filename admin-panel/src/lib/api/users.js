/**
 * Admin user-management endpoints (backend/docs/API.md, section 6).
 *
 *   GET  /api/admin/users                     users.view   -> { items, pagination }
 *   GET  /api/admin/users/:publicId           users.view   -> { user, profile, roles, activeRoles, account }
 *   POST /api/admin/users/:publicId/status    users.manage -> { user, previousStatus, status, sessionsRevoked }
 *
 * The backend enforces every permission and safety rule (no self-suspension,
 * admins cannot be suspended, sessions are revoked on suspension).
 */
import { apiRequest } from "./client";

/**
 * @param {{ q?: string, status?: string, roleKey?: string, registeredFrom?: string, registeredTo?: string, page?: number, pageSize?: number }} params
 * @param {AbortSignal} [signal]
 */
export const listUsers = (params, signal) => apiRequest("/admin/users", { auth: true, signal, query: params });

/**
 * @param {string} publicId
 * @param {AbortSignal} [signal]
 */
export const getUser = (publicId, signal) =>
  apiRequest(`/admin/users/${encodeURIComponent(publicId)}`, { auth: true, signal });

/**
 * @param {string} publicId
 * @param {{ status: "SUSPENDED" | "ACTIVE", reason?: string }} body
 */
export const setUserStatus = (publicId, body) =>
  apiRequest(`/admin/users/${encodeURIComponent(publicId)}/status`, { auth: true, method: "POST", body });

export const userKeys = {
  all: ["users"],
  lists: () => ["users", "list"],
  list: (params) => ["users", "list", params],
  detail: (publicId) => ["users", "detail", publicId],
};
