// Rate limiting (express-rate-limit).
//
// Store: in-memory by default; shared Redis store when REDIS_URL is set
// (required when running more than one API instance, otherwise each instance
// counts separately).
//
// IP addresses come from req.ip, which honours TRUST_PROXY. Behind a proxy with
// TRUST_PROXY unset, every request would appear to come from the proxy's IP -
// see README "Proxy and deployment". X-Forwarded-For is never read directly.
//
// HOW /api REQUESTS ARE COUNTED (apiRateLimiter, mounted once in app.js before
// body parsing and before any route):
//
//   1. A request matching one of the DEDICATED_ROUTES below (exact method + exact
//      path) AND carrying a correctly signed app access token is counted ONLY by
//      that route's own per-user limiter (discovery, availability read/write,
//      heartbeat, booking chat, live location, address search). It does not use up the general limit.
//   2. Every other /api request - including anonymous or forged-token requests
//      to the dedicated paths - is counted by the general (global) limiter, as
//      before: per user when signed in, otherwise per IP.
//   Each request is therefore counted by exactly one of the two; nothing skips
//   rate limiting. Verified admin-panel requests skip the global limiter and are
//   counted by adminApiLimiter in admin.routes.js (decision P2, unchanged).
//   Authentication endpoints keep their own limiters in auth.routes.js IN
//   ADDITION to the general limit (unchanged).
//
// The limiters are made by createRateLimiters(settings) so tests can build
// isolated in-memory instances with small limits; the app uses the instances
// exported below (built once from src/config/env.js).
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const config = require('../config/env');
const { getRedisClient } = require('../config/redis');
const { peekAccessTokenSubject, peekAccessTokenSubjectFor, getBearerToken } = require('../utils/tokens');
const { normalizeEmail } = require('../utils/normalize');

const makeStore = (prefix) => {
  const client = getRedisClient();
  if (!client) return undefined; // express-rate-limit's default MemoryStore
  // eslint-disable-next-line global-require
  const { RedisStore } = require('rate-limit-redis');
  return new RedisStore({ prefix: `pbs:rl:${prefix}:`, sendCommand: (...args) => client.sendCommand(args) });
};

const ipKey = (req) => ipKeyGenerator(req.ip || '0.0.0.0');

const bodyEmail = (req) => {
  const raw = req.body && typeof req.body.email === 'string' ? req.body.email : '';
  return raw ? normalizeEmail(raw).slice(0, 191) : '';
};

const limitHandler = (message, code) => (req, res, next, options) => {
  const reset = req.rateLimit && req.rateLimit.resetTime ? req.rateLimit.resetTime.getTime() : Date.now() + options.windowMs;
  res.status(options.statusCode).json({
    success: false,
    message,
    code,
    retryAfterSeconds: Math.max(1, Math.ceil((reset - Date.now()) / 1000)),
  });
};

const build = ({ name, windowMs, limit, keyGenerator, skip, skipSuccessfulRequests = false, message, code = 'RATE_LIMITED', store }) =>
  rateLimit({
    windowMs,
    limit,
    keyGenerator,
    skip,
    skipSuccessfulRequests,
    standardHeaders: 'draft-8', // RateLimit-Policy + RateLimit headers
    legacyHeaders: false,
    store: store ? store(name) : makeStore(name),
    handler: limitHandler(message, code),
  });

// Full request path, e.g. "/api/services/<id>/providers" (query string excluded).
const fullPath = (req) => `${req.baseUrl || ''}${req.path || ''}`;

// Verified admin-panel request: an /api/admin path carrying a correctly signed
// access token for the admin audience. Returns the admin's user public id or null.
// (Only the signature and audience are checked here; authenticateAdmin still
// validates the session and admin status on the route itself.)
const verifiedAdminSubject = (req) => {
  if (!(req.originalUrl || '').startsWith('/api/admin/')) return null;
  const token = getBearerToken(req);
  return token ? peekAccessTokenSubjectFor(token, config.auth.adminAudience) : null;
};

// Signed-in mobile-app user: a correctly signed, unexpired APP access token.
// Returns the user's public id or null. (authenticateUser still checks the
// session, account status and roles on the route itself.)
const verifiedAppSubject = (req) => {
  const token = getBearerToken(req);
  return token ? peekAccessTokenSubjectFor(token, config.auth.appAudience) : null;
};

