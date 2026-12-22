// CSRF protection for endpoints that authenticate with the admin refresh COOKIE
// (POST /api/admin/auth/refresh and cookie-based logout).
//
// Browsers attach cookies automatically, so a hostile site could try to trigger
// these endpoints. Two independent checks stop that:
//   1. X-Requested-With: XMLHttpRequest - a custom header that a cross-site
//      form cannot set, and that a cross-site fetch cannot send without a CORS
//      preflight (which our CORS allow-list refuses).
//   2. Origin must be one of CORS_ORIGINS. Browsers always send Origin on POST
//      requests made by fetch, so a missing Origin is refused too.
// SameSite=Strict on the cookie is a third layer.
const config = require('../config/env');
const ApiError = require('../utils/ApiError');

const csrfError = () => new ApiError(403, 'Request blocked: untrusted origin', undefined, 'CSRF_CHECK_FAILED');

const isTrustedBrowserRequest = (req) => {
  if (req.get('X-Requested-With') !== 'XMLHttpRequest') return false;
  const origin = req.get('Origin');
  return Boolean(origin) && config.corsOrigins.includes(origin);
};

const assertTrustedBrowserRequest = (req) => {
  if (!isTrustedBrowserRequest(req)) throw csrfError();
};

const requireTrustedOrigin = (req, res, next) => {
  assertTrustedBrowserRequest(req);
  next();
};

module.exports = { isTrustedBrowserRequest, assertTrustedBrowserRequest, requireTrustedOrigin };
