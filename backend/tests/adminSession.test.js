// Phase 5 Stage C - cookie-based admin sessions (decision P1):
// HttpOnly refresh cookie, CSRF checks, rotation, reuse detection, logout,
// and proof that mobile-app authentication is unchanged.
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

const TRUSTED_ORIGIN = () => config.corsOrigins[0];
const cookieHeader = (token) => ({ cookie: `${f.ADMIN_COOKIE}=${token}` });
const isCleared = (res) => {
  const c = f.getSetCookie(res);
  return Boolean(c) && c.value === '' && c.attributes.some((a) => /^Expires=Thu, 01 Jan 1970/i.test(a));
};
const sessionRow = async (refreshToken) => {
  const { hashToken } = require('../src/utils/tokens');
  const rows = await f.db.query('SELECT * FROM auth_sessions WHERE refresh_token_hash = ? OR previous_token_hash = ?', [
    hashToken(refreshToken),
    hashToken(refreshToken),
  ]);
  return rows[0];
};
const lastAudit = async (action) =>
  (await f.db.query('SELECT * FROM admin_audit_logs WHERE action = ? ORDER BY id DESC LIMIT 1', [action]))[0];

const newAdminLogin = async (permissions = ['roles.review']) => {
  const admin = await f.createAdmin({ permissions });
  const login = await f.adminLoginViaApi(api, admin.email);
  assert.equal(login.res.status, 200, login.res.text);
  return { admin, ...login };
};

describe('Admin login sets an HttpOnly refresh cookie', () => {
  test('cookie attributes: HttpOnly, SameSite=Strict, scoped path, ~12h lifetime, not Secure outside production', async () => {
    const { res } = await newAdminLogin();
    const cookie = f.getSetCookie(res);
    assert.ok(cookie, 'Set-Cookie present');
    const attrs = cookie.attributes.map((a) => a.toLowerCase());
    assert.ok(attrs.includes('httponly'));
    assert.ok(attrs.includes('samesite=strict'));
    assert.ok(attrs.includes('path=/api/admin/auth'));
    assert.ok(!attrs.includes('secure'), 'Secure is only forced in production');
    const maxAge = Number(attrs.find((a) => a.startsWith('max-age=')).split('=')[1]);
    assert.ok(maxAge > 11 * 3600 && maxAge <= config.auth.adminRefreshTtlHours * 3600, `max-age ${maxAge}`);
    assert.ok(!attrs.some((a) => a.startsWith('domain=')), 'host-only cookie');
  });

  test('the JSON body never contains the refresh token', async () => {
    const { res, refreshToken } = await newAdminLogin();
    const { tokens } = res.json.data;
    assert.equal(tokens.refreshToken, undefined);
    assert.ok(tokens.accessToken);
    assert.equal(tokens.accessTokenExpiresIn, config.auth.accessTokenTtlSeconds);
    assert.ok(Date.parse(tokens.refreshTokenExpiresAt) > Date.now());
    assert.ok(!res.text.includes(refreshToken));
    assert.ok(res.json.data.admin && res.json.data.user, 'admin profile still returned');
  });

  test('failed logins set no cookie', async () => {
    const res = await api.post('/api/admin/auth/login', { email: f.SUPER_ADMIN.email, password: 'WrongPassw0rd!' });
    assert.equal(res.status, 401);
    assert.equal(f.getSetCookie(res), null);
    const u = await f.registerViaApi(api);
    const notAdmin = await api.post('/api/admin/auth/login', { email: u.email, password: f.PASSWORD });
    assert.equal(notAdmin.status, 401);
    assert.equal(f.getSetCookie(notAdmin), null);
  });

  test('the cookie value is the only copy: the database stores its hash', async () => {
    const { refreshToken } = await newAdminLogin();
    const row = await sessionRow(refreshToken);
    assert.equal(row.session_type, 'ADMIN');
    assert.notEqual(row.refresh_token_hash, refreshToken);
    assert.match(row.refresh_token_hash, /^[0-9a-f]{64}$/);
  });
});

