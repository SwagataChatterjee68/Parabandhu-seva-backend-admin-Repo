import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { delay, http, HttpResponse } from "msw";
import { API, server } from "../msw/server";
import { adminBackend, fail, ok, tokens } from "../msw/admin-auth";
import { apiRequest, refreshAccessToken } from "@/lib/api/client";
import { loginAdmin, logoutAdmin, restoreAdminSession } from "@/lib/api/admin-auth";
import { clearAccessToken, getAccessToken, hasUsableAccessToken, setAccessToken } from "@/lib/auth/token-store";
import { onSessionEnded, sessionEndReasonFor } from "@/lib/auth/session-events";
import { loginUrl, safeNextPath } from "@/lib/auth/redirects";
import { loginErrorMessage, loginSchema } from "@/features/auth/login-schema";

let ended;
let unsubscribe;
beforeEach(() => {
  clearAccessToken();
  ended = [];
  unsubscribe = onSessionEnded((reason) => ended.push(reason));
});
afterEach(() => {
  unsubscribe();
  vi.useRealTimers();
});

/** Records every Authorization header sent to GET /admin/test. */
function protectedEndpoint(respond) {
  const seen = [];
  server.use(
    http.get(`${API}/admin/test`, ({ request }) => {
      const auth = request.headers.get("authorization");
      seen.push(auth);
      return respond(auth, seen.length);
    })
  );
  return seen;
}

describe("token store (memory only)", () => {
  it("stores, expires and clears the access token", () => {
    vi.useFakeTimers();
    setAccessToken({ accessToken: "abc", accessTokenExpiresIn: 60 });
    expect(getAccessToken()).toBe("abc");
    expect(hasUsableAccessToken()).toBe(true);
    vi.advanceTimersByTime(50_000); // within the 15 s safety margin
    expect(hasUsableAccessToken()).toBe(false);
    clearAccessToken();
    expect(getAccessToken()).toBeNull();
  });

  it("never touches localStorage or sessionStorage", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    await loginAdmin({ email: "a@test.example.com", password: "Secret123" });
    await refreshAccessToken();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });
});

