/**
 * Public runtime configuration for the admin panel.
 *
 * Only NEXT_PUBLIC_* variables are readable in the browser, and they are
 * embedded into the bundle at build time. Never put secrets in them.
 */

const DEFAULT_API_URL = "http://localhost:5000/api";

/**
 * Normalises and validates the backend base URL.
 * @param {string | undefined} raw
 * @returns {string} absolute http(s) URL without a trailing slash
 */
export function resolveApiUrl(raw) {
  const value = (raw ?? "").trim() || DEFAULT_API_URL;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`NEXT_PUBLIC_API_URL is not a valid URL: "${value}"`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("NEXT_PUBLIC_API_URL must start with http:// or https://");
  }
  return url.toString().replace(/\/+$/, "");
}

export const config = Object.freeze({
  apiUrl: resolveApiUrl(process.env.NEXT_PUBLIC_API_URL),
  appName: "Para Bandhu Seva",
  /** From package.json, set in next.config.mjs. */
  appVersion: process.env.NEXT_PUBLIC_APP_VERSION || null,
});
