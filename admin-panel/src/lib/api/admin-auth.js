/**
 * Admin authentication endpoints (backend/docs/API.md, section 5).
 *
 *   POST /api/admin/auth/login    -> { user, admin, tokens } + HttpOnly refresh cookie
 *   POST /api/admin/auth/refresh  -> { tokens } (cookie only, CSRF-checked)
 *   POST /api/admin/auth/logout   -> ends the session, clears the cookie
 *   GET  /api/admin/auth/me       -> { user, admin }
 */
import { apiRequest, refreshAccessToken } from "./client";
import { clearAccessToken, getAccessToken, setAccessToken } from "@/lib/auth/token-store";

/**
 * @typedef {object} AdminProfile
 * @property {{ id: string, fullName: string, email: string, phone: string, avatarUrl: string|null }} user
 * @property {{ status: string, roles: string[], permissions: string[], isSuperAdmin: boolean }} admin
 */

/**
 * Signs in. The password is sent once over the request body and is never stored.
 * @param {{ email: string, password: string }} credentials
 * @returns {Promise<AdminProfile>}
 */
export async function loginAdmin({ email, password }) {
  const data = await apiRequest("/admin/auth/login", { method: "POST", body: { email, password } });
  setAccessToken(data.tokens);
  return { user: data.user, admin: data.admin };
}

/**
 * Restores a session after a page reload: refresh cookie -> access token -> profile.
 * @param {AbortSignal} [signal]
 * @returns {Promise<AdminProfile>}
 */
export async function restoreAdminSession(signal) {
  await refreshAccessToken();
  return fetchCurrentAdmin(signal);
}

/**
 * @param {AbortSignal} [signal]
 * @returns {Promise<AdminProfile>}
 */
export function fetchCurrentAdmin(signal) {
  return apiRequest("/admin/auth/me", { auth: true, signal });
}

/**
 * Ends the session on the server (bearer token if we have one, plus the cookie)
 * and always forgets the in-memory token, even if the server cannot be reached.
 */
export async function logoutAdmin() {
  const token = getAccessToken();
  try {
    await apiRequest("/admin/auth/logout", {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
  } finally {
    clearAccessToken();
  }
}
