// Loads variables from backend/.env and exposes them as one config object.
// Every other file reads settings from here instead of process.env directly.
// Variables already set in the real environment (e.g. by tests or a hosting
// provider) take priority over values in the .env file.
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
const { assertMainDatabaseName } = require('./databasePolicy');
const { parseCa } = require('./databaseSsl');

const toInt = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? fallback : n;
};
// Strict whole-number setting: unset/empty -> fallback; anything other than plain
// digits (e.g. "-5", "1.5", "10abc") -> NaN, which assertRuntimeConfig rejects.
const toStrictInt = (value, fallback) => {
  if (value === undefined || String(value).trim() === '') return fallback;
  const text = String(value).trim();
  return /^\d+$/.test(text) ? parseInt(text, 10) : NaN;
};
const toBool = (value, fallback = false) => {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
};
const toList = (value, fallback) =>
  (value || fallback)
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

// TRUST_PROXY: "false" (default) | number of proxy hops ("1") | "loopback" etc.
const parseTrustProxy = (value) => {
  if (value === undefined || value === '' || value === 'false') return false;
  if (/^\d+$/.test(value)) return parseInt(value, 10);
  if (value === 'true') return true; // allowed but discouraged - see README
  return value;
};

const nodeEnv = process.env.NODE_ENV || 'development';

