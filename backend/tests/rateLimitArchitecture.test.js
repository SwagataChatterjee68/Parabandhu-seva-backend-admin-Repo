// Phase 6.4 hardening: general (global) vs dedicated per-user rate limits.
//
// Database-free. Two kinds of checks:
//   * The REAL app (src/app.js) for middleware order, configured defaults,
//     general limits and the authentication limiters. Only requests that are
//     rejected before any database lookup are sent (unknown routes -> 404,
//     missing/invalid tokens -> 401, invalid bodies -> 400).
//   * Small stub apps that mount the REAL dispatcher (createRateLimiters().apiRateLimiter)
//     exactly like app.js, with low limits and isolated in-memory stores, and
//     signed app tokens. Their route handlers only answer 200, so no
//     authenticateUser / database code runs.
// Nothing here connects to parabandhu_seva (NODE_ENV=test blocks it anyway).

// Use the built-in defaults, whatever backend/.env says (dotenv never overrides
// a variable that is already set), and the in-memory store (no Redis).
for (const key of [
  'RATE_LIMIT_GLOBAL_WINDOW_MS', 'RATE_LIMIT_GLOBAL_MAX',
  'RATE_LIMIT_LOGIN_WINDOW_MS', 'RATE_LIMIT_LOGIN_MAX', 'RATE_LIMIT_LOGIN_ACCOUNT_MAX', 'RATE_LIMIT_LOGIN_IP_MAX',
  'RATE_LIMIT_REGISTER_WINDOW_MS', 'RATE_LIMIT_REGISTER_MAX',
  'RATE_LIMIT_REFRESH_WINDOW_MS', 'RATE_LIMIT_REFRESH_MAX',
  'RATE_LIMIT_GOOGLE_LOGIN_WINDOW_MS', 'RATE_LIMIT_GOOGLE_LOGIN_MAX',
  'RATE_LIMIT_DISCOVERY_WINDOW_MS', 'RATE_LIMIT_DISCOVERY_MAX',
  'RATE_LIMIT_AVAILABILITY_READ_WINDOW_MS', 'RATE_LIMIT_AVAILABILITY_READ_MAX',
  'RATE_LIMIT_AVAILABILITY_WRITE_WINDOW_MS', 'RATE_LIMIT_AVAILABILITY_WRITE_MAX',
  'RATE_LIMIT_HEARTBEAT_WINDOW_MS', 'RATE_LIMIT_HEARTBEAT_MAX',
  'RATE_LIMIT_LOCATION_WINDOW_MS', 'RATE_LIMIT_LOCATION_MAX',
  'RATE_LIMIT_CHAT_READ_WINDOW_MS', 'RATE_LIMIT_CHAT_READ_MAX',
  'RATE_LIMIT_CHAT_SEND_WINDOW_MS', 'RATE_LIMIT_CHAT_SEND_MAX',
  'REDIS_URL',
]) {
  process.env[key] = '';
}
// One trusted proxy hop for the real app, so each test group can use its own
// simulated client IP (X-Forwarded-For) and the groups do not share counters.
process.env.TRUST_PROXY = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-only-jwt-secret-not-used-anywhere-else-0123456789abcdef';

const express = require('express');
const jwt = require('jsonwebtoken');
const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');

const config = require('../src/config/env');
const { signAccessToken } = require('../src/utils/tokens');
const rateLimiters = require('../src/middleware/rateLimiters');

const { createRateLimiters, dedicatedLimiterFor, DEDICATED_ROUTES } = rateLimiters;

// ---------- helpers ----------

const listen = (app) =>
  new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      resolve({ base, close: () => new Promise((r) => server.close(r)) });
    });
  });

const appToken = (userPublicId) => signAccessToken({ userPublicId, sessionPublicId: `sess-${userPublicId}`, audience: config.auth.appAudience });
const adminToken = (userPublicId) => signAccessToken({ userPublicId, sessionPublicId: `sess-${userPublicId}`, audience: config.auth.adminAudience });
// Correct shape, wrong signing key: must be treated as anonymous.
const forgedToken = (userPublicId) =>
  jwt.sign({ sid: 'x', typ: 'access' }, 'attacker-secret-attacker-secret-attacker-secret', {
    algorithm: 'HS256',
    issuer: config.auth.jwtIssuer,
    audience: config.auth.appAudience,
    subject: userPublicId,
  });

