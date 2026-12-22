import { describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { API, server } from "../msw/server";
import { apiRequest, ApiRequestError, buildUrl, NETWORK_ERROR_MESSAGE } from "@/lib/api/client";
import { resolveApiUrl } from "@/lib/config";
import { shouldRetry } from "@/lib/query-client";

describe("resolveApiUrl", () => {
  it("defaults to the local backend", () => {
    expect(resolveApiUrl(undefined)).toBe("http://localhost:5000/api");
    expect(resolveApiUrl("  ")).toBe("http://localhost:5000/api");
  });

  it("removes trailing slashes", () => {
    expect(resolveApiUrl("https://api.example.com/api///")).toBe("https://api.example.com/api");
  });

  it("rejects invalid or non-http URLs", () => {
    expect(() => resolveApiUrl("not a url")).toThrow(/not a valid URL/);
    expect(() => resolveApiUrl("ftp://example.com")).toThrow(/http/);
  });
});

describe("buildUrl", () => {
  it("joins the base URL and skips empty query values", () => {
    expect(buildUrl("/admin/users", { page: 2, q: "", status: undefined, role: null, active: false })).toBe(
      `${API}/admin/users?page=2&active=false`
    );
  });

  it("requires a leading slash", () => {
    expect(() => buildUrl("health")).toThrow(/must start with/);
  });
});

describe("apiRequest", () => {
  it("returns the data field of a successful response and sends the panel headers", async () => {
    let seen;
    server.use(
      http.get(`${API}/health`, ({ request }) => {
        seen = request;
        return HttpResponse.json({ success: true, message: "ok", data: { status: "ok" } });
      })
    );
    await expect(apiRequest("/health")).resolves.toEqual({ status: "ok" });
    expect(seen.headers.get("x-requested-with")).toBe("XMLHttpRequest");
    expect(seen.headers.get("accept")).toBe("application/json");
    expect(seen.headers.get("content-type")).toBeNull();
  });

  it("sends JSON bodies", async () => {
    let body;
    server.use(
      http.post(`${API}/echo`, async ({ request }) => {
        body = await request.json();
        expect(request.headers.get("content-type")).toBe("application/json");
        return HttpResponse.json({ success: true, message: "ok", data: null });
      })
    );
    await apiRequest("/echo", { method: "POST", body: { a: 1 } });
    expect(body).toEqual({ a: 1 });
  });

  it("turns the backend error envelope into an ApiRequestError", async () => {
    server.use(
      http.get(`${API}/admin/role-requests`, () =>
        HttpResponse.json(
          { success: false, message: "Permission denied", code: "PERMISSION_DENIED", details: { required: ["roles.review"] } },
          { status: 403 }
        )
      )
    );
    const err = await apiRequest("/admin/role-requests").catch((e) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ status: 403, code: "PERMISSION_DENIED", message: "Permission denied" });
    expect(err.details).toEqual({ required: ["roles.review"] });
  });

  it("keeps error data and retryAfterSeconds", async () => {
    server.use(
      http.get(`${API}/health/db`, () =>
        HttpResponse.json({ success: false, message: "Database connection failed", data: { status: "disconnected", reason: "Database server is not reachable" } }, { status: 503 })
      ),
      http.get(`${API}/limited`, () =>
        HttpResponse.json({ success: false, message: "Too many requests", code: "RATE_LIMITED", retryAfterSeconds: 30 }, { status: 429 })
      )
    );
    const dbErr = await apiRequest("/health/db").catch((e) => e);
    expect(dbErr.code).toBe("HTTP_503");
    expect(dbErr.data.reason).toBe("Database server is not reachable");
    const limitErr = await apiRequest("/limited").catch((e) => e);
    expect(limitErr).toMatchObject({ status: 429, code: "RATE_LIMITED", retryAfterSeconds: 30 });
  });

  it("uses a generic message when the body is not JSON", async () => {
    server.use(http.get(`${API}/broken`, () => new HttpResponse("<html>Bad gateway</html>", { status: 502 })));
    const err = await apiRequest("/broken").catch((e) => e);
    expect(err).toMatchObject({ status: 502, code: "HTTP_502", message: "Something went wrong. Please try again." });
  });

  it("treats success:false with HTTP 200 as an error", async () => {
    server.use(http.get(`${API}/odd`, () => HttpResponse.json({ success: false, message: "Nope", code: "X" })));
    await expect(apiRequest("/odd")).rejects.toMatchObject({ code: "X" });
  });

  it("reports network failures with a safe message", async () => {
    server.use(http.get(`${API}/down`, () => HttpResponse.error()));
    const err = await apiRequest("/down").catch((e) => e);
    expect(err).toMatchObject({ status: 0, code: "NETWORK_ERROR", message: NETWORK_ERROR_MESSAGE });
  });

  it("supports cancellation", async () => {
    server.use(
      http.get(`${API}/slow`, async () => {
        await new Promise((r) => setTimeout(r, 200));
        return HttpResponse.json({ success: true, data: 1 });
      })
    );
    const controller = new AbortController();
    const pending = apiRequest("/slow", { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("shouldRetry", () => {
  it("never retries 4xx answers", () => {
    expect(shouldRetry(0, new ApiRequestError({ status: 401, code: "TOKEN_EXPIRED", message: "x" }))).toBe(false);
    expect(shouldRetry(0, new ApiRequestError({ status: 429, code: "RATE_LIMITED", message: "x" }))).toBe(false);
  });

  it("retries network and server errors at most twice", () => {
    const err = new ApiRequestError({ status: 0, code: "NETWORK_ERROR", message: "x" });
    expect(shouldRetry(0, err)).toBe(true);
    expect(shouldRetry(1, err)).toBe(true);
    expect(shouldRetry(2, err)).toBe(false);
  });
});