const config = {
  nodeEnv,
  isProduction: nodeEnv === 'production',
  isTest: nodeEnv === 'test',
  port: toInt(process.env.PORT, 5000),
  corsOrigins: toList(process.env.CORS_ORIGINS, 'http://localhost:3000'),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  httpsEnabled: toBool(process.env.HTTPS_ENABLED, false),

  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: toInt(process.env.DB_PORT, 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    // Required, no fallback. Must be `parabandhu_seva` (single-database policy,
    // src/config/databasePolicy.js); checked below, before anything can connect.
    database: process.env.DB_NAME,
    // CA certificate of a managed database server; null = no TLS (src/config/databaseSsl.js).
    sslCa: parseCa(process.env.DB_SSL_CA),
    connectionLimit: toInt(process.env.DB_CONNECTION_LIMIT, 10),
    // Separate, smaller pool for Prisma (src/config/prisma.js). It opens connections
    // only when Prisma is first used; in Prisma phase P1 nothing uses it yet.
    prismaConnectionLimit: toInt(process.env.DB_PRISMA_CONNECTION_LIMIT, 5),
  },

  auth: {
    jwtSecret: process.env.JWT_ACCESS_SECRET || '',
    jwtIssuer: process.env.JWT_ISSUER || 'parabandhu-seva-api',
    appAudience: 'pbs-app',
    adminAudience: 'pbs-admin',
    accessTokenTtlSeconds: toInt(process.env.ACCESS_TOKEN_TTL_SECONDS, 15 * 60),
    appRefreshTtlDays: toInt(process.env.APP_REFRESH_TOKEN_TTL_DAYS, 30),
    adminRefreshTtlHours: toInt(process.env.ADMIN_REFRESH_TOKEN_TTL_HOURS, 12),
    bcryptRounds: toInt(process.env.BCRYPT_ROUNDS, 12),
    defaultCountryCode: process.env.DEFAULT_PHONE_COUNTRY_CODE || '91',
    // Admin panel refresh token cookie (decision P1). HttpOnly + SameSite=Strict
    // always; Secure in production (or when ADMIN_COOKIE_SECURE=true).
    adminCookie: {
      name: 'pbs_admin_rt',
      path: '/api/admin/auth',
      secure: toBool(process.env.ADMIN_COOKIE_SECURE, nodeEnv === 'production'),
    },
  },

  rateLimit: {
    redisUrl: process.env.REDIS_URL || '',
    // General API (every /api request without a dedicated limit): per user / IP.
    globalWindowMs: toStrictInt(process.env.RATE_LIMIT_GLOBAL_WINDOW_MS, 15 * 60 * 1000),
    globalMax: toStrictInt(process.env.RATE_LIMIT_GLOBAL_MAX, 100),
    loginWindowMs: toInt(process.env.RATE_LIMIT_LOGIN_WINDOW_MS, 15 * 60 * 1000),
    loginMaxPerIpAccount: toInt(process.env.RATE_LIMIT_LOGIN_MAX, 5),
    loginMaxPerAccount: toInt(process.env.RATE_LIMIT_LOGIN_ACCOUNT_MAX, 20),
    loginMaxPerIp: toInt(process.env.RATE_LIMIT_LOGIN_IP_MAX, 30),
    adminLoginWindowMs: toInt(process.env.RATE_LIMIT_ADMIN_LOGIN_WINDOW_MS, 15 * 60 * 1000),
    adminLoginMaxPerIpAccount: toInt(process.env.RATE_LIMIT_ADMIN_LOGIN_MAX, 5),
    adminLoginMaxPerAccount: toInt(process.env.RATE_LIMIT_ADMIN_LOGIN_ACCOUNT_MAX, 20),
    adminLoginMaxPerIp: toInt(process.env.RATE_LIMIT_ADMIN_LOGIN_IP_MAX, 30),
    registerWindowMs: toInt(process.env.RATE_LIMIT_REGISTER_WINDOW_MS, 60 * 60 * 1000),
    registerMax: toInt(process.env.RATE_LIMIT_REGISTER_MAX, 5),
    refreshWindowMs: toInt(process.env.RATE_LIMIT_REFRESH_WINDOW_MS, 15 * 60 * 1000),
    refreshMax: toInt(process.env.RATE_LIMIT_REFRESH_MAX, 30),
    // Signed-in admin panel requests (decision P2): counted per admin, separately
    // from the global limit, because one dashboard screen makes several calls.
    adminApiWindowMs: toInt(process.env.RATE_LIMIT_ADMIN_API_WINDOW_MS, 15 * 60 * 1000),
    adminApiMax: toInt(process.env.RATE_LIMIT_ADMIN_API_MAX, 600),
    // Google Login (POST /api/auth/google): failed attempts per IP.
    googleLoginWindowMs: toInt(process.env.RATE_LIMIT_GOOGLE_LOGIN_WINDOW_MS, 15 * 60 * 1000),
    googleLoginMax: toInt(process.env.RATE_LIMIT_GOOGLE_LOGIN_MAX, 30),
    // Dedicated per-user limits (signed-in app users). These endpoints are counted
    // HERE INSTEAD OF the general limit - see src/middleware/rateLimiters.js.
    // Provider discovery (GET /api/services/:publicId/providers).
    discoveryWindowMs: toStrictInt(process.env.RATE_LIMIT_DISCOVERY_WINDOW_MS, 60 * 1000),
    discoveryMax: toStrictInt(process.env.RATE_LIMIT_DISCOVERY_MAX, 60),
    // Provider availability read (GET /api/provider/availability).
    availabilityReadWindowMs: toStrictInt(process.env.RATE_LIMIT_AVAILABILITY_READ_WINDOW_MS, 60 * 1000),
    availabilityReadMax: toStrictInt(process.env.RATE_LIMIT_AVAILABILITY_READ_MAX, 30),
    // Provider availability change (PATCH /api/provider/availability).
    availabilityWriteWindowMs: toStrictInt(process.env.RATE_LIMIT_AVAILABILITY_WRITE_WINDOW_MS, 60 * 1000),
    availabilityWriteMax: toStrictInt(process.env.RATE_LIMIT_AVAILABILITY_WRITE_MAX, 10),
    // Provider heartbeat (POST /api/provider/availability/heartbeat). The app sends
    // one every 30-120 s (at most 2 / minute), so 6 / minute leaves room for retries.
    heartbeatWindowMs: toStrictInt(process.env.RATE_LIMIT_HEARTBEAT_WINDOW_MS, 60 * 1000),
    heartbeatMax: toStrictInt(process.env.RATE_LIMIT_HEARTBEAT_MAX, 6),
    // Live location of a provider on the way (sending and reading).
    locationWindowMs: toStrictInt(process.env.RATE_LIMIT_LOCATION_WINDOW_MS, 60 * 1000),
    locationMax: toStrictInt(process.env.RATE_LIMIT_LOCATION_MAX, 30),
    // Profile photos (GET /api/files/...), without a login: per IP address.
    filesWindowMs: toStrictInt(process.env.RATE_LIMIT_FILES_WINDOW_MS, 60 * 1000),
    filesMax: toStrictInt(process.env.RATE_LIMIT_FILES_MAX, 600),
    // Address search and map pin (GET /api/maps/...).
    mapsWindowMs: toStrictInt(process.env.RATE_LIMIT_MAPS_WINDOW_MS, 60 * 1000),
    mapsMax: toStrictInt(process.env.RATE_LIMIT_MAPS_MAX, 60),
    // Booking chat: reading (polling, mark as read) and sending.
    chatReadWindowMs: toStrictInt(process.env.RATE_LIMIT_CHAT_READ_WINDOW_MS, 60 * 1000),
    chatReadMax: toStrictInt(process.env.RATE_LIMIT_CHAT_READ_MAX, 60),
    chatSendWindowMs: toStrictInt(process.env.RATE_LIMIT_CHAT_SEND_WINDOW_MS, 60 * 1000),
    chatSendMax: toStrictInt(process.env.RATE_LIMIT_CHAT_SEND_MAX, 20),
    // Advocate verification documents (PUT /api/advocate/onboarding/documents/:type), per
    // user, in addition to the general limit: each one is scanned and encrypted.
    legalUploadWindowMs: toStrictInt(process.env.RATE_LIMIT_LEGAL_UPLOAD_WINDOW_MS, 60 * 60 * 1000),
    legalUploadMax: toStrictInt(process.env.RATE_LIMIT_LEGAL_UPLOAD_MAX, 20),
    // Reserved for future OTP / password-reset endpoints (not implemented yet).
    otpWindowMs: toInt(process.env.RATE_LIMIT_OTP_WINDOW_MS, 10 * 60 * 1000),
    otpMax: toInt(process.env.RATE_LIMIT_OTP_MAX, 3),
    passwordResetWindowMs: toInt(process.env.RATE_LIMIT_PASSWORD_RESET_WINDOW_MS, 15 * 60 * 1000),
    passwordResetMax: toInt(process.env.RATE_LIMIT_PASSWORD_RESET_MAX, 3),
  },

  // Google Maps web services (src/config/maps.js). Empty: address search answers 503.
  // Never set in tests, so no test can reach Google.
  maps: { serverKey: nodeEnv === 'test' ? '' : (process.env.GOOGLE_MAPS_SERVER_KEY || '').trim() },

  // Cloudflare R2 bucket for uploaded photos (src/config/storage.js). Empty: uploads answer 503.
  storage: {
    endpoint: (process.env.R2_ENDPOINT || '').trim(),
    bucket: (process.env.R2_BUCKET || '').trim(),
    key: (process.env.R2_ACCESS_KEY_ID || '').trim(),
    secret: (process.env.R2_SECRET_ACCESS_KEY || '').trim(),
    // This API's own public address; files are shown through /api/files.
    // On a developer's own computer it may be left out.
    publicApiUrl: (process.env.PUBLIC_API_URL || (nodeEnv === 'development' ? `http://localhost:${toInt(process.env.PORT, 5000)}` : '')).trim(),
    // A photo address saved on the live server must work on every phone.
    requirePublicHttps: nodeEnv === 'production',
  },

  // Legal Services (src/services/legal). Everything is off when these are empty.
  legal: {
    // First of the two locks for advocate search and booking: open ONLY with the exact
    // text "true". Needs the written Indian legal opinion first.
    publicAccessAllowed: (process.env.LEGAL_PUBLIC_ACCESS_ALLOWED || '').trim().toLowerCase() === 'true',
    // Encryption keys of legal documents: "1:<base64>,2:<base64>". Never used in tests.
    documentKeys: nodeEnv === 'test' ? '' : (process.env.LEGAL_DOCUMENT_KEYS || '').trim(),
    // ClamAV (clamd) on a private address. Never contacted by tests.
    scanner: { host: nodeEnv === 'test' ? '' : (process.env.LEGAL_SCANNER_HOST || '').trim(), port: toStrictInt(process.env.LEGAL_SCANNER_PORT, 3310) },
  },

  // Firebase Admin SDK, used only to verify Firebase ID tokens for Google Login.
  // Credentials come from a service-account JSON file outside version control
  // (FIREBASE_SERVICE_ACCOUNT_PATH) or from FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY.
  // When nothing is set, POST /api/auth/google answers 503 and everything else works.
  firebase: {
    projectId: (process.env.FIREBASE_PROJECT_ID || '').trim(),
    serviceAccountPath: (process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '').trim(),
    clientEmail: (process.env.FIREBASE_CLIENT_EMAIL || '').trim(),
    privateKey: process.env.FIREBASE_PRIVATE_KEY || '',
    // FCM topic the app subscribes to for Government Jobs & Exams notices.
    govtJobsTopic: (process.env.FCM_GOVT_JOBS_TOPIC || 'govt_jobs').trim(),
  },

  // Admin dashboard reporting. Daily trend buckets are counted in this fixed UTC
  // offset (India Standard Time by default; IST has no daylight saving).
  reporting: {
    utcOffset: (process.env.REPORTING_UTC_OFFSET || '+05:30').trim(),
  },
};

