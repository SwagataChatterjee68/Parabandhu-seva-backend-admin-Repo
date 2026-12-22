/**
 * In-memory access token store.
 *
 * The admin access token lives ONLY in this module's memory: never in
 * localStorage, sessionStorage or cookies. A page reload loses it on purpose;
 * the session is restored through the HttpOnly refresh cookie instead.
 * The refresh token itself is never visible to JavaScript.
 */

/** @type {{ token: string, expiresAt: number } | null} */
let current = null;

/**
 * Stores the access token returned by login/refresh.
 * @param {{ accessToken: string, accessTokenExpiresIn: number }} tokens
 */
export function setAccessToken(tokens) {
  if (!tokens?.accessToken) throw new Error("setAccessToken: accessToken missing");
  const ttlMs = Math.max(0, Number(tokens.accessTokenExpiresIn) || 0) * 1000;
  current = { token: tokens.accessToken, expiresAt: Date.now() + ttlMs };
}

/** @returns {string | null} */
export function getAccessToken() {
  return current?.token ?? null;
}

/**
 * True when a token exists and is not about to expire.
 * @param {number} [marginMs] treat tokens expiring within this window as expired
 */
export function hasUsableAccessToken(marginMs = 15_000) {
  return Boolean(current) && current.expiresAt - marginMs > Date.now();
}

export function clearAccessToken() {
  current = null;
}