describe("authenticated requests", () => {
  it("restores an access token from the refresh cookie before the first call", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    const seen = protectedEndpoint(() => ok({ fine: true }));

    await expect(apiRequest("/admin/test", { auth: true })).resolves.toEqual({ fine: true });
    expect(backend.calls.refresh).toBe(1);
    expect(seen).toEqual(["Bearer access-1"]);
    // The refresh call carries the CSRF header; it never carries a token in the body.
    expect(backend.calls.refreshHeaders["x-requested-with"]).toBe("XMLHttpRequest");
  });

  it("reuses a valid in-memory token without refreshing", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    setAccessToken(tokens("memory-token"));
    const seen = protectedEndpoint(() => ok(1));
    await apiRequest("/admin/test", { auth: true });
    expect(seen).toEqual(["Bearer memory-token"]);
    expect(backend.calls.refresh).toBe(0);
  });

  it("refreshes once and retries once after 401 TOKEN_EXPIRED", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    setAccessToken(tokens("stale"));
    const seen = protectedEndpoint((auth) => (auth === "Bearer stale" ? fail(401, "TOKEN_EXPIRED") : ok("done")));

    await expect(apiRequest("/admin/test", { auth: true })).resolves.toBe("done");
    expect(seen).toEqual(["Bearer stale", "Bearer access-1"]);
    expect(backend.calls.refresh).toBe(1);
    expect(ended).toEqual([]);
  });

  it("shares one refresh between concurrent requests", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    protectedEndpoint(() => ok("x"));
    await Promise.all([1, 2, 3, 4].map(() => apiRequest("/admin/test", { auth: true })));
    expect(backend.calls.refresh).toBe(1);
  });

  it("does not loop: a second 401 after the retry ends the session", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    setAccessToken(tokens("stale"));
    const seen = protectedEndpoint(() => fail(401, "TOKEN_EXPIRED"));

    await expect(apiRequest("/admin/test", { auth: true })).rejects.toMatchObject({ code: "TOKEN_EXPIRED" });
    expect(seen).toHaveLength(2);
    expect(backend.calls.refresh).toBe(1);
    expect(ended).toEqual(["expired"]);
    expect(getAccessToken()).toBeNull();
  });

  it.each([
    [401, "SESSION_EXPIRED", "expired"],
    [401, "REFRESH_TOKEN_REUSED", "revoked"],
    [403, "ADMIN_DISABLED", "access-removed"],
  ])("a failed refresh (%s %s) ends the session as %s", async (status, code, reason) => {
    const backend = adminBackend({ refresh: () => fail(status, code) });
    server.use(...backend.handlers);
    protectedEndpoint(() => ok("never"));
    await expect(apiRequest("/admin/test", { auth: true })).rejects.toMatchObject({ code });
    expect(ended).toEqual([reason]);
    expect(getAccessToken()).toBeNull();
  });

  it("rate limiting or network failure during refresh does NOT end the session", async () => {
    const limited = adminBackend({ refresh: () => fail(429, "RATE_LIMITED", "Too many", { retryAfterSeconds: 30 }) });
    server.use(...limited.handlers);
    await expect(refreshAccessToken()).rejects.toMatchObject({ status: 429 });

    server.use(http.post(`${API}/admin/auth/refresh`, () => HttpResponse.error()));
    await expect(refreshAccessToken()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(ended).toEqual([]);
  });

  it("ends the session when the backend says admin access was removed, but not on PERMISSION_DENIED", async () => {
    setAccessToken(tokens("t"));
    protectedEndpoint((auth, n) => (n === 1 ? fail(403, "PERMISSION_DENIED") : fail(403, "ADMIN_ACCESS_DENIED")));
    await expect(apiRequest("/admin/test", { auth: true })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(ended).toEqual([]);
    expect(getAccessToken()).toBe("t");

    await expect(apiRequest("/admin/test", { auth: true })).rejects.toMatchObject({ code: "ADMIN_ACCESS_DENIED" });
    expect(ended).toEqual(["access-removed"]);
  });

  it("an invalid access token also gets exactly one refresh + retry", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    setAccessToken(tokens("garbled"));
    const seen = protectedEndpoint((auth) => (auth === "Bearer garbled" ? fail(401, "INVALID_TOKEN") : ok("done")));
    await expect(apiRequest("/admin/test", { auth: true })).resolves.toBe("done");
    expect(seen).toEqual(["Bearer garbled", "Bearer access-1"]);
    expect(backend.calls.refresh).toBe(1);
    expect(ended).toEqual([]);
  });

  it("PERMISSION_DENIED after a refresh+retry keeps the admin signed in", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    setAccessToken(tokens("stale"));
    protectedEndpoint((auth) => (auth === "Bearer stale" ? fail(401, "TOKEN_EXPIRED") : fail(403, "PERMISSION_DENIED")));
    await expect(apiRequest("/admin/test", { auth: true })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(backend.calls.refresh).toBe(1);
    expect(ended).toEqual([]);
    expect(getAccessToken()).toBe("access-1");
  });

  it("SUPER_ADMIN_REQUIRED keeps the admin signed in and does not refresh", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    setAccessToken(tokens("t"));
    protectedEndpoint(() => fail(403, "SUPER_ADMIN_REQUIRED"));
    await expect(apiRequest("/admin/test", { auth: true })).rejects.toMatchObject({ code: "SUPER_ADMIN_REQUIRED" });
    expect(backend.calls.refresh).toBe(0);
    expect(ended).toEqual([]);
    expect(getAccessToken()).toBe("t");
  });

  it("CSRF_CHECK_FAILED on refresh is reported as an error, not as an ended session", async () => {
    const backend = adminBackend({ refresh: () => fail(403, "CSRF_CHECK_FAILED", "Request blocked: untrusted origin") });
    server.use(...backend.handlers);
    setAccessToken(tokens("stale"));
    protectedEndpoint(() => fail(401, "TOKEN_EXPIRED"));
    await expect(apiRequest("/admin/test", { auth: true })).rejects.toMatchObject({ status: 403, code: "CSRF_CHECK_FAILED" });
    expect(backend.calls.refresh).toBe(1);
    expect(ended).toEqual([]);
  });

  it("a late 401 reuses a token another request already refreshed (no second rotation)", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    setAccessToken(tokens("stale"));
    const seen = protectedEndpoint(async (auth, n) => {
      if (auth !== "Bearer stale") return ok("done");
      if (n === 2) await delay(80); // this response arrives after the other request has refreshed
      return fail(401, "TOKEN_EXPIRED");
    });
    const results = await Promise.all([apiRequest("/admin/test", { auth: true }), apiRequest("/admin/test", { auth: true })]);
    expect(results).toEqual(["done", "done"]);
    expect(backend.calls.refresh).toBe(1);
    expect(seen.filter((a) => a === "Bearer access-1")).toHaveLength(2);
    expect(ended).toEqual([]);
  });

  it("serialises refreshes through the cross-tab Web Lock when available", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    const names = [];
    const locks = { request: vi.fn((name, task) => (names.push(name), task())) };
    vi.stubGlobal("navigator", { ...navigator, locks });
    try {
      await refreshAccessToken();
      await refreshAccessToken();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(names).toEqual(["pbs-admin-token-refresh", "pbs-admin-token-refresh"]);
    expect(backend.calls.refresh).toBe(2);
  });

  it("revoked sessions end immediately without a refresh attempt", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    setAccessToken(tokens("t"));
    protectedEndpoint(() => fail(401, "SESSION_REVOKED"));
    await expect(apiRequest("/admin/test", { auth: true })).rejects.toMatchObject({ code: "SESSION_REVOKED" });
    expect(backend.calls.refresh).toBe(0);
    expect(ended).toEqual(["revoked"]);
  });
});