// The ONLY endpoints with their own limit instead of the general one. Exact
// method + exact path (Express matches paths case-insensitively and allows one
// trailing slash, so these patterns do the same). HEAD is answered by GET routes.
const PUBLIC_ID = '[^/]+';
const DEDICATED_ROUTES = Object.freeze([
  { limiter: 'discovery', methods: ['GET', 'HEAD'], pattern: new RegExp(`^/api/services/${PUBLIC_ID}/providers/?$`, 'i') },
  { limiter: 'availabilityRead', methods: ['GET', 'HEAD'], pattern: /^\/api\/provider\/availability\/?$/i },
  { limiter: 'availabilityWrite', methods: ['PATCH'], pattern: /^\/api\/provider\/availability\/?$/i },
  { limiter: 'heartbeat', methods: ['POST'], pattern: /^\/api\/provider\/availability\/heartbeat\/?$/i },
  { limiter: 'location', methods: ['GET', 'HEAD'], pattern: /^\/api\/customer\/bookings\/[^/]+\/provider-location\/?$/i },
  { limiter: 'location', methods: ['PUT'], pattern: /^\/api\/provider\/bookings\/[^/]+\/location\/?$/i },
  { limiter: 'maps', methods: ['GET', 'HEAD'], pattern: /^\/api\/maps\/(search|reverse|places\/[^/]+)\/?$/i },
  { limiter: 'chatRead', methods: ['GET', 'HEAD'], pattern: /^\/api\/(customer|provider)\/bookings\/[^/]+\/messages\/?$/i },
  { limiter: 'chatRead', methods: ['POST'], pattern: /^\/api\/(customer|provider)\/bookings\/[^/]+\/messages\/read\/?$/i },
  { limiter: 'chatSend', methods: ['POST'], pattern: /^\/api\/(customer|provider)\/bookings\/[^/]+\/messages\/?$/i },
]);

// Name of the dedicated limiter for this request, or null (-> general limiter).
const dedicatedLimiterFor = (req) => {
  const path = fullPath(req);
  const route = DEDICATED_ROUTES.find((r) => r.methods.includes(req.method) && r.pattern.test(path));
  if (!route) return null;
  return verifiedAppSubject(req) ? route.limiter : null;
};

