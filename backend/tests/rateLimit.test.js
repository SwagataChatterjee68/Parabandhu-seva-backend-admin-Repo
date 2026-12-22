// Phase 4 - global and authentication rate limiting.
// This file sets LOW limits (and trusts one proxy hop so tests can simulate
// different client IPs with X-Forwarded-For) BEFORE the app is loaded.
process.env.TRUST_PROXY = '1';
process.env.RATE_LIMIT_GLOBAL_MAX = '40';
process.env.RATE_LIMIT_LOGIN_WINDOW_MS = '4000';
process.env.RATE_LIMIT_LOGIN_MAX = '5';
process.env.RATE_LIMIT_LOGIN_ACCOUNT_MAX = '8';
process.env.RATE_LIMIT_LOGIN_IP_MAX = '12';
process.env.RATE_LIMIT_ADMIN_LOGIN_MAX = '5';
process.env.RATE_LIMIT_ADMIN_LOGIN_ACCOUNT_MAX = '8';
process.env.RATE_LIMIT_ADMIN_LOGIN_IP_MAX = '12';
process.env.RATE_LIMIT_REGISTER_MAX = '3';
require('./helpers/setup');

const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const config = require('../src/config/env');
const { startApi } = require('./helpers/api');
const f = require('./helpers/factory');

let api;
before(async () => {
  api = await startApi();
  await f.ensureSuperAdmin();
});
after(async () => {
  await api.close();
  await f.db.closePool();
});

const from = (ip, extra = {}) => ({ headers: { 'X-Forwarded-For': ip, ...extra } });
const login = (email, password, ip) => api.post('/api/auth/login', { email, password }, from(ip));
const adminLogin = (email, password, ip) => api.post('/api/admin/auth/login', { email, password }, from(ip));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('Login rate limiting (app)', () => {
  let target;
  let rotatingTarget;

  test('5 failed attempts per IP + account, then 429 with retry information', async () => {
    target = await f.createUserDirect();
    for (let i = 1; i <= 5; i += 1) {
      assert.equal((await login(target.email, 'WrongPassw0rd', '10.0.0.1')).status, 401, `attempt ${i}`);
    }
    const blocked = await login(target.email, 'WrongPassw0rd', '10.0.0.1');
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.success, false);
    assert.equal(blocked.json.code, 'LOGIN_RATE_LIMITED');
    assert.ok(blocked.json.retryAfterSeconds >= 1);
    assert.ok(blocked.headers['ratelimit-policy'], 'RateLimit-Policy header present');
    assert.ok(blocked.headers.ratelimit, 'RateLimit header present');
  });

  test('while blocked, even the correct password is refused from that IP (brute-force protection)', async () => {
    assert.equal((await login(target.email, f.PASSWORD, '10.0.0.1')).status, 429);
  });

  test('the same IP can still log in to a different account', async () => {
    const other = await f.createUserDirect();
    assert.equal((await login(other.email, f.PASSWORD, '10.0.0.1')).status, 200);
  });

  test('successful logins are not counted', async () => {
    const u = await f.createUserDirect();
    for (let i = 1; i <= 7; i += 1) {
      assert.equal((await login(u.email, f.PASSWORD, '10.0.0.2')).status, 200, `login ${i}`);
    }
  });

  test('changing IP address does not bypass the per-account limit', async () => {
    rotatingTarget = await f.createUserDirect();
    for (let i = 1; i <= 8; i += 1) {
      assert.equal((await login(rotatingTarget.email, 'WrongPassw0rd', `10.1.0.${i}`)).status, 401, `ip ${i}`);
    }
    const res = await login(rotatingTarget.email, 'WrongPassw0rd', '10.1.0.99');
    assert.equal(res.status, 429);
    assert.match(res.json.message, /for this account/);
  });

  test('one IP trying many different accounts is limited per IP', async () => {
    for (let i = 1; i <= 12; i += 1) {
      assert.equal((await login(f.uniqueEmail('spray'), 'WrongPassw0rd', '10.2.0.1')).status, 401, `account ${i}`);
    }
    assert.equal((await login(f.uniqueEmail('spray'), 'WrongPassw0rd', '10.2.0.1')).status, 429);
  });

  test('blocks are temporary: after the window the real user can log in (no permanent lockout)', async () => {
    await sleep(config.rateLimit.loginWindowMs + 500);
    assert.equal((await login(target.email, f.PASSWORD, '10.0.0.1')).status, 200);
    assert.equal((await login(rotatingTarget.email, f.PASSWORD, '10.1.0.50')).status, 200);
  });
});