describe("admin auth API", () => {
  it("login sends the credentials and keeps only the access token (in memory)", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    const profile = await loginAdmin({ email: "a@test.example.com", password: "Secret123" });
    expect(backend.calls.loginBody).toEqual({ email: "a@test.example.com", password: "Secret123" });
    expect(profile).not.toHaveProperty("tokens");
    expect(profile.admin.permissions).toEqual(["audit_logs.view"]);
    expect(getAccessToken()).toBe("access-1");
  });

  it("restoreAdminSession = refresh cookie + /me", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    const profile = await restoreAdminSession();
    expect(profile.user.fullName).toBe("Unit Test Admin");
    expect(backend.calls).toMatchObject({ refresh: 1, me: 1 });
  });

  it("logout sends the bearer token and clears memory even if the server fails", async () => {
    const backend = adminBackend();
    server.use(...backend.handlers);
    setAccessToken(tokens("bye"));
    await logoutAdmin();
    expect(backend.calls.lastLogoutAuth).toBe("Bearer bye");
    expect(getAccessToken()).toBeNull();

    setAccessToken(tokens("bye2"));
    server.use(http.post(`${API}/admin/auth/logout`, () => HttpResponse.error()));
    await expect(logoutAdmin()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(getAccessToken()).toBeNull();
  });
});

describe("helpers", () => {
  it.each([
    [null, "/dashboard"],
    ["", "/dashboard"],
    ["/dashboard", "/dashboard"],
    ["/dashboard/users?role=CUSTOMER", "/dashboard/users?role=CUSTOMER"],
    ["//evil.example.com", "/dashboard"],
    ["https://evil.example.com/dashboard", "/dashboard"],
    ["/\\evil.example.com", "/dashboard"],
    ["/login", "/dashboard"],
    ["/dashboard/../login", "/dashboard"],
    ["javascript:alert(1)", "/dashboard"],
  ])("safeNextPath(%j) -> %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it("builds login URLs", () => {
    expect(loginUrl()).toBe("/login");
    expect(loginUrl({ next: "/dashboard/users", reason: "expired" })).toBe("/login?next=%2Fdashboard%2Fusers&reason=expired");
    expect(loginUrl({ next: "//evil.example.com" })).toBe("/login");
  });

  it("maps errors to session-end reasons by backend code, not by HTTP status", () => {
    expect(sessionEndReasonFor({ status: 401, code: "SESSION_REVOKED" })).toBe("revoked");
    expect(sessionEndReasonFor({ status: 401, code: "SESSION_EXPIRED" })).toBe("expired");
    expect(sessionEndReasonFor({ status: 401, code: "INVALID_REFRESH_TOKEN" })).toBe("expired");
    expect(sessionEndReasonFor({ status: 403, code: "ADMIN_DISABLED" })).toBe("access-removed");
    // Authorization and security errors never end the session.
    expect(sessionEndReasonFor({ status: 403, code: "PERMISSION_DENIED" })).toBeNull();
    expect(sessionEndReasonFor({ status: 403, code: "SUPER_ADMIN_REQUIRED" })).toBeNull();
    expect(sessionEndReasonFor({ status: 403, code: "CSRF_CHECK_FAILED" })).toBeNull();
    // The status alone decides nothing.
    expect(sessionEndReasonFor({ status: 401, code: "SOMETHING_NEW" })).toBeNull();
    expect(sessionEndReasonFor({ status: 401, code: "PERMISSION_DENIED" })).toBeNull();
    expect(sessionEndReasonFor({ status: 401 })).toBeNull();
    expect(sessionEndReasonFor({ status: 401, code: "toString" })).toBeNull();
    expect(sessionEndReasonFor({ status: 429, code: "RATE_LIMITED" })).toBeNull();
    expect(sessionEndReasonFor({ status: 0, code: "NETWORK_ERROR" })).toBeNull();
  });

  it("validates the login form", () => {
    expect(loginSchema.safeParse({ email: "", password: "" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "not-an-email", password: "x" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "  Admin@Example.com ", password: "x" }).data.email).toBe("Admin@Example.com");
  });

  it("gives safe login error messages", () => {
    expect(loginErrorMessage({ code: "INVALID_CREDENTIALS" })).toBe("Invalid email or password.");
    expect(loginErrorMessage({ code: "LOGIN_RATE_LIMITED", retryAfterSeconds: 512 })).toMatch(/9 minutes/);
    expect(loginErrorMessage({ code: "LOGIN_RATE_LIMITED", retryAfterSeconds: 20 })).toMatch(/1 minute\./);
    expect(loginErrorMessage({ code: "ADMIN_DISABLED" })).toMatch(/disabled/);
    expect(loginErrorMessage({ code: "WHATEVER", message: "internal detail" })).toBe("Sign-in failed. Please try again.");
  });
});