describe('Admin refresh uses the cookie only, with CSRF checks', () => {
  test('cookie + trusted origin + X-Requested-With -> new access token and a rotated cookie', async () => {
    const { refreshToken } = await newAdminLogin();
    const res = await f.adminRefreshViaApi(api, refreshToken);
    assert.equal(res.status, 200, res.text);
    assert.ok(res.json.data.tokens.accessToken);
    assert.equal(res.json.data.tokens.refreshToken, undefined);
    const rotated = f.getSetCookie(res);
    assert.ok(rotated && rotated.value && rotated.value !== refreshToken, 'cookie rotated');
    assert.ok(!res.text.includes(rotated.value));
    assert.equal((await api.get('/api/admin/auth/me', { headers: f.bearer(res.json.data.tokens.accessToken) })).status, 200);
  });

  test('missing X-Requested-With -> 403 CSRF_CHECK_FAILED and the session is untouched', async () => {
    const { refreshToken } = await newAdminLogin();
    const res = await f.adminRefreshViaApi(api, refreshToken, { origin: TRUSTED_ORIGIN() });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'CSRF_CHECK_FAILED');
    assert.equal(f.getSetCookie(res), null, 'cookie neither rotated nor cleared');
    assert.equal((await f.adminRefreshViaApi(api, refreshToken)).status, 200, 'token still valid afterwards');
  });

  test('untrusted or missing Origin -> 403 CSRF_CHECK_FAILED', async () => {
    const { refreshToken } = await newAdminLogin();
    for (const origin of ['http://evil.example.com', 'null', 'http://localhost:3001']) {
      const res = await f.adminRefreshViaApi(api, refreshToken, { origin, 'x-requested-with': 'XMLHttpRequest' });
      assert.equal(res.status, 403, origin);
      assert.equal(res.json.code, 'CSRF_CHECK_FAILED');
    }
    const noOrigin = await f.adminRefreshViaApi(api, refreshToken, { 'x-requested-with': 'XMLHttpRequest' });
    assert.equal(noOrigin.json.code, 'CSRF_CHECK_FAILED');
    const wrongValue = await f.adminRefreshViaApi(api, refreshToken, { origin: TRUSTED_ORIGIN(), 'x-requested-with': 'fetch' });
    assert.equal(wrongValue.json.code, 'CSRF_CHECK_FAILED');
  });

  test('no cookie -> 401 REFRESH_TOKEN_MISSING (a token in the JSON body is ignored)', async () => {
    const { refreshToken } = await newAdminLogin();
    const res = await api.post('/api/admin/auth/refresh', { refreshToken }, { headers: f.browserHeaders() });
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'REFRESH_TOKEN_MISSING');
  });

  test('malformed or unknown cookie -> 401 and the cookie is cleared', async () => {
    const malformed = await f.adminRefreshViaApi(api, "x'; DROP TABLE users;--");
    assert.equal(malformed.status, 401);
    assert.equal(malformed.json.code, 'INVALID_REFRESH_TOKEN');
    assert.ok(isCleared(malformed));
    const unknown = await f.adminRefreshViaApi(api, 'A'.repeat(64));
    assert.equal(unknown.json.code, 'INVALID_REFRESH_TOKEN');
    assert.ok(isCleared(unknown));
  });

  test('reusing an old cookie ends the whole session (theft detection)', async () => {
    const { refreshToken } = await newAdminLogin();
    const first = await f.adminRefreshViaApi(api, refreshToken);
    assert.equal(first.status, 200);
    const newToken = f.getSetCookie(first).value;

    const reuse = await f.adminRefreshViaApi(api, refreshToken);
    assert.equal(reuse.status, 401);
    assert.equal(reuse.json.code, 'REFRESH_TOKEN_REUSED');
    assert.ok(isCleared(reuse));
    assert.equal((await f.adminRefreshViaApi(api, newToken)).status, 401, 'the newest cookie is dead too');
    assert.equal((await api.get('/api/admin/auth/me', { headers: f.bearer(first.json.data.tokens.accessToken) })).status, 401);
  });

  test('expired session -> 401 SESSION_EXPIRED and the cookie is cleared', async () => {
    const { refreshToken } = await newAdminLogin();
    const row = await sessionRow(refreshToken);
    await f.db.query('UPDATE auth_sessions SET expires_at = CURRENT_TIMESTAMP(3) - INTERVAL 1 MINUTE WHERE id = ?', [row.id]);
    const res = await f.adminRefreshViaApi(api, refreshToken);
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'SESSION_EXPIRED');
    assert.ok(isCleared(res));
  });

  test('disabled admin -> 403 ADMIN_DISABLED, session revoked, cookie cleared', async () => {
    const { admin, refreshToken } = await newAdminLogin();
    await f.db.query("UPDATE admin_users SET status = 'DISABLED' WHERE id = ?", [admin.adminUserId]);
    const res = await f.adminRefreshViaApi(api, refreshToken);
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ADMIN_DISABLED');
    assert.ok(isCleared(res));
    assert.ok((await sessionRow(refreshToken)).revoked_at, 'session revoked');
  });

  test('suspended user account -> 403 ACCOUNT_SUSPENDED and cookie cleared', async () => {
    const { admin, refreshToken } = await newAdminLogin();
    await f.db.query("UPDATE users SET status = 'SUSPENDED' WHERE id = ?", [admin.id]);
    const res = await f.adminRefreshViaApi(api, refreshToken);
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ACCOUNT_SUSPENDED');
    assert.ok(isCleared(res));
  });

  test('an app (mobile) refresh token in the admin cookie is rejected', async () => {
    const u = await f.registerViaApi(api);
    const res = await f.adminRefreshViaApi(api, u.refreshToken);
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'INVALID_REFRESH_TOKEN');
  });

  test('CORS preflight allows the panel to send credentials and X-Requested-With', async () => {
    const res = await api.options('/api/admin/auth/refresh', {
      headers: { Origin: TRUSTED_ORIGIN(), 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-requested-with' },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers['access-control-allow-origin'], TRUSTED_ORIGIN());
    assert.equal(res.headers['access-control-allow-credentials'], 'true');
    assert.match(res.headers['access-control-allow-headers'], /x-requested-with/i);
  });
});

describe('Authentication vs authorization errors (decided by error code)', () => {
  const stillAlive = async (refreshToken, accessToken) => {
    assert.equal((await sessionRow(refreshToken)).revoked_at, null, 'session not revoked');
    assert.equal((await api.get('/api/admin/auth/me', { headers: f.bearer(accessToken) })).status, 200, 'access token still works');
    assert.equal((await f.adminRefreshViaApi(api, refreshToken)).status, 200, 'refresh cookie still works');
  };

  test('PERMISSION_DENIED never touches the cookie or the session', async () => {
    const { refreshToken, accessToken } = await newAdminLogin(['roles.review']);
    // The cookie is sent too, to prove that even a misrouted cookie is left alone.
    const res = await api.get('/api/admin/audit-logs', { headers: { ...f.bearer(accessToken), ...cookieHeader(refreshToken) } });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'PERMISSION_DENIED');
    assert.equal(f.getSetCookie(res), null, 'no Set-Cookie on an authorization error');
    await stillAlive(refreshToken, accessToken);
  });

  test('SUPER_ADMIN_REQUIRED never touches the cookie or the session', async () => {
    const { refreshToken, accessToken } = await newAdminLogin(['audit_logs.view']);
    const res = await api.get('/api/admin/rbac/permissions', { headers: f.bearer(accessToken) });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'SUPER_ADMIN_REQUIRED');
    assert.equal(f.getSetCookie(res), null);
    await stillAlive(refreshToken, accessToken);
  });

  test('an invalid access token is 401 INVALID_TOKEN but leaves the refresh session usable', async () => {
    const { refreshToken, accessToken } = await newAdminLogin();
    const res = await api.get('/api/admin/auth/me', { headers: f.bearer('not.a.valid.jwt') });
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'INVALID_TOKEN');
    assert.equal(f.getSetCookie(res), null);
    await stillAlive(refreshToken, accessToken);
  });

  test('CSRF_CHECK_FAILED from an untrusted origin neither rotates nor clears the cookie', async () => {
    const { refreshToken, accessToken } = await newAdminLogin();
    const res = await f.adminRefreshViaApi(api, refreshToken, { origin: 'http://evil.example.com', 'x-requested-with': 'XMLHttpRequest' });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'CSRF_CHECK_FAILED');
    assert.equal(f.getSetCookie(res), null);
    await stillAlive(refreshToken, accessToken);
  });

  test('a revoked session (signed out elsewhere) -> refresh 401 and the cookie is cleared', async () => {
    const { refreshToken, accessToken } = await newAdminLogin();
    assert.equal((await api.post('/api/admin/auth/logout', undefined, { headers: f.bearer(accessToken) })).status, 200);
    const res = await f.adminRefreshViaApi(api, refreshToken);
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'SESSION_EXPIRED');
    assert.ok(isCleared(res));
  });
});