describe('Admin login rate limiting', () => {
  test('app-login failures do not block admin login (separate counters)', async () => {
    for (let i = 0; i < 6; i += 1) await login(f.SUPER_ADMIN.email, 'WrongPassw0rd', '10.3.0.1');
    assert.equal((await login(f.SUPER_ADMIN.email, 'WrongPassw0rd', '10.3.0.1')).status, 429);
    assert.equal((await adminLogin(f.SUPER_ADMIN.email, f.SUPER_ADMIN.password, '10.3.0.1')).status, 200);
  });

  test('5 failed admin logins, then 429', async () => {
    for (let i = 1; i <= 5; i += 1) {
      assert.equal((await adminLogin(f.SUPER_ADMIN.email, 'WrongPassw0rd', '10.3.0.2')).status, 401, `attempt ${i}`);
    }
    const res = await adminLogin(f.SUPER_ADMIN.email, 'WrongPassw0rd', '10.3.0.2');
    assert.equal(res.status, 429);
    assert.equal(res.json.code, 'LOGIN_RATE_LIMITED');
  });
});

describe('Registration rate limiting', () => {
  test('3 registrations per hour per IP (test setting), then 429', async () => {
    for (let i = 1; i <= 3; i += 1) {
      assert.equal((await f.registerViaApi(api, {}, from('10.4.0.1'))).res.status, 201, `registration ${i}`);
    }
    const blocked = await f.registerViaApi(api, {}, from('10.4.0.1'));
    assert.equal(blocked.res.status, 429);
    assert.equal(blocked.res.json.code, 'RATE_LIMITED');
  });

  test('another IP can still register', async () => {
    assert.equal((await f.registerViaApi(api, {}, from('10.4.0.2'))).res.status, 201);
  });
});

describe('Global rate limiting', () => {
  test('signed-in users are limited per user, so users sharing one IP do not block each other', async () => {
    const x = await f.createUserDirect();
    const y = await f.createUserDirect();
    const xt = (await f.loginViaApi(api, x.email, f.PASSWORD, from('10.5.0.1'))).accessToken;
    const yt = (await f.loginViaApi(api, y.email, f.PASSWORD, from('10.5.0.1'))).accessToken;
    for (let i = 1; i <= 40; i += 1) {
      const res = await api.get('/api/auth/me', from('10.5.0.1', f.bearer(xt)));
      assert.equal(res.status, 200, `request ${i}`);
    }
    const blocked = await api.get('/api/auth/me', from('10.5.0.1', f.bearer(xt)));
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.code, 'RATE_LIMITED');
    assert.equal((await api.get('/api/auth/me', from('10.5.0.1', f.bearer(yt)))).status, 200, 'user Y on the same IP is fine');
    assert.equal((await api.get('/api/health', from('10.5.0.1'))).status, 200, 'anonymous traffic on the same IP is fine');
  });

  test('anonymous requests are limited per IP', async () => {
    let last;
    for (let i = 0; i < 41; i += 1) last = await api.get('/api/health', from('10.6.0.1'));
    assert.equal(last.status, 429);
    assert.equal((await api.get('/api/health', from('10.6.0.2'))).status, 200);
  });

  test('normal responses carry standard RateLimit headers', async () => {
    const res = await api.get('/api/health', from('10.7.0.1'));
    assert.ok(res.headers['ratelimit-policy']);
    assert.ok(res.headers.ratelimit);
  });

  test('OTP and password-reset limits are configured for future endpoints', () => {
    assert.equal(config.rateLimit.otpMax, 3);
    assert.equal(config.rateLimit.otpWindowMs, 10 * 60 * 1000);
    assert.equal(config.rateLimit.passwordResetMax, 3);
    assert.equal(config.rateLimit.passwordResetWindowMs, 15 * 60 * 1000);
  });
});
