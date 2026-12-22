// Phase 4 - security middleware and attack resistance.
require('./helpers/setup');

const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const { startApi } = require('./helpers/api');
const f = require('./helpers/factory');

let api;
let superToken;
const logs = [];
const origLog = console.log;
const origError = console.error;
const origWarn = console.warn;

before(async () => {
  const capture = (...a) => logs.push(a.map((x) => (x instanceof Error ? `${x.message}\n${x.stack}` : typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' '));
  console.log = capture;
  console.error = capture;
  console.warn = capture;
  api = await startApi();
  await f.ensureSuperAdmin();
  superToken = (await f.adminLoginViaApi(api, f.SUPER_ADMIN.email, f.SUPER_ADMIN.password)).accessToken;
});
after(async () => {
  console.log = origLog;
  console.error = origError;
  console.warn = origWarn;
  await api.close();
  await f.db.closePool();
});

describe('Helmet security headers', () => {
  test('API responses carry strict security headers', async () => {
    const res = await api.get('/api/health');
    const h = res.headers;
    assert.match(h['content-security-policy'], /default-src 'none'/);
    assert.match(h['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(h['x-content-type-options'], 'nosniff');
    assert.equal(h['referrer-policy'], 'no-referrer');
    assert.equal(h['cross-origin-resource-policy'], 'same-site');
    assert.equal(h['cross-origin-opener-policy'], 'same-origin');
    assert.ok(h['x-frame-options']);
    assert.equal(h['x-powered-by'], undefined);
  });

  test('HSTS is NOT sent outside production HTTPS', async () => {
    assert.equal((await api.get('/api/health')).headers['strict-transport-security'], undefined);
  });

  test('API responses are never cached (tokens / personal data)', async () => {
    const u = await f.registerViaApi(api);
    assert.equal(u.res.headers['cache-control'], 'no-store');
    assert.equal((await api.get('/api/health')).headers['cache-control'], 'no-store');
  });
});

describe('CORS', () => {
  test('admin panel origin may call auth endpoints with credentials', async () => {
    const res = await api.options('/api/admin/auth/login', {
      headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,authorization,x-active-role' },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:3000');
    assert.equal(res.headers['access-control-allow-credentials'], 'true');
    assert.match(res.headers['access-control-allow-headers'], /x-active-role/i);
  });

  test('other origins get no CORS permission (never a wildcard)', async () => {
    for (const origin of ['http://evil.example.com', 'null', 'http://localhost:3001']) {
      const res = await api.post('/api/auth/login', { email: 'a@b.com', password: 'x' }, { headers: { Origin: origin } });
      assert.equal(res.headers['access-control-allow-origin'], undefined, origin);
    }
  });

  test('mobile apps (no Origin header) are unaffected by CORS', async () => {
    const u = await f.registerViaApi(api);
    assert.equal(u.res.status, 201);
  });
});

describe('Request size and input validation', () => {
  test('oversized login body -> 413 JSON', async () => {
    const raw = JSON.stringify({ email: 'a@b.com', password: 'x'.repeat(1.1 * 1024 * 1024) });
    const res = await api.raw('POST', '/api/auth/login', { raw, headers: { 'content-type': 'application/json' } });
    assert.equal(res.status, 413);
    assert.equal(res.json.code, 'PAYLOAD_TOO_LARGE');
  });

  test('wrong JSON types and shapes are rejected, never crash the server', async () => {
    const bodies = [[], 'string', 42, null, { email: ['a@b.com'], password: 'x' }, { email: { $gt: '' }, password: 'x' }, { email: 'a@b.com', password: 12345678 }];
    for (const b of bodies) {
      const res = await api.raw('POST', '/api/auth/login', { raw: JSON.stringify(b), headers: { 'content-type': 'application/json' } });
      assert.ok([400].includes(res.status), `${JSON.stringify(b)} -> ${res.status}`);
    }
    assert.equal((await api.get('/api/health')).status, 200, 'server still healthy');
  });

  test('invalid query and path parameters are rejected', async () => {
    const h = f.bearer(superToken);
    assert.equal((await api.get('/api/admin/role-requests?pageSize=100000', { headers: h })).status, 400);
    assert.equal((await api.get('/api/admin/role-requests?page=-1', { headers: h })).status, 400);
    assert.equal((await api.get('/api/admin/role-requests?status=ANYTHING', { headers: h })).status, 400);
    assert.equal((await api.get('/api/admin/role-requests?unexpected=1', { headers: h })).status, 400);
    assert.equal((await api.get('/api/admin/role-requests/not-a-uuid/DOCTOR', { headers: h })).status, 400);
  });
});

describe('SQL injection attempts are treated as data', () => {
  const INJECTIONS = ["' OR '1'='1", "admin'--", "'; DROP TABLE users; --", '1 OR 1=1', "\" OR \"\"=\"", "') UNION SELECT password_hash FROM users --"];

  test('login: injection in email or password never logs anyone in', async () => {
    const u = await f.registerViaApi(api);
    for (const inj of INJECTIONS) {
      const r1 = await api.post('/api/auth/login', { email: inj, password: inj });
      assert.ok([400, 401].includes(r1.status), `email ${inj} -> ${r1.status}`);
      const r2 = await api.post('/api/auth/login', { email: u.email, password: inj });
      assert.equal(r2.status, 401, `password ${inj}`);
      const r3 = await api.post('/api/admin/auth/login', { email: f.SUPER_ADMIN.email, password: inj });
      assert.equal(r3.status, 401, `admin password ${inj}`);
    }
  });

  test('registration: injection text in the name is stored literally; tables intact', async () => {
    const name = "Robert'); DROP TABLE users;--";
    const u = await f.registerViaApi(api, { fullName: name });
    assert.equal(u.res.status, 201);
    const [row] = await f.db.query('SELECT full_name FROM users WHERE public_id = ?', [u.userPublicId]);
    assert.equal(row.full_name, name);
    const [t] = await f.db.query("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'");
    assert.equal(Number(t.n), 1);
  });

  test('role selection: injection in roleKey / X-Active-Role / profile is rejected or stored as data', async () => {
    const u = await f.registerViaApi(api);
    for (const inj of INJECTIONS) {
      const r = await api.post('/api/users/me/role-requests', { roleKey: inj }, { headers: f.bearer(u.accessToken) });
      assert.equal(r.status, 400, inj);
      const h = await api.get('/api/auth/me', { headers: { ...f.bearer(u.accessToken), 'X-Active-Role': inj } });
      assert.equal(h.status, 403, inj);
    }
    const r = await api.post('/api/users/me/role-requests', { roleKey: 'SELLER', profile: { businessName: "Shop' OR '1'='1" } }, { headers: f.bearer(u.accessToken) });
    assert.equal(r.status, 201);
    const [row] = await f.db.query('SELECT business_name FROM seller_profiles s JOIN users x ON x.id = s.user_id WHERE x.public_id = ?', [u.userPublicId]);
    assert.equal(row.business_name, "Shop' OR '1'='1");
  });

  test('search / filter inputs: injection in admin query parameters is rejected', async () => {
    const h = f.bearer(superToken);
    for (const inj of INJECTIONS) {
      const q = encodeURIComponent(inj);
      assert.equal((await api.get(`/api/admin/role-requests?roleKey=${q}`, { headers: h })).status, 400, inj);
      assert.equal((await api.get(`/api/admin/audit-logs?action=${q}`, { headers: h })).status, 400, inj);
      assert.equal((await api.get(`/api/admin/role-requests/${q}/DOCTOR`, { headers: h })).status, 400, inj);
    }
  });

  test('protected endpoints: injection inside a bearer token is rejected', async () => {
    for (const inj of INJECTIONS) {
      const res = await api.get('/api/users/me', { headers: { authorization: `Bearer ${inj}` } });
      assert.equal(res.status, 401, inj);
    }
  });
});

describe('Mass assignment, IDOR and cross-account access', () => {
  test('no endpoint lets a user change another user (all user routes are /me)', async () => {
    const a = await f.registerViaApi(api);
    const b = await f.registerViaApi(api);
    await api.patch('/api/users/me', { fullName: 'Changed By A' }, { headers: f.bearer(a.accessToken) });
    const bMe = await api.get('/api/users/me', { headers: f.bearer(b.accessToken) });
    assert.equal(bMe.json.data.user.fullName, 'Test User');
    assert.equal(bMe.json.data.user.id, b.userPublicId);
  });

  test('a user cannot pass another user\'s id to read or update data', async () => {
    const a = await f.registerViaApi(api);
    const b = await f.registerViaApi(api);
    const res = await api.patch('/api/users/me', { id: b.userPublicId, fullName: 'Hijack' }, { headers: f.bearer(a.accessToken) });
    assert.equal(res.status, 400);
    assert.equal((await api.get(`/api/users/${b.userPublicId}`, { headers: f.bearer(a.accessToken) })).status, 404);
  });

  test('a role profile route only ever returns the caller\'s own profile', async () => {
    const a = await f.registerViaApi(api);
    const b = await f.registerViaApi(api);
    await api.post('/api/users/me/role-requests', { roleKey: 'RIDER', profile: { vehicleType: 'VAN', vehicleNumber: 'B-ONLY' } }, { headers: f.bearer(b.accessToken) });
    await api.post(`/api/admin/role-requests/${b.userPublicId}/RIDER/decision`, { decision: 'APPROVE' }, { headers: f.bearer(superToken) });
    const res = await api.get('/api/users/me/roles/RIDER', { headers: f.bearer(a.accessToken) });
    assert.equal(res.status, 403, 'A does not have RIDER and cannot see B\'s rider profile');
  });

  test('a session cannot be used after its user id is swapped in the token', async () => {
    const a = await f.registerViaApi(api);
    const b = await f.registerViaApi(api);
    const jwt = require('jsonwebtoken');
    const config = require('../src/config/env');
    const aSid = jwt.decode(a.accessToken).sid;
    const forged = jwt.sign({ sid: aSid, typ: 'access' }, config.auth.jwtSecret, {
      algorithm: 'HS256', issuer: config.auth.jwtIssuer, audience: config.auth.appAudience, subject: b.userPublicId, expiresIn: 300,
    });
    assert.equal((await api.get('/api/users/me', { headers: f.bearer(forged) })).status, 401, 'session belongs to A, token claims B');
  });
});

describe('Safe errors and logs', () => {
  test('error responses never include stack traces for 4xx', async () => {
    for (const res of [await api.get('/api/users/me'), await api.post('/api/auth/login', { email: 'x' }), await api.get('/api/nope')]) {
      assert.equal(res.json.stack, undefined);
      assert.equal(res.json.success, false);
      assert.ok(res.json.code, 'machine-readable code present');
    }
  });

  test('passwords, hashes, tokens and the JWT secret never appear in server logs', async () => {
    const config = require('../src/config/env');
    const u = await f.registerViaApi(api);
    const l = await f.loginViaApi(api, u.email);
    await api.post('/api/auth/refresh', { refreshToken: l.refreshToken });
    await api.post('/api/auth/login', { email: u.email, password: 'WrongPassw0rdLogged?' });
    await f.adminLoginViaApi(api, f.SUPER_ADMIN.email, 'AdminWrongPass1');
    await api.post('/api/users/me/password', { currentPassword: 'NopeNope123', newPassword: 'Whatever123' }, { headers: f.bearer(l.accessToken) });
    const [row] = await f.db.query('SELECT password_hash FROM users WHERE public_id = ?', [u.userPublicId]);
    const all = logs.join('\n');
    for (const secret of [u.password, 'WrongPassw0rdLogged?', 'AdminWrongPass1', 'NopeNope123', 'Whatever123', row.password_hash, l.accessToken, l.refreshToken, u.refreshToken, config.auth.jwtSecret]) {
      assert.ok(!all.includes(secret), `leaked: ${secret.slice(0, 6)}...`);
    }
  });

  test('audit metadata strips sensitive keys even if a caller passes them', () => {
    const { sanitize } = require('../src/services/audit.service');
    const out = sanitize({ email: 'a@b.com', password: 'x', newPassword: 'y', refreshToken: 'z', nested: { otpCode: '123456', note: 'ok' } });
    assert.deepEqual(out, { email: 'a@b.com', nested: { note: 'ok' } });
  });
});
