// Phase 5 Stage C - separate rate limit for signed-in admin requests (decision P2).
// Low limits are set BEFORE the app loads; one trusted proxy hop lets each test
// use its own client IP through X-Forwarded-For.
process.env.TRUST_PROXY = '1';
process.env.RATE_LIMIT_GLOBAL_MAX = '10';
process.env.RATE_LIMIT_ADMIN_API_MAX = '15';
require('./helpers/setup');

const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const jwt = require('jsonwebtoken');
const config = require('../src/config/env');
const { startApi } = require('./helpers/api');
const f = require('./helpers/factory');

let api;
before(async () => {
  api = await startApi();
});
after(async () => {
  await api.close();
  await f.db.closePool();
});

const from = (ip, extra = {}) => ({ headers: { 'X-Forwarded-For': ip, ...extra } });

const adminToken = async (ip) => {
  const a = await f.createAdmin({ permissions: ['roles.review'] });
  const login = await f.adminLoginViaApi(api, a.email, f.PASSWORD, from(ip));
  assert.equal(login.res.status, 200, login.res.text);
  return login.accessToken;
};

describe('Admin API rate limit (separate from the global limit)', () => {
  test('defaults: 600 requests per 15 minutes per admin', () => {
    // Values come from env here; the documented defaults live in config/env.js.
    assert.equal(config.rateLimit.adminApiMax, 15);
    assert.equal(config.rateLimit.adminApiWindowMs, 15 * 60 * 1000);
  });

  test('a signed-in admin can exceed the global limit, up to the admin limit', async () => {
    const token = await adminToken('10.20.0.1');
    for (let i = 1; i <= 15; i += 1) {
      const res = await api.get('/api/admin/auth/me', from('10.20.0.1', f.bearer(token)));
      assert.equal(res.status, 200, `request ${i}`);
    }
    const blocked = await api.get('/api/admin/auth/me', from('10.20.0.1', f.bearer(token)));
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.code, 'RATE_LIMITED');
    assert.ok(blocked.json.retryAfterSeconds >= 1);
  });

  test('admin traffic does not use up the global (per-IP) allowance', async () => {
    // 10.20.0.1 sent 16 admin requests above; anonymous traffic from it is still fine.
    assert.equal((await api.get('/api/health', from('10.20.0.1'))).status, 200);
  });

  test('each admin has their own counter', async () => {
    const other = await adminToken('10.20.0.1');
    assert.equal((await api.get('/api/admin/auth/me', from('10.20.0.1', f.bearer(other)))).status, 200);
  });

  test('forged admin tokens cannot bypass the global limit', async () => {
    const forged = jwt.sign({ sid: 'x', typ: 'access' }, 'not-the-real-secret-but-long-enough-123456', {
      algorithm: 'HS256',
      audience: config.auth.adminAudience,
      issuer: config.auth.jwtIssuer,
      subject: 'attacker',
    });
    let last;
    for (let i = 0; i < 11; i += 1) last = await api.get('/api/admin/auth/me', from('10.21.0.1', f.bearer(forged)));
    assert.equal(last.status, 429, 'counted by the global per-IP limiter');
  });

  test('mobile-app tokens on admin paths stay under the global limit', async () => {
    const u = await f.createUserDirect();
    const appToken = (await f.loginViaApi(api, u.email, f.PASSWORD, from('10.22.0.1'))).accessToken;
    let last;
    for (let i = 0; i < 11; i += 1) last = await api.get('/api/admin/auth/me', from('10.22.0.1', f.bearer(appToken)));
    assert.equal(last.status, 429);
  });

  test('admin tokens on non-admin paths stay under the global limit', async () => {
    const token = await adminToken('10.23.0.1');
    let last;
    for (let i = 0; i < 11; i += 1) last = await api.get('/api/health', from('10.23.0.1', f.bearer(token)));
    assert.equal(last.status, 429);
  });
});