describe('Rotation with several browser tabs', () => {
  test("another tab's access token keeps working after this tab rotates the cookie", async () => {
    const { refreshToken, accessToken: tabA } = await newAdminLogin();
    const r1 = await f.adminRefreshViaApi(api, refreshToken); // tab B refreshes
    assert.equal(r1.status, 200);
    // Rotation updates the same session row, so tab A's access token is still valid.
    assert.equal((await api.get('/api/admin/auth/me', { headers: f.bearer(tabA) })).status, 200);
    assert.equal((await api.get('/api/admin/auth/me', { headers: f.bearer(r1.json.data.tokens.accessToken) })).status, 200);
  });

  test('serialised refreshes (each using the latest cookie, as the browser does) never trip reuse detection', async () => {
    const { refreshToken } = await newAdminLogin();
    let cookie = refreshToken;
    const accessTokens = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await f.adminRefreshViaApi(api, cookie);
      assert.equal(res.status, 200, res.text);
      cookie = f.getSetCookie(res).value;
      accessTokens.push(res.json.data.tokens.accessToken);
    }
    for (const t of accessTokens) {
      assert.equal((await api.get('/api/admin/auth/me', { headers: f.bearer(t) })).status, 200);
    }
    assert.equal((await sessionRow(cookie)).revoked_at, null);
  });

  test('two UNserialised refreshes with the same cookie count as reuse (why the panel uses a cross-tab lock)', async () => {
    const { refreshToken } = await newAdminLogin();
    const results = await Promise.all([f.adminRefreshViaApi(api, refreshToken), f.adminRefreshViaApi(api, refreshToken)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
    assert.equal(results.find((r) => r.status === 401).json.code, 'REFRESH_TOKEN_REUSED');
  });
});

describe('Admin logout', () => {
  test('cookie-only logout (access token lost after a reload) ends the session and clears the cookie', async () => {
    const { refreshToken } = await newAdminLogin();
    const res = await api.post('/api/admin/auth/logout', undefined, { headers: f.browserHeaders(cookieHeader(refreshToken)) });
    assert.equal(res.status, 200, res.text);
    assert.ok(isCleared(res));
    assert.ok((await sessionRow(refreshToken)).revoked_at);
    assert.equal((await f.adminRefreshViaApi(api, refreshToken)).status, 401);
    assert.ok(await lastAudit('ADMIN_LOGOUT'));
  });

  test('logout with an expired/invalid access token still works when the cookie is present', async () => {
    const { refreshToken } = await newAdminLogin();
    const res = await api.post('/api/admin/auth/logout', undefined, {
      headers: f.browserHeaders({ ...cookieHeader(refreshToken), ...f.bearer('not.a.valid.jwt') }),
    });
    assert.equal(res.status, 200);
    assert.ok((await sessionRow(refreshToken)).revoked_at);
  });

  test('cookie logout without the CSRF headers -> 403 and the session stays alive', async () => {
    const { refreshToken } = await newAdminLogin();
    const res = await api.post('/api/admin/auth/logout', undefined, { headers: { ...cookieHeader(refreshToken), origin: 'http://evil.example.com' } });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'CSRF_CHECK_FAILED');
    assert.equal((await sessionRow(refreshToken)).revoked_at, null);
  });

  test('logout is idempotent: an already-ended session still gets a cleared cookie', async () => {
    const { refreshToken, accessToken } = await newAdminLogin();
    assert.equal((await api.post('/api/admin/auth/logout', undefined, { headers: f.bearer(accessToken) })).status, 200);
    const again = await api.post('/api/admin/auth/logout', undefined, { headers: f.browserHeaders(cookieHeader(refreshToken)) });
    assert.equal(again.status, 200);
    assert.ok(isCleared(again));
  });

  test('logout with neither a token nor a cookie -> 401', async () => {
    const res = await api.post('/api/admin/auth/logout', undefined, { headers: f.browserHeaders() });
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'AUTH_REQUIRED');
  });

  test('a mobile-app access token cannot log out an admin session', async () => {
    const u = await f.registerViaApi(api);
    const res = await api.post('/api/admin/auth/logout', undefined, { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 401);
  });
});