// Single-database policy: fail at load time (before any pool, client or script can
// connect) when DB_NAME is missing or names any database other than parabandhu_seva.
assertMainDatabaseName(config.db.database, 'DB_NAME');

const UTC_OFFSET_PATTERN =/^[+-](0\d|1[0-4]):[0-5]\d$/;

// Bounds for the general and dedicated per-user rate limits: whole numbers only.
// Request counts 1..100000; windows 1 second .. 24 hours.
const RATE_LIMIT_BOUNDS = Object.freeze({
  count: { min: 1, max: 100000 },
  windowMs: { min: 1000, max: 24 * 60 * 60 * 1000 },
});
const BOUNDED_RATE_LIMITS = [
  ['globalMax', 'RATE_LIMIT_GLOBAL_MAX', 'count'],
  ['globalWindowMs', 'RATE_LIMIT_GLOBAL_WINDOW_MS', 'windowMs'],
  ['discoveryMax', 'RATE_LIMIT_DISCOVERY_MAX', 'count'],
  ['discoveryWindowMs', 'RATE_LIMIT_DISCOVERY_WINDOW_MS', 'windowMs'],
  ['availabilityReadMax', 'RATE_LIMIT_AVAILABILITY_READ_MAX', 'count'],
  ['availabilityReadWindowMs', 'RATE_LIMIT_AVAILABILITY_READ_WINDOW_MS', 'windowMs'],
  ['availabilityWriteMax', 'RATE_LIMIT_AVAILABILITY_WRITE_MAX', 'count'],
  ['availabilityWriteWindowMs', 'RATE_LIMIT_AVAILABILITY_WRITE_WINDOW_MS', 'windowMs'],
  ['heartbeatMax', 'RATE_LIMIT_HEARTBEAT_MAX', 'count'],
  ['heartbeatWindowMs', 'RATE_LIMIT_HEARTBEAT_WINDOW_MS', 'windowMs'],
  ['locationMax', 'RATE_LIMIT_LOCATION_MAX', 'count'],
  ['locationWindowMs', 'RATE_LIMIT_LOCATION_WINDOW_MS', 'windowMs'],
  ['filesMax', 'RATE_LIMIT_FILES_MAX', 'count'],
  ['filesWindowMs', 'RATE_LIMIT_FILES_WINDOW_MS', 'windowMs'],
  ['mapsMax', 'RATE_LIMIT_MAPS_MAX', 'count'],
  ['mapsWindowMs', 'RATE_LIMIT_MAPS_WINDOW_MS', 'windowMs'],
  ['chatReadMax', 'RATE_LIMIT_CHAT_READ_MAX', 'count'],
  ['chatReadWindowMs', 'RATE_LIMIT_CHAT_READ_WINDOW_MS', 'windowMs'],
  ['chatSendMax', 'RATE_LIMIT_CHAT_SEND_MAX', 'count'],
  ['chatSendWindowMs', 'RATE_LIMIT_CHAT_SEND_WINDOW_MS', 'windowMs'],
  ['legalUploadMax', 'RATE_LIMIT_LEGAL_UPLOAD_MAX', 'count'],
  ['legalUploadWindowMs', 'RATE_LIMIT_LEGAL_UPLOAD_WINDOW_MS', 'windowMs'],
];