const createRateLimiters = (rl = config.rateLimit, { store } = {}) => {
  const b = (opts) => build({ ...opts, store });

  // 1. Global (general API): 100 requests / 15 min. Signed-in requests are counted
  //    per USER (so many mobile users behind one carrier IP do not block each
  //    other); anonymous requests are counted per IP. Verified admin-panel
  //    requests are counted by adminApiLimiter instead (decision P2).
  const globalLimiter = b({
    name: 'global',
    windowMs: rl.globalWindowMs,
    limit: rl.globalMax,
    skip: (req) => verifiedAdminSubject(req) !== null,
    keyGenerator: (req) => {
      const token = getBearerToken(req);
      const sub = token ? peekAccessTokenSubject(token) : null;
      return sub ? `user:${sub}` : `ip:${ipKey(req)}`;
    },
    message: 'Too many requests. Please slow down and try again later.',
  });

  // 2. Login (app and admin each get their own set). Only FAILED attempts count:
  //    - per IP + account  : the configured "5 per 15 minutes"
  //    - per account (any IP): stops attacks spread over many IPs, temporary only
  //    - per IP (any account): stops one IP trying many accounts
  const loginLimiters = (prefix, { windowMs, perIpAccount, perAccount, perIp }) => [
    b({
      name: `${prefix}-ip-account`,
      windowMs,
      limit: perIpAccount,
      skipSuccessfulRequests: true,
      keyGenerator: (req) => `${ipKey(req)}|${bodyEmail(req)}`,
      message: 'Too many failed login attempts. Please wait and try again.',
      code: 'LOGIN_RATE_LIMITED',
    }),
    b({
      name: `${prefix}-account`,
      windowMs,
      limit: perAccount,
      skipSuccessfulRequests: true,
      skip: (req) => !bodyEmail(req),
      keyGenerator: (req) => bodyEmail(req),
      message: 'Too many failed login attempts for this account. Please wait and try again.',
      code: 'LOGIN_RATE_LIMITED',
    }),
    b({
      name: `${prefix}-ip`,
      windowMs,
      limit: perIp,
      skipSuccessfulRequests: true,
      keyGenerator: ipKey,
      message: 'Too many failed login attempts. Please wait and try again.',
      code: 'LOGIN_RATE_LIMITED',
    }),
  ];

  const appLoginLimiters = loginLimiters('login', {
    windowMs: rl.loginWindowMs,
    perIpAccount: rl.loginMaxPerIpAccount,
    perAccount: rl.loginMaxPerAccount,
    perIp: rl.loginMaxPerIp,
  });

  const adminLoginLimiters = loginLimiters('admin-login', {
    windowMs: rl.adminLoginWindowMs,
    perIpAccount: rl.adminLoginMaxPerIpAccount,
    perAccount: rl.adminLoginMaxPerAccount,
    perIp: rl.adminLoginMaxPerIp,
  });

  // 3. Registration: 5 per hour per IP (all attempts count).
  const registerLimiter = b({
    name: 'register',
    windowMs: rl.registerWindowMs,
    limit: rl.registerMax,
    keyGenerator: ipKey,
    message: 'Too many registration attempts from this network. Please try again later.',
  });

  // 4. Token refresh: per IP.
  const refreshLimiter = b({
    name: 'refresh',
    windowMs: rl.refreshWindowMs,
    limit: rl.refreshMax,
    keyGenerator: ipKey,
    message: 'Too many token refresh attempts. Please try again later.',
  });

  // 4b. Google Login: failed attempts per IP (successful sign-ins are not counted).
  const googleLoginLimiter = b({
    name: 'google-login',
    windowMs: rl.googleLoginWindowMs,
    limit: rl.googleLoginMax,
    skipSuccessfulRequests: true,
    keyGenerator: ipKey,
    message: 'Too many failed Google sign-in attempts. Please wait and try again.',
    code: 'LOGIN_RATE_LIMITED',
  });

  // 5. Change password: failed "current password" checks per signed-in user.
  const changePasswordLimiter = b({
    name: 'change-password',
    windowMs: rl.loginWindowMs,
    limit: rl.loginMaxPerIpAccount,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `user:${req.auth.userPublicId}`,
    message: 'Too many failed password change attempts. Please wait and try again.',
    code: 'PASSWORD_CHANGE_RATE_LIMITED',
  });

  // 5b. Delete account: failed confirmations per signed-in user (same budget).
  const deleteAccountLimiter = b({
    name: 'delete-account',
    windowMs: rl.loginWindowMs,
    limit: rl.loginMaxPerIpAccount,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `user:${req.auth.userPublicId}`,
    message: 'Too many failed attempts. Please wait and try again.',
    code: 'ACCOUNT_DELETE_RATE_LIMITED',
  });

  // 5c. Uploads of Legal documents (verification, cases, appointments), per signed-in user, in addition to the general limit.
  const legalUploadLimiter = b({
    name: 'legal-upload',
    windowMs: rl.legalUploadWindowMs,
    limit: rl.legalUploadMax,
    keyGenerator: (req) => `user:${req.auth.userPublicId}`,
    message: 'Too many document uploads. Please wait and try again.',
  });

  // 6. Signed-in admin panel requests: 600 / 15 min per admin (configurable).
  //    Requests without a verified admin token were already counted by the global
  //    limiter, so they are skipped here.
  const adminApiLimiter = b({
    name: 'admin-api',
    windowMs: rl.adminApiWindowMs,
    limit: rl.adminApiMax,
    skip: (req) => verifiedAdminSubject(req) === null,
    keyGenerator: (req) => `admin:${verifiedAdminSubject(req)}`,
    message: 'Too many admin requests. Please slow down and try again shortly.',
  });

  // 6b. Profile photos (GET /api/files/...): images load without a login token and many at
  //     once, so they have their own per-IP limit INSTEAD of the general one (app.js).
  const filesLimiter = b({
    name: 'files',
    windowMs: rl.filesWindowMs,
    limit: rl.filesMax,
    keyGenerator: ipKey,
    message: 'Too many photo requests. Please wait a moment and try again.',
  });

  // 7. Dedicated per-user limits (see DEDICATED_ROUTES). Only reached through
  //    apiRateLimiter, which sends a request here only when it carries a verified
  //    app token, so the key is always the signed-in user's public id.
  const userKey = (req) => `user:${verifiedAppSubject(req)}`;
  const dedicated = {
    // GET /api/services/:publicId/providers - 60 / minute per user.
    discovery: b({
      name: 'discovery',
      windowMs: rl.discoveryWindowMs,
      limit: rl.discoveryMax,
      keyGenerator: userKey,
      message: 'Too many provider searches. Please wait a moment and try again.',
    }),
    // GET /api/provider/availability - 30 / minute per provider.
    availabilityRead: b({
      name: 'availability-read',
      windowMs: rl.availabilityReadWindowMs,
      limit: rl.availabilityReadMax,
      keyGenerator: userKey,
      message: 'Too many availability requests. Please wait a moment and try again.',
    }),
    // PATCH /api/provider/availability - 10 / minute per provider.
    availabilityWrite: b({
      name: 'availability-write',
      windowMs: rl.availabilityWriteWindowMs,
      limit: rl.availabilityWriteMax,
      keyGenerator: userKey,
      message: 'Too many availability changes. Please wait a moment and try again.',
    }),
    // POST /api/provider/availability/heartbeat - 6 / minute per provider.
    heartbeat: b({
      name: 'heartbeat',
      windowMs: rl.heartbeatWindowMs,
      limit: rl.heartbeatMax,
      keyGenerator: userKey,
      message: 'Too many heartbeat requests. Please wait a moment and try again.',
    }),
    // PUT /api/provider/bookings/:id/location and GET /api/customer/bookings/:id/provider-location
    // - 30 / minute per user (normal use: every 15 seconds).
    location: b({
      name: 'location',
      windowMs: rl.locationWindowMs,
      limit: rl.locationMax,
      keyGenerator: userKey,
      message: 'Too many location requests. Please wait a moment and try again.',
    }),
    // GET /api/maps/... - 60 / minute per user (one request per pause while typing).
    maps: b({
      name: 'maps',
      windowMs: rl.mapsWindowMs,
      limit: rl.mapsMax,
      keyGenerator: userKey,
      message: 'Too many address searches. Please wait a moment and try again.',
    }),
    // GET .../bookings/:id/messages and POST .../messages/read - 60 / minute per user
    // (an open chat polls every few seconds).
    chatRead: b({
      name: 'chat-read',
      windowMs: rl.chatReadWindowMs,
      limit: rl.chatReadMax,
      keyGenerator: userKey,
      message: 'Too many chat requests. Please wait a moment and try again.',
    }),
    // POST .../bookings/:id/messages - 20 / minute per user (each one is a push).
    chatSend: b({
      name: 'chat-send',
      windowMs: rl.chatSendWindowMs,
      limit: rl.chatSendMax,
      keyGenerator: userKey,
      message: 'You are sending messages too fast. Please wait a moment and try again.',
    }),
  };

  // Mounted once on /api in app.js: picks exactly ONE limiter per request.
  const apiRateLimiter = (req, res, next) => {
    const name = dedicatedLimiterFor(req);
    return (name ? dedicated[name] : globalLimiter)(req, res, next);
  };

  return {
    apiRateLimiter,
    globalLimiter,
    appLoginLimiters,
    adminLoginLimiters,
    registerLimiter,
    refreshLimiter,
    googleLoginLimiter,
    changePasswordLimiter,
    deleteAccountLimiter,
    legalUploadLimiter,
    adminApiLimiter,
    filesLimiter,
    discoveryLimiter: dedicated.discovery,
    availabilityReadLimiter: dedicated.availabilityRead,
    availabilityWriteLimiter: dedicated.availabilityWrite,
    heartbeatLimiter: dedicated.heartbeat,
  };
};

// OTP (3 / 10 min) and password reset (3 / 15 min) limits are configured in
// .env but no endpoints exist yet - they will use build() the same way.

module.exports = {
  ...createRateLimiters(),
  createRateLimiters,
  DEDICATED_ROUTES,
  dedicatedLimiterFor,
};