describe('Mobile app authentication is unchanged', () => {
  test('app login still returns the refresh token in the body and sets no cookie', async () => {
    const u = await f.createUserDirect();
    const res = await api.post('/api/auth/login', { email: u.email, password: f.PASSWORD });
    assert.equal(res.status, 200);
    assert.ok(res.json.data.tokens.refreshToken);
    assert.equal(res.headers['set-cookie'], undefined);
  });

  test('app refresh still takes the token from the body and needs no CSRF headers', async () => {
    const u = await f.registerViaApi(api);
    const res = await api.post('/api/auth/refresh', { refreshToken: u.refreshToken });
    assert.equal(res.status, 200, res.text);
    assert.ok(res.json.data.tokens.refreshToken);
  });

  test('the admin cookie means nothing to the app refresh endpoint', async () => {
    const { refreshToken } = await newAdminLogin();
    const res = await api.post('/api/auth/refresh', undefined, { headers: f.browserHeaders(cookieHeader(refreshToken)) });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'VALIDATION_ERROR');
  });
});

describe('Configuration safety', () => {
  test('production refuses an admin cookie without the Secure flag', () => {
    const saved = { prod: config.isProduction, secure: config.auth.adminCookie.secure };
    try {
      config.isProduction = true;
      config.auth.adminCookie.secure = false;
      assert.throws(() => config.assertRuntimeConfig(), (e) => /ADMIN_COOKIE_SECURE/.test(e.message));
    } finally {
      config.isProduction = saved.prod;
      config.auth.adminCookie.secure = saved.secure;
    }
  });
});