// Names only (never values) of rate-limit settings outside their bounds.
const rateLimitProblems = (rl) =>
  BOUNDED_RATE_LIMITS.filter(([key, , kind]) => {
    const v = rl[key];
    const { min, max } = RATE_LIMIT_BOUNDS[kind];
    return !Number.isInteger(v) || v < min || v > max;
  }).map(([, envName, kind]) => {
    const { min, max } = RATE_LIMIT_BOUNDS[kind];
    return `${envName} must be a whole number from ${min} to ${max}`;
  });

// Checks settings that the API cannot run safely without.
// Called by server.js / app.js (not by the database scripts).
const assertRuntimeConfig = () => {
  const problems = [];
  if (!config.auth.jwtSecret || config.auth.jwtSecret.length < 32) {
    problems.push('JWT_ACCESS_SECRET must be set to a random value of at least 32 characters');
  }
  if (!UTC_OFFSET_PATTERN.test(config.reporting.utcOffset)) {
    problems.push('REPORTING_UTC_OFFSET must look like +05:30 or -04:00');
  }
  problems.push(...rateLimitProblems(config.rateLimit));
  if (config.auth.bcryptRounds < 10 && !config.isTest) {
    problems.push('BCRYPT_ROUNDS must be at least 10 (12 recommended)');
  }
  if (config.isProduction) {
    if (config.db.user === 'root') problems.push('Do not use the MariaDB root account in production (DB_USER)');
    if (!config.db.password) problems.push('DB_PASSWORD must be set in production');
    if (config.corsOrigins.some((o) => o === '*')) problems.push('CORS_ORIGINS must not contain * in production');
    if (!config.auth.adminCookie.secure) problems.push('ADMIN_COOKIE_SECURE must not be false in production');
  }
  if (problems.length) {
    const err = new Error(`Invalid configuration:\n - ${problems.join('\n - ')}`);
    err.code = 'INVALID_CONFIG';
    throw err;
  }
};

config.assertRuntimeConfig = assertRuntimeConfig;
config.rateLimitProblems = rateLimitProblems;
config.RATE_LIMIT_BOUNDS = RATE_LIMIT_BOUNDS;

module.exports = config;