const call = async (base, method, path, { token, ip, body } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (ip) headers['X-Forwarded-For'] = ip;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (e) {
    json = null;
  }
  return { status: res.status, body: json, headers: res.headers };
};

// Sends `n` identical requests one after another; returns the status codes.
const repeat = async (n, fn) => {
  const out = [];
  for (let i = 0; i < n; i += 1) out.push((await fn(i)).status);
  return out;
};
const times = (n, v) => Array.from({ length: n }, () => v);

// Stub app: the real dispatcher mounted exactly like app.js, then routes that
// only answer 200 (paths taken from the real routers).
const SMALL = {
  globalMax: 5,
  globalWindowMs: 60000,
  discoveryMax: 3,
  discoveryWindowMs: 60000,
  availabilityReadMax: 3,
  availabilityReadWindowMs: 60000,
  availabilityWriteMax: 2,
  availabilityWriteWindowMs: 60000,
  heartbeatMax: 2,
  heartbeatWindowMs: 60000,
  chatReadMax: 3,
  chatReadWindowMs: 60000,
  chatSendMax: 2,
  chatSendWindowMs: 60000,
};
const stubApp = ({ trustProxy = false, limits = SMALL } = {}) => {
  const limiters = createRateLimiters({ ...config.rateLimit, ...limits }, { store: () => undefined });
  const app = express();
  app.set('trust proxy', trustProxy);
  app.use('/api', limiters.apiRateLimiter);
  app.use(express.json());
  const ok = (req, res) => res.json({ success: true });
  const r = express.Router();
  r.get('/services/categories', ok);
  r.get('/services', ok);
  r.get('/services/:publicId', ok);
  r.get('/services/:publicId/providers', ok);
  r.get('/provider/availability', ok);
  r.patch('/provider/availability', ok);
  r.post('/provider/availability/heartbeat', ok);
  r.get('/customer/bookings/:id/messages', ok);
  r.post('/customer/bookings/:id/messages', ok);
  r.get('/provider/services', ok);
  r.get('/provider/service-areas', ok);
  r.get('/users/me', ok);
  app.use('/api', r);
  return app;
};

const SVC = '22222222-2222-4222-8222-000000000001';
const DISCOVERY = `/api/services/${SVC}/providers`;

// ---------- configuration ----------

