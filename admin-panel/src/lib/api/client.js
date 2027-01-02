/**
 * Centralised HTTP client for the PARA BANDHU SEVA backend.
 *
 * Every request in the admin panel goes through `apiRequest`, so URL building,
 * headers, JSON parsing, error handling and admin authentication live in one place.
 *
 * Backend envelope (see backend/docs/API.md):
 *   success: { success: true,  message, data }
 *   error:   { success: false, message, code, details? }
 *
 * Authentication (decision P1):
 *   - `auth: true` adds "Authorization: Bearer <access token>" from memory.
 *   - The refresh token is an HttpOnly cookie that only the browser can send
 *     (credentials: "include"); this code never sees it.
 *   - On 401 TOKEN_EXPIRED / INVALID_TOKEN the request is retried ONCE after a refresh.
 *     Refreshes are single-flight (one at a time, shared by all callers) and,
 *     where supported, serialised across browser tabs with the Web Locks API.
 */
import { config } from "@/lib/config";
import { clearAccessToken, getAccessToken, hasUsableAccessToken, setAccessToken } from "@/lib/auth/token-store";
import { emitSessionEnded, isRefreshableAuthError, sessionEndReasonFor } from "@/lib/auth/session-events";

/** Message shown when the backend cannot be reached at all. */
export const NETWORK_ERROR_MESSAGE =
  "Cannot reach the server. Check that the backend is running and try again.";

const GENERIC_ERROR_MESSAGE = "Something went wrong. Please try again.";

export const REFRESH_PATH = "/admin/auth/refresh";

/**
 * Error thrown for every failed request.
 * `code` mirrors the backend's machine-readable error code; use it for logic.
 */
export class ApiRequestError extends Error {
  /**
   * @param {object} init
   * @param {number} init.status HTTP status (0 = network failure)
   * @param {string} init.code machine-readable code, e.g. "PERMISSION_DENIED"
   * @param {string} init.message safe, human-readable message
   * @param {Array<{field: string, message: string}> | object} [init.details]
   * @param {unknown} [init.data] `data` from the error body, if any
   * @param {number} [init.retryAfterSeconds] present on 429 responses
   */
  constructor({ status, code, message, details, data, retryAfterSeconds }) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.data = data;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Joins the configured API base URL with a path such as "/health/db".
 * @param {string} path
 * @param {Record<string, string | number | boolean | undefined | null>} [query]
 */
export function buildUrl(path, query) {
  if (!path.startsWith("/")) throw new Error(`API path must start with "/": ${path}`);
  const url = new URL(config.apiUrl + path);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

async function readJson(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** One HTTP round trip, no authentication logic. */
async function send(path, { method = "GET", body, query, headers, signal, download = false } = {}) {
  const isFile = body instanceof Blob; // an upload: the body is the file itself
  const init = {
    method,
    signal,
    cache: "no-store",
    // Lets the browser send/receive the HttpOnly admin refresh cookie.
    credentials: "include",
    headers: {
      Accept: "application/json",
      // Marks the request as coming from our own script (CSRF defence for cookie endpoints).
      "X-Requested-With": "XMLHttpRequest",
      ...(body !== undefined ? { "Content-Type": isFile ? body.type || "application/octet-stream" : "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: isFile ? body : JSON.stringify(body) } : {}),
  };

  let response;
  try {
    response = await fetch(buildUrl(path, query), init);
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new ApiRequestError({ status: 0, code: "NETWORK_ERROR", message: NETWORK_ERROR_MESSAGE });
  }

  if (download && response.ok) return response.blob(); // errors still come as JSON

  const payload = await readJson(response);

  if (!response.ok || payload?.success === false) {
    throw new ApiRequestError({
      status: response.status,
      code: payload?.code ?? `HTTP_${response.status}`,
      message: payload?.message ?? GENERIC_ERROR_MESSAGE,
      details: payload?.details,
      data: payload?.data,
      retryAfterSeconds: payload?.retryAfterSeconds,
    });
  }

  return payload?.data;
}

/* ------------------------------------------------------------------ */
/* Access-token refresh                                                */
/* ------------------------------------------------------------------ */

let refreshInFlight = null;

/** Runs `task` while holding a cross-tab lock, when the browser supports it. */
function withCrossTabLock(task) {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request("pbs-admin-token-refresh", task);
  }
  return task();
}

/**
 * Exchanges the refresh cookie for a new access token.
 * Concurrent callers share one request. If the backend says the session is over,
 * the in-memory token is cleared and a "session ended" event is emitted.
 * @returns {Promise<string>} the new access token
 */
export function refreshAccessToken() {
  if (!refreshInFlight) {
    refreshInFlight = withCrossTabLock(() => send(REFRESH_PATH, { method: "POST" }))
      .then((data) => {
        setAccessToken(data.tokens);
        return data.tokens.accessToken;
      })
      .catch((err) => {
        const reason = sessionEndReasonFor(err);
        if (reason) {
          clearAccessToken();
          emitSessionEnded(reason);
        }
        throw err;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

async function currentAccessToken() {
  if (hasUsableAccessToken()) return getAccessToken();
  return refreshAccessToken();
}

function withBearer(options, token) {
  return { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } };
}

function reportIfSessionEnded(err) {
  const reason = err instanceof ApiRequestError ? sessionEndReasonFor(err) : null;
  if (reason) {
    clearAccessToken();
    emitSessionEnded(reason);
  }
}

/**
 * Performs a request and returns the backend's `data` field.
 *
 * @template T
 * @param {string} path path below NEXT_PUBLIC_API_URL, e.g. "/health"
 * @param {object} [options]
 * @param {"GET"|"POST"|"PUT"|"PATCH"|"DELETE"} [options.method]
 * @param {unknown} [options.body] JSON-serialisable request body, or a File to upload
 * @param {Record<string, any>} [options.query] query-string parameters
 * @param {Record<string, string>} [options.headers] extra headers
 * @param {AbortSignal} [options.signal] cancels the request (TanStack Query passes one)
 * @param {boolean} [options.download] the answer is a file: resolves to a Blob
 * @param {boolean} [options.auth] send the admin access token (default false)
 * @returns {Promise<T>}
 */
export async function apiRequest(path, { auth = false, ...options } = {}) {
  if (!auth) return send(path, options);

  const token = await currentAccessToken();
  try {
    return await send(path, withBearer(options, token));
  } catch (err) {
    if (err instanceof ApiRequestError && isRefreshableAuthError(err)) {
      // Retry exactly once; a second failure is final (no loops).
      // If another request already refreshed while this one was in flight, reuse
      // that token instead of rotating the refresh cookie again.
      const latest = getAccessToken();
      const fresh = latest && latest !== token && hasUsableAccessToken() ? latest : await refreshAccessToken();
      try {
        return await send(path, withBearer(options, fresh));
      } catch (retryErr) {
        reportIfSessionEnded(retryErr);
        throw retryErr;
      }
    }
    reportIfSessionEnded(err);
    throw err;
  }
}
