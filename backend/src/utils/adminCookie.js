// The admin panel's refresh token lives in an HttpOnly cookie (decision P1):
//   - HttpOnly: browser JavaScript can never read it (XSS cannot steal it)
//   - SameSite=Strict: never sent on requests started by another site
//   - Path=/api/admin/auth: only sent to the admin refresh/logout endpoints
//   - Secure: HTTPS only (production)
// The mobile app is unaffected: it keeps receiving its refresh token in the JSON body.
const config = require('../config/env');

const { name: COOKIE_NAME, path: COOKIE_PATH } = config.auth.adminCookie;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,200}$/;

const baseOptions = () => ({
  httpOnly: true,
  secure: config.auth.adminCookie.secure,
  sameSite: 'strict',
  path: COOKIE_PATH,
});

// Reads one cookie value from the raw Cookie header (no extra dependency).
const readCookie = (req, name) => {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch (e) {
        return null;
      }
    }
  }
  return null;
};

// Returns { present, token }: token is null when the cookie is missing or malformed.
const readAdminRefreshCookie = (req) => {
  const value = readCookie(req, COOKIE_NAME);
  if (value === null) return { present: false, token: null };
  return { present: true, token: TOKEN_PATTERN.test(value) ? value : null };
};

const setAdminRefreshCookie = (res, refreshToken, expiresAtIso) => {
  const maxAge = Math.max(0, new Date(expiresAtIso).getTime() - Date.now());
  res.cookie(COOKIE_NAME, refreshToken, { ...baseOptions(), maxAge });
};

const clearAdminRefreshCookie = (res) => {
  res.clearCookie(COOKIE_NAME, baseOptions());
};

// The refresh token must never appear in an admin JSON response.
const withoutRefreshToken = (tokens) => {
  const { refreshToken, ...rest } = tokens; // eslint-disable-line no-unused-vars
  return rest;
};

module.exports = {
  ADMIN_COOKIE_NAME: COOKIE_NAME,
  readCookie,
  readAdminRefreshCookie,
  setAdminRefreshCookie,
  clearAdminRefreshCookie,
  withoutRefreshToken,
};