describe('Rate-limit configuration', () => {
  test('defaults: general 100 / 15 min; discovery 60 / min; availability read 30, write 10, heartbeat 6, location 30, chat 60 / 20 per minute', () => {
    const rl = config.rateLimit;
    assert.equal(rl.globalMax, 100);
    assert.equal(rl.globalWindowMs, 15 * 60 * 1000);
    assert.equal(rl.discoveryMax, 60);
    assert.equal(rl.discoveryWindowMs, 60 * 1000);
    assert.equal(rl.availabilityReadMax, 30);
    assert.equal(rl.availabilityReadWindowMs, 60 * 1000);
    assert.equal(rl.availabilityWriteMax, 10);
    assert.equal(rl.availabilityWriteWindowMs, 60 * 1000);
    assert.equal(rl.heartbeatMax, 6);
    assert.equal(rl.heartbeatWindowMs, 60 * 1000);
    assert.deepEqual([rl.locationMax, rl.locationWindowMs], [30, 60000]);
    assert.deepEqual([rl.filesMax, rl.filesWindowMs], [600, 60000]);
    assert.deepEqual([rl.mapsMax, rl.mapsWindowMs], [60, 60000]);
    assert.deepEqual([rl.chatReadMax, rl.chatReadWindowMs, rl.chatSendMax, rl.chatSendWindowMs], [60, 60000, 20, 60000]);
    assert.deepEqual(config.rateLimitProblems(rl), []);
  });

  test('the heartbeat limit leaves room above the fastest normal heartbeat (every 30 s)', () => {
    const { heartbeatInterval } = require('../src/services/providerAvailability.service');
    const fastestPerWindow = Math.ceil(config.rateLimit.heartbeatWindowMs / 1000 / heartbeatInterval(60));
    assert.equal(fastestPerWindow, 2);
    assert.ok(config.rateLimit.heartbeatMax >= fastestPerWindow * 2);
  });

  test('invalid or out-of-range values are refused at startup (names only, never values)', () => {
    const problems = config.rateLimitProblems({
      ...config.rateLimit,
      globalMax: 0,
      discoveryMax: NaN,
      availabilityReadMax: 100001,
      availabilityWriteWindowMs: 999,
      heartbeatWindowMs: 1.5,
    });
    assert.deepEqual(problems, [
      'RATE_LIMIT_GLOBAL_MAX must be a whole number from 1 to 100000',
      'RATE_LIMIT_DISCOVERY_MAX must be a whole number from 1 to 100000',
      'RATE_LIMIT_AVAILABILITY_READ_MAX must be a whole number from 1 to 100000',
      'RATE_LIMIT_AVAILABILITY_WRITE_WINDOW_MS must be a whole number from 1000 to 86400000',
      'RATE_LIMIT_HEARTBEAT_WINDOW_MS must be a whole number from 1000 to 86400000',
    ]);
  });

  test('non-numeric environment values (e.g. "-5", "10abc") are rejected, not silently truncated', () => {
    const { spawnSync } = require('child_process');
    const r = spawnSync(
      process.execPath,
      ['-e', "const c=require('./src/config/env'); process.stdout.write(JSON.stringify([c.rateLimit.heartbeatMax, c.rateLimit.discoveryMax, c.rateLimitProblems(c.rateLimit)]))"],
      { cwd: require('path').resolve(__dirname, '..'), encoding: 'utf8', env: { ...process.env, RATE_LIMIT_HEARTBEAT_MAX: '10abc', RATE_LIMIT_DISCOVERY_MAX: '-5' } }
    );
    assert.equal(r.status, 0, r.stderr);
    const [heartbeatMax, discoveryMax, problems] = JSON.parse(r.stdout);
    assert.equal(heartbeatMax, null); // NaN in JSON
    assert.equal(discoveryMax, null);
    assert.equal(problems.length, 2);
    assert.doesNotMatch(r.stdout, /10abc|-5/, 'values are not echoed');
  });
});

// ---------- exact route matching ----------

