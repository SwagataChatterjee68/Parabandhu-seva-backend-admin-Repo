// MSW handlers for the admin auth endpoints (unit tests only).
// Response shapes mirror backend/docs/API.md section 5. The values are test
// fixtures, never shown in the real application.
import { http, HttpResponse } from "msw";
import { API } from "./server";

export const testProfile = (overrides = {}) => ({
  user: {
    id: "00000000-0000-4000-8000-000000000001",
    fullName: "Unit Test Admin",
    email: "unit.admin@test.example.com",
    phone: "+919000000000",
    avatarUrl: null,
    status: "ACTIVE",
    ...overrides.user,
  },
  admin: { status: "ACTIVE", roles: ["TEST_ROLE"], permissions: ["audit_logs.view"], isSuperAdmin: false, ...overrides.admin },
});

export const tokens = (accessToken = "access-1") => ({
  tokenType: "Bearer",
  accessToken,
  accessTokenExpiresIn: 900,
  refreshTokenExpiresAt: "2099-01-01T00:00:00.000Z",
});

export const ok = (data, init) => HttpResponse.json({ success: true, message: "ok", data }, init);
export const fail = (status, code, message = code, extra = {}) =>
  HttpResponse.json({ success: false, message, code, ...extra }, { status });

/**
 * A small in-memory admin backend: tracks calls and validates the bearer token.
 * @param {{ profile?: object, refresh?: "ok" | Response | (() => Response), loggedIn?: boolean }} [opts]
 */
export function adminBackend({ profile = testProfile(), refresh = "ok" } = {}) {
  const calls = { refresh: 0, me: 0, login: 0, logout: 0, lastLogoutAuth: null, refreshHeaders: null, loginBody: null };
  let counter = 0;
  let validToken = null;

  const handlers = [
    http.post(`${API}/admin/auth/refresh`, ({ request }) => {
      calls.refresh += 1;
      calls.refreshHeaders = Object.fromEntries(request.headers.entries());
      if (refresh !== "ok") return typeof refresh === "function" ? refresh() : refresh;
      counter += 1;
      validToken = `access-${counter}`;
      return ok({ tokens: tokens(validToken) });
    }),
    http.post(`${API}/admin/auth/login`, async ({ request }) => {
      calls.login += 1;
      calls.loginBody = await request.json();
      counter += 1;
      validToken = `access-${counter}`;
      return ok({ ...profile, tokens: tokens(validToken) });
    }),
    http.get(`${API}/admin/auth/me`, ({ request }) => {
      calls.me += 1;
      if (request.headers.get("authorization") !== `Bearer ${validToken}`) return fail(401, "TOKEN_EXPIRED");
      return ok(profile);
    }),
    http.post(`${API}/admin/auth/logout`, ({ request }) => {
      calls.logout += 1;
      calls.lastLogoutAuth = request.headers.get("authorization");
      return ok(null);
    }),
  ];

  return {
    calls,
    handlers,
    expireToken: () => {
      validToken = "__expired__";
    },
  };
}
