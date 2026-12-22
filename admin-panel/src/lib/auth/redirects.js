/** Where admins land after signing in when no (safe) destination is given. */
export const DEFAULT_AFTER_LOGIN = "/dashboard";

/**
 * Validates a post-login destination taken from the URL (`?next=`).
 * Only internal /dashboard paths are allowed, which blocks open redirects such
 * as "//evil.com", "https://evil.com" or "/\evil.com".
 * @param {string | null | undefined} next
 * @returns {string}
 */
export function safeNextPath(next) {
  if (typeof next !== "string" || next.length === 0 || next.length > 512) return DEFAULT_AFTER_LOGIN;
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return DEFAULT_AFTER_LOGIN;
  // Resolve against a dummy origin and make sure it stayed on it.
  let url;
  try {
    url = new URL(next, "http://panel.invalid");
  } catch {
    return DEFAULT_AFTER_LOGIN;
  }
  if (url.origin !== "http://panel.invalid") return DEFAULT_AFTER_LOGIN;
  if (url.pathname !== "/dashboard" && !url.pathname.startsWith("/dashboard/")) return DEFAULT_AFTER_LOGIN;
  return `${url.pathname}${url.search}`;
}

/**
 * Builds the login URL for a signed-out visitor.
 * @param {{ next?: string, reason?: string }} [options]
 */
export function loginUrl({ next, reason } = {}) {
  const params = new URLSearchParams();
  if (next && safeNextPath(next) === next) params.set("next", next);
  if (reason) params.set("reason", reason);
  const qs = params.toString();
  return qs ? `/login?${qs}` : "/login";
}