describe('Dedicated routes: exact method + path only', () => {
  const req = (method, path, token) => ({
    method,
    baseUrl: '/api',
    path,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  const t = appToken('u-match');

  test('only discovery, availability, heartbeat, location, maps and booking chat are dedicated', () => {
    assert.deepEqual(DEDICATED_ROUTES.map((r) => r.limiter), ['discovery', 'availabilityRead', 'availabilityWrite', 'heartbeat', 'location', 'location', 'maps', 'chatRead', 'chatRead', 'chatSend']);
  });

  test('matches the dedicated endpoints for a signed-in app user', () => {
    for (const side of ['customer', 'provider']) {
      assert.equal(dedicatedLimiterFor(req('GET', `/${side}/bookings/12/messages`, t)), 'chatRead');
      assert.equal(dedicatedLimiterFor(req('POST', `/${side}/bookings/12/messages/read`, t)), 'chatRead');
      assert.equal(dedicatedLimiterFor(req('POST', `/${side}/bookings/12/messages`, t)), 'chatSend');
      assert.equal(dedicatedLimiterFor(req('GET', `/${side}/bookings/12`, t)), null);
    }
    assert.equal(dedicatedLimiterFor(req('PUT', '/provider/bookings/12/location', t)), 'location');
    assert.equal(dedicatedLimiterFor(req('GET', '/customer/bookings/12/provider-location', t)), 'location');
    assert.equal(dedicatedLimiterFor(req('DELETE', '/provider/bookings/12/location', t)), null);
    for (const p of ['/maps/search', '/maps/reverse', '/maps/places/ChIJabc']) assert.equal(dedicatedLimiterFor(req('GET', p, t)), 'maps');
    assert.equal(dedicatedLimiterFor(req('GET', '/maps/search')), null, 'not signed in');
    assert.equal(dedicatedLimiterFor(req('POST', '/customer/bookings/12/messages')), null, 'not signed in');
    assert.equal(dedicatedLimiterFor(req('GET', `/services/${SVC}/providers`, t)), 'discovery');
    assert.equal(dedicatedLimiterFor(req('GET', '/provider/availability', t)), 'availabilityRead');
    assert.equal(dedicatedLimiterFor(req('PATCH', '/provider/availability', t)), 'availabilityWrite');
    assert.equal(dedicatedLimiterFor(req('POST', '/provider/availability/heartbeat', t)), 'heartbeat');
    // Express routing is case-insensitive and allows one trailing slash: same here.
    assert.equal(dedicatedLimiterFor(req('GET', `/Services/${SVC}/Providers/`, t)), 'discovery');
  });

  test('everything else - other methods, neighbouring paths, prefixes - uses the general limiter', () => {
    for (const [method, path] of [
      ['GET', '/services'],
      ['GET', '/services/categories'],
      ['GET', `/services/${SVC}`],
      ['POST', `/services/${SVC}/providers`],
      ['GET', `/services/${SVC}/providers/extra`],
      ['GET', '/services//providers'],
      ['PUT', '/provider/availability'],
      ['POST', '/provider/availability'],
      ['DELETE', '/provider/availability'],
      ['GET', '/provider/availability/heartbeat'],
      ['POST', '/provider/availability/heartbeat/extra'],
      ['GET', '/provider/services'],
      ['GET', '/provider/service-areas'],
      ['POST', '/auth/login'],
      ['POST', '/auth/refresh'],
    ]) {
      assert.equal(dedicatedLimiterFor(req(method, path, t)), null, `${method} ${path}`);
    }
  });

  test('without a verified APP token the dedicated limit is never used', () => {
    const path = `/services/${SVC}/providers`;
    assert.equal(dedicatedLimiterFor(req('GET', path)), null, 'anonymous');
    assert.equal(dedicatedLimiterFor(req('GET', path, forgedToken('u-match'))), null, 'forged signature');
    assert.equal(dedicatedLimiterFor(req('GET', path, adminToken('u-match'))), null, 'admin audience');
    assert.equal(dedicatedLimiterFor(req('GET', path, 'not-a-jwt')), null, 'garbage');
    const expired = jwt.sign({ sid: 's', typ: 'access', exp: Math.floor(Date.now() / 1000) - 10 }, config.auth.jwtSecret, {
      algorithm: 'HS256',
      issuer: config.auth.jwtIssuer,
      audience: config.auth.appAudience,
      subject: 'u-match',
    });
    assert.equal(dedicatedLimiterFor(req('GET', path, expired)), null, 'expired');
  });
});

// ---------- the real app: middleware order ----------

describe('Real app: middleware order', () => {
  const app = require('../src/app');
  const names = () => app.router.stack.map((l) => l.handle);

  test('apiRateLimiter is mounted once on /api, before body parsing and before every route', () => {
    const stack = app.router.stack;
    const limiterAt = stack.findIndex((l) => l.handle === rateLimiters.apiRateLimiter);
    assert.ok(limiterAt >= 0, 'apiRateLimiter is mounted');
    assert.equal(names().filter((h) => h === rateLimiters.apiRateLimiter).length, 1, 'mounted exactly once');
    assert.equal(names().filter((h) => h === rateLimiters.globalLimiter).length, 0, 'the global limiter is reached only through the dispatcher');
    const jsonAt = stack.findIndex((l) => l.name === 'jsonParser');
    const routerAt = stack.findIndex((l) => l.handle === require('../src/routes'));
    assert.ok(jsonAt > limiterAt, 'body parsing comes after rate limiting');
    assert.ok(routerAt > limiterAt, 'routes come after rate limiting');
  });

  test('the discovery route: authentication first, no second (double-counting) limiter', () => {
    const servicesRouter = require('../src/routes/services.routes');
    const { authenticateUser } = require('../src/middleware/auth');
    const layer = servicesRouter.stack.find((l) => l.route && l.route.path === '/:publicId/providers');
    const handlers = layer.route.stack.map((l) => l.handle);
    assert.equal(handlers[0], authenticateUser);
    const allLimiters = Object.values(rateLimiters).flat().filter((v) => typeof v === 'function');
    assert.ok(handlers.every((h) => !allLimiters.includes(h)), 'no limiter inside the route');
  });

  test('authentication routes keep their own limiters', () => {
    const authRouter = require('../src/routes/auth.routes');
    const handlersOf = (path) => authRouter.stack.find((l) => l.route && l.route.path === path).route.stack.map((l) => l.handle);
    assert.deepEqual(handlersOf('/login').slice(0, 3), rateLimiters.appLoginLimiters);
    assert.equal(handlersOf('/register')[0], rateLimiters.registerLimiter);
    assert.equal(handlersOf('/google')[0], rateLimiters.googleLoginLimiter);
    assert.equal(handlersOf('/refresh')[0], rateLimiters.refreshLimiter);
  });
});

// ---------- the real app: general limit and authentication limits ----------

describe('Real app: general limit and authentication protection', () => {
  let api;
  before(async () => {
    api = await listen(require('../src/app'));
  });
  after(async () => {
    await api.close();
  });

  test('general endpoints: 100 requests / 15 minutes, then 429 RATE_LIMITED', async () => {
    const ip = '198.51.100.1';
    const statuses = await repeat(100, () => call(api.base, 'GET', '/api/__no_such_route__', { ip }));
    assert.deepEqual(statuses, times(100, 404));
    const blocked = await call(api.base, 'GET', '/api/__no_such_route__', { ip });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'RATE_LIMITED');
    assert.ok(blocked.body.retryAfterSeconds > 0);
    assert.match(blocked.headers.get('ratelimit-policy'), /q=100; w=900/);
    // Still blocked for other general endpoints from the same client.
    assert.equal((await call(api.base, 'GET', '/api/services/categories', { ip })).status, 429);
  });

  test('anonymous discovery requests are counted by the general per-IP limit and still need a login', async () => {
    const ip = '198.51.100.2';
    const first = await call(api.base, 'GET', DISCOVERY, { ip });
    assert.equal(first.status, 401, 'authentication remains mandatory');
    assert.match(first.headers.get('ratelimit-policy'), /q=100; w=900/, 'general limit, not the 60/min one');
    const forged = await call(api.base, 'GET', DISCOVERY, { ip, token: forgedToken('someone') });
    assert.equal(forged.status, 401);
    assert.match(forged.headers.get('ratelimit-policy'), /q=100; w=900/);
  });

  test('signed-in discovery requests are counted by the dedicated 60 / minute limit', async () => {
    // Only the dispatcher decision is checked here (no request is sent, so no
    // session lookup runs); the stub-app tests below exercise the counting.
    const req = { method: 'GET', baseUrl: '/api', path: `/services/${SVC}/providers`, headers: { authorization: `Bearer ${appToken('u-real')}` } };
    assert.equal(dedicatedLimiterFor(req), 'discovery');
  });

  test('login: 5 failed attempts per IP + account, then 429 LOGIN_RATE_LIMITED', async () => {
    const ip = '198.51.100.3';
    const attempt = () => call(api.base, 'POST', '/api/auth/login', { ip, body: { email: 'rl-login@example.test' } }); // 400: no password
    assert.deepEqual(await repeat(5, attempt), times(5, 400));
    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'LOGIN_RATE_LIMITED');
  });

  test('registration: 5 per hour per IP, then 429', async () => {
    const ip = '198.51.100.4';
    const attempt = () => call(api.base, 'POST', '/api/auth/register', { ip, body: {} });
    assert.deepEqual(await repeat(5, attempt), times(5, 400));
    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'RATE_LIMITED');
    assert.match(blocked.body.message, /registration/i);
  });

  test('Google sign-in: 30 failed attempts per IP, then 429 LOGIN_RATE_LIMITED', async () => {
    const ip = '198.51.100.5';
    const attempt = () => call(api.base, 'POST', '/api/auth/google', { ip, body: {} });
    assert.deepEqual(await repeat(30, attempt), times(30, 400));
    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'LOGIN_RATE_LIMITED');
  });

  test('token refresh: 30 per IP, then 429', async () => {
    const ip = '198.51.100.6';
    const attempt = () => call(api.base, 'POST', '/api/auth/refresh', { ip, body: {} });
    assert.deepEqual(await repeat(30, attempt), times(30, 400));
    const blocked = await attempt();
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.message, /refresh/i);
  });

  test('a signed-in app token does not move authentication endpoints off the general limit', () => {
    for (const path of ['/auth/login', '/auth/register', '/auth/google', '/auth/refresh']) {
      const req = { method: 'POST', baseUrl: '/api', path, headers: { authorization: `Bearer ${appToken('u-auth')}` } };
      assert.equal(dedicatedLimiterFor(req), null, path);
    }
  });
});

