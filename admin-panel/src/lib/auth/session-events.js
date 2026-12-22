/**
 * "The admin session has ended" notifications.
 *
 * Fired by the API client when the backend says the session is no longer valid
 * (expired, revoked, admin access removed) and by other browser tabs on sign-out.
 * The AdminSessionProvider listens and sends the admin to the login page.
 */

/** @typedef {"expired" | "revoked" | "access-removed" | "signed-out"} SessionEndReason */

const listeners = new Set();

/**
 * @param {(reason: SessionEndReason) => void} listener
 * @returns {() => void} unsubscribe
 */
export function onSessionEnded(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** @param {SessionEndReason} reason */
export function emitSessionEnded(reason) {
  for (const listener of [...listeners]) listener(reason);
}

const REASON_BY_CODE = {
  TOKEN_EXPIRED: "expired",
  SESSION_EXPIRED: "expired",
  REFRESH_TOKEN_MISSING: "expired",
  INVALID_REFRESH_TOKEN: "expired",
  AUTH_REQUIRED: "expired",
  INVALID_TOKEN: "expired",
  SESSION_REVOKED: "revoked",
  REFRESH_TOKEN_REUSED: "revoked",
  ACCOUNT_INACTIVE: "revoked",
  ADMIN_ACCESS_DENIED: "access-removed",
  ADMIN_DISABLED: "access-removed",
  ADMIN_NO_ROLES: "access-removed",
  ACCOUNT_SUSPENDED: "access-removed",
  ACCOUNT_PENDING: "access-removed",
};

/**
 * Decides whether an API error means the admin session is over.
 *
 * The decision uses the backend's error CODE, never the HTTP status alone:
 *   - authentication failures (codes above) end the session;
 *   - authorization failures (PERMISSION_DENIED, SUPER_ADMIN_REQUIRED) do NOT:
 *     the admin stays signed in and just sees an error;
 *   - CSRF_CHECK_FAILED is a security block, not an expired session: it is shown
 *     as an error and never signs the admin out;
 *   - 429, network, validation and server errors never end a session.
 * @param {{ status?: number, code?: string } | null | undefined} error
 * @returns {SessionEndReason | null}
 */
export function sessionEndReasonFor(error) {
  if (!error || typeof error.code !== "string") return null;
  return Object.hasOwn(REASON_BY_CODE, error.code) ? REASON_BY_CODE[error.code] : null;
}

/** Access-token errors that are worth exactly one refresh attempt. */
const REFRESHABLE_ACCESS_TOKEN_CODES = new Set(["TOKEN_EXPIRED", "INVALID_TOKEN"]);

/**
 * True when a failed request may succeed with a newly refreshed access token.
 * @param {{ status?: number, code?: string } | null | undefined} error
 */
export function isRefreshableAuthError(error) {
  return Boolean(error) && REFRESHABLE_ACCESS_TOKEN_CODES.has(error.code);
}

/** Messages shown on the login page after a session ends. */
export const SESSION_END_MESSAGES = {
  expired: "Your session has expired. Please sign in again.",
  revoked: "Your session was ended. Please sign in again.",
  "access-removed": "Your admin access has been removed or disabled. Contact a Super Admin if this is unexpected.",
  "signed-out": "You have been signed out.",
};