// ---------- the dispatcher: independent limits ----------

describe('Discovery limit is independent of the general limit', () => {
  let api;
  before(async () => {
    api = await listen(stubApp());
  });
  after(async () => {
    await api.close();
  });

  test('allows the dedicated limit, then 429 with the discovery message', async () => {
    const token = appToken('cust-a');
    assert.deepEqual(await repeat(3, () => call(api.base, 'GET', DISCOVERY, { token })), [200, 200, 200]);
    const blocked = await call(api.base, 'GET', DISCOVERY, { token });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'RATE_LIMITED');
    assert.match(blocked.body.message, /provider searches/);
    assert.match(blocked.headers.get('ratelimit-policy'), /q=3; w=60/);
  });

  test('reaching the discovery limit does not use up the general limit', async () => {
    const token = appToken('cust-b');
    await repeat(4, () => call(api.base, 'GET', DISCOVERY, { token })); // 3 x 200 + 1 x 429
    // The full general allowance (5) is still there for every other endpoint.
    assert.deepEqual(await repeat(5, () => call(api.base, 'GET', '/api/services', { token })), times(5, 200));
    assert.equal((await call(api.base, 'GET', '/api/services', { token })).status, 429);
  });

  test('an exhausted general limit does not block discovery', async () => {
    const token = appToken('cust-c');
    assert.deepEqual(await repeat(5, () => call(api.base, 'GET', '/api/users/me', { token })), times(5, 200));
    assert.equal((await call(api.base, 'GET', '/api/users/me', { token })).status, 429);
    assert.equal((await call(api.base, 'GET', DISCOVERY, { token })).status, 200);
  });

  test('other /api/services endpoints stay under the general limit', async () => {
    const token = appToken('cust-d');
    const paths = ['/api/services', '/api/services/categories', `/api/services/${SVC}`, `${DISCOVERY}/extra`, '/api/services'];
    for (const p of paths) {
      const res = await call(api.base, 'GET', p, { token });
      assert.match(res.headers.get('ratelimit-policy'), /q=5; w=60/, p);
    }
    assert.equal((await call(api.base, 'GET', '/api/services', { token })).status, 429);
  });

  test('different customers have independent limits', async () => {
    const a = appToken('cust-e');
    const b = appToken('cust-f');
    await repeat(3, () => call(api.base, 'GET', DISCOVERY, { token: a }));
    assert.equal((await call(api.base, 'GET', DISCOVERY, { token: a })).status, 429);
    assert.equal((await call(api.base, 'GET', DISCOVERY, { token: b })).status, 200);
  });

  test('anonymous and forged-token requests fall back to the general per-IP limit', async () => {
    // trust proxy is off here, so every request comes from 127.0.0.1 whatever
    // X-Forwarded-For says.
    const fresh = await listen(stubApp());
    try {
      const statuses = await repeat(5, (i) => call(fresh.base, 'GET', DISCOVERY, { ip: `203.0.113.${i}` }));
      assert.deepEqual(statuses, times(5, 200));
      const anon = await call(fresh.base, 'GET', DISCOVERY, { ip: '203.0.113.99' });
      assert.equal(anon.status, 429, 'changing X-Forwarded-For does not reset the counter');
      assert.match(anon.body.message, /Too many requests/);
      const forged = await call(fresh.base, 'GET', DISCOVERY, { token: forgedToken('cust-z') });
      assert.equal(forged.status, 429, 'a forged token is just another anonymous request');
      const admin = await call(fresh.base, 'GET', DISCOVERY, { token: adminToken('admin-z') });
      assert.match(admin.headers.get('ratelimit-policy'), /q=5; w=60/, 'admin tokens do not get the customer limit');
    } finally {
      await fresh.close();
    }
  });
});

describe('Provider availability limits', () => {
  let api;
  before(async () => {
    api = await listen(stubApp());
  });
  after(async () => {
    await api.close();
  });

  test('GET availability uses its own read limit', async () => {
    const token = appToken('prov-a');
    assert.deepEqual(await repeat(3, () => call(api.base, 'GET', '/api/provider/availability', { token })), times(3, 200));
    const blocked = await call(api.base, 'GET', '/api/provider/availability', { token });
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.message, /availability requests/);
  });

  test('PATCH availability uses its own stricter write limit (separate from reads)', async () => {
    const token = appToken('prov-b');
    const patch = () => call(api.base, 'PATCH', '/api/provider/availability', { token, body: { isOnline: true } });
    assert.deepEqual(await repeat(2, patch), [200, 200]);
    const blocked = await patch();
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.message, /availability changes/);
    assert.equal((await call(api.base, 'GET', '/api/provider/availability', { token })).status, 200, 'reads are counted separately');
  });

  test('heartbeat uses its own limit and rejects excessive requests', async () => {
    const token = appToken('prov-c');
    const beat = () => call(api.base, 'POST', '/api/provider/availability/heartbeat', { token, body: {} });
    assert.deepEqual(await repeat(2, beat), [200, 200]);
    const blocked = await beat();
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.message, /heartbeat/);
    assert.equal((await beat()).status, 429);
  });

  test('an open chat does not use up the general limit; sending is limited on its own', async () => {
    const token = appToken('chat-a');
    const path = '/api/customer/bookings/12/messages';
    assert.deepEqual(await repeat(4, () => call(api.base, 'GET', path, { token })), [200, 200, 200, 429]);
    assert.deepEqual(await repeat(3, () => call(api.base, 'POST', path, { token, body: {} })), [200, 200, 429]);
    assert.deepEqual(await repeat(5, () => call(api.base, 'GET', '/api/provider/services', { token })), times(5, 200));
  });

  test('availability traffic does not use up the general limit; other provider APIs keep it', async () => {
    const token = appToken('prov-d');
    await repeat(3, () => call(api.base, 'GET', '/api/provider/availability', { token }));
    await repeat(2, () => call(api.base, 'POST', '/api/provider/availability/heartbeat', { token, body: {} }));
    const statuses = await repeat(5, () => call(api.base, 'GET', '/api/provider/services', { token }));
    assert.deepEqual(statuses, times(5, 200));
    assert.equal((await call(api.base, 'GET', '/api/provider/service-areas', { token })).status, 429);
  });

  test('availability endpoints cannot escape limiting: anonymous calls hit the general limit', async () => {
    const fresh = await listen(stubApp());
    try {
      const statuses = await repeat(5, () => call(fresh.base, 'POST', '/api/provider/availability/heartbeat', { body: {} }));
      assert.deepEqual(statuses, times(5, 200)); // the stub answers 200; the real route would answer 401
      assert.equal((await call(fresh.base, 'GET', '/api/provider/availability')).status, 429);
    } finally {
      await fresh.close();
    }
  });
});

describe('Client IP and proxy handling', () => {
  test('without a trusted proxy, X-Forwarded-For is ignored (one shared counter)', async () => {
    const api = await listen(stubApp({ trustProxy: false }));
    try {
      const statuses = await repeat(6, (i) => call(api.base, 'GET', '/api/services', { ip: `192.0.2.${i}` }));
      assert.deepEqual(statuses, [...times(5, 200), 429]);
    } finally {
      await api.close();
    }
  });

  test('with TRUST_PROXY=1, the client IP from the proxy is used (independent counters)', async () => {
    const api = await listen(stubApp({ trustProxy: 1 }));
    try {
      assert.deepEqual(await repeat(5, () => call(api.base, 'GET', '/api/services', { ip: '192.0.2.10' })), times(5, 200));
      assert.equal((await call(api.base, 'GET', '/api/services', { ip: '192.0.2.10' })).status, 429);
      assert.equal((await call(api.base, 'GET', '/api/services', { ip: '192.0.2.11' })).status, 200);
      // Only the hop added by the trusted proxy counts: a client-supplied extra
      // address in front does not change the identity.
      assert.equal((await call(api.base, 'GET', '/api/services', { ip: '10.9.9.9, 192.0.2.10' })).status, 429);
    } finally {
      await api.close();
    }
  });

  test('per-user limits ignore the IP: rotating X-Forwarded-For does not reset them', async () => {
    const api = await listen(stubApp({ trustProxy: 1 }));
    try {
      const token = appToken('cust-ip');
      const statuses = await repeat(4, (i) => call(api.base, 'GET', DISCOVERY, { token, ip: `192.0.2.${100 + i}` }));
      assert.deepEqual(statuses, [200, 200, 200, 429]);
    } finally {
      await api.close();
    }
  });
});
