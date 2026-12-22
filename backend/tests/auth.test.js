// Phase 4 - application-user authentication, JWT, sessions and account status.
require('./helpers/setup');

const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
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

const signRaw = (payload, opts = {}) =>
  jwt.sign(payload, opts.secret || config.auth.jwtSecret, {
    algorithm: 'HS256',
    issuer: opts.issuer || config.auth.jwtIssuer,
    audience: opts.audience || config.auth.appAudience,
    ...(opts.subject ? { subject: opts.subject } : {}),
    ...(opts.expiresIn !== undefined ? { expiresIn: opts.expiresIn } : {}),
  });

describe('Registration', () => {
  test('registers a customer, returns tokens, assigns CUSTOMER automatically', async () => {
    const u = await f.registerViaApi(api, { email: `  Mixed.Case.${f.uniq()}@Test.Example.com ` });
    assert.equal(u.res.status, 201, u.res.text);
    const { data } = u.res.json;
    assert.equal(data.user.email, u.email.trim().toLowerCase(), 'email is normalized to lowercase');
    assert.match(data.user.phone, /^\+91\d{10}$/);
    assert.equal(data.user.status, 'ACTIVE');
    assert.equal(data.user.emailVerified, false);
    assert.deepEqual(data.activeRoles, ['CUSTOMER']);
    assert.equal(data.tokens.tokenType, 'Bearer');
    assert.ok(data.tokens.accessToken && data.tokens.refreshToken);
    assert.equal(data.tokens.accessTokenExpiresIn, 900);
  });

  test('response never contains password, hash or internal ids', async () => {
    const u = await f.registerViaApi(api);
    const text = u.res.text;
    assert.ok(!text.includes(u.password), 'plain password not returned');
    assert.ok(!/\$2[aby]\$/.test(text), 'no bcrypt hash returned');
    assert.ok(!/password_?hash/i.test(text), 'no password_hash field');
    assert.equal(typeof u.res.json.data.user.id, 'string', 'public UUID used as id');
    assert.match(u.res.json.data.user.id, /^[0-9a-f-]{36}$/);
  });

  test('password is stored as a bcrypt hash with the configured cost', async () => {
    const u = await f.registerViaApi(api);
    const [row] = await f.db.query('SELECT password_hash FROM users WHERE public_id = ?', [u.userPublicId]);
    assert.match(row.password_hash, /^\$2b\$/);
    assert.notEqual(row.password_hash, u.password);
    assert.equal(bcrypt.getRounds(row.password_hash), config.auth.bcryptRounds);
    assert.ok(await bcrypt.compare(u.password, row.password_hash));
  });

  test('CUSTOMER role row and user_profiles row are created in the same transaction', async () => {
    const u = await f.registerViaApi(api);
    const [r] = await f.db.query(
      `SELECT (SELECT COUNT(*) FROM user_roles ur JOIN roles ro ON ro.id = ur.role_id JOIN users x ON x.id = ur.user_id WHERE x.public_id = ? AND ro.role_key = 'CUSTOMER') AS roles,
              (SELECT COUNT(*) FROM user_profiles p JOIN users x ON x.id = p.user_id WHERE x.public_id = ?) AS profiles,
              (SELECT COUNT(*) FROM user_roles ur JOIN users x ON x.id = ur.user_id WHERE x.public_id = ?) AS total_roles`,
      [u.userPublicId, u.userPublicId, u.userPublicId]
    );
    assert.equal(Number(r.roles), 1);
    assert.equal(Number(r.profiles), 1);
    assert.equal(Number(r.total_roles), 1, 'no other role is granted at registration');
  });

  test('duplicate email (any letter case) is rejected with a generic message', async () => {
    const u = await f.registerViaApi(api);
    const dup = await f.registerViaApi(api, { email: u.email.toUpperCase() });
    assert.equal(dup.res.status, 409);
    assert.equal(dup.res.json.code, 'ACCOUNT_EXISTS');
  });

  test('duplicate phone (different format) is rejected with the same generic message', async () => {
    const u = await f.registerViaApi(api);
    const localFormat = u.phone.replace('+91', '0');
    const dup = await f.registerViaApi(api, { phone: localFormat });
    assert.equal(dup.res.status, 409);
    assert.equal(dup.res.json.code, 'ACCOUNT_EXISTS');
    assert.equal(dup.res.json.message, (await f.registerViaApi(api, { email: u.email })).res.json.message, 'email and phone duplicates look identical');
  });

  test('invalid input is rejected with field-level details', async () => {
    const res = await api.post('/api/auth/register', { fullName: 'A', email: 'nope', phone: '123', password: 'short' });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'VALIDATION_ERROR');
    const fields = res.json.details.map((d) => d.field);
    for (const fld of ['fullName', 'email', 'phone', 'password']) assert.ok(fields.includes(fld), `${fld} reported`);
  });

  test('weak passwords are rejected (letters+digits, max 72 bytes)', async () => {
    for (const password of ['allletters', '12345678', `a1${'x'.repeat(71)}`]) {
      const res = await api.post('/api/auth/register', { fullName: 'Test', email: f.uniqueEmail(), phone: f.uniquePhone(), password });
      assert.equal(res.status, 400, password);
    }
  });

  test('cannot choose roles or status at registration (mass assignment)', async () => {
    const res = await api.post('/api/auth/register', {
      fullName: 'Sneaky',
      email: f.uniqueEmail(),
      phone: f.uniquePhone(),
      password: f.PASSWORD,
      roles: ['SUPER_ADMIN'],
      status: 'ACTIVE',
      isAdmin: true,
    });
    assert.equal(res.status, 400);
    assert.match(res.json.details[0].message, /Unexpected field/);
  });
});

describe('Login', () => {
  test('logs in with email + password and returns user, roles and tokens', async () => {
    const u = await f.registerViaApi(api);
    const { res } = await f.loginViaApi(api, u.email.toUpperCase());
    assert.equal(res.status, 200);
    assert.equal(res.json.data.user.id, u.userPublicId);
    assert.deepEqual(res.json.data.activeRoles, ['CUSTOMER']);
    assert.ok(res.json.data.tokens.accessToken);
  });

  test('wrong password and unknown email give the identical response', async () => {
    const u = await f.registerViaApi(api);
    const wrong = await f.loginViaApi(api, u.email, 'WrongPassw0rd');
    const unknown = await f.loginViaApi(api, f.uniqueEmail('nobody'), 'WrongPassw0rd');
    assert.equal(wrong.res.status, 401);
    assert.equal(unknown.res.status, 401);
    assert.equal(wrong.res.json.code, 'INVALID_CREDENTIALS');
    assert.deepEqual(wrong.res.json, unknown.res.json);
  });

  test('records last_login_at', async () => {
    const u = await f.registerViaApi(api);
    await f.db.query('UPDATE users SET last_login_at = NULL WHERE public_id = ?', [u.userPublicId]);
    await f.loginViaApi(api, u.email);
    const [row] = await f.db.query('SELECT last_login_at FROM users WHERE public_id = ?', [u.userPublicId]);
    assert.ok(row.last_login_at instanceof Date);
  });
});

describe('JWT access tokens', () => {
  let user;
  before(async () => {
    user = await f.registerViaApi(api);
  });

  test('token is HS256 with minimal claims (no personal data, no roles)', () => {
    const decoded = jwt.decode(user.accessToken, { complete: true });
    assert.equal(decoded.header.alg, 'HS256');
    const p = decoded.payload;
    assert.equal(p.sub, user.userPublicId);
    assert.equal(p.aud, 'pbs-app');
    assert.equal(p.iss, config.auth.jwtIssuer);
    assert.equal(p.typ, 'access');
    assert.match(p.sid, /^[0-9a-f-]{36}$/);
    assert.equal(p.exp - p.iat, 900);
    for (const k of ['email', 'phone', 'roles', 'role', 'password', 'status']) assert.equal(p[k], undefined, k);
  });

  test('valid token is accepted on a protected route', async () => {
    const res = await api.get('/api/auth/me', { headers: f.bearer(user.accessToken) });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.user.id, user.userPublicId);
  });

  test('missing token -> 401 AUTH_REQUIRED', async () => {
    const res = await api.get('/api/auth/me');
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'AUTH_REQUIRED');
  });

  test('malformed Authorization headers -> 401', async () => {
    for (const h of ['Bearer', 'Basic abc', 'Bearer not a token', 'Bearer abc.def.ghi', `Token ${user.accessToken}`]) {
      const res = await api.get('/api/auth/me', { headers: { authorization: h } });
      assert.equal(res.status, 401, h);
    }
  });

  test('tampered signature -> 401 INVALID_TOKEN', async () => {
    const [h, p, s] = user.accessToken.split('.');
    const tampered = `${h}.${p}.${s.slice(0, -2)}${s.endsWith('AA') ? 'BB' : 'AA'}`;
    const res = await api.get('/api/auth/me', { headers: f.bearer(tampered) });
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'INVALID_TOKEN');
  });

  test('tampered payload (changed subject) -> 401', async () => {
    const [h, , s] = user.accessToken.split('.');
    const payload = { ...jwt.decode(user.accessToken), sub: '00000000-0000-0000-0000-000000000000' };
    const forged = `${h}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${s}`;
    const res = await api.get('/api/auth/me', { headers: f.bearer(forged) });
    assert.equal(res.status, 401);
  });

  test('unsigned "alg: none" token -> 401', async () => {
    const payload = jwt.decode(user.accessToken);
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.`;
    const res = await api.get('/api/auth/me', { headers: f.bearer(none) });
    assert.equal(res.status, 401);
  });

  test('token signed with another secret -> 401', async () => {
    const p = jwt.decode(user.accessToken);
    const token = signRaw({ sid: p.sid, typ: 'access' }, { secret: 'x'.repeat(64), subject: p.sub, expiresIn: 600 });
    const res = await api.get('/api/auth/me', { headers: f.bearer(token) });
    assert.equal(res.status, 401);
  });

  test('wrong issuer -> 401', async () => {
    const p = jwt.decode(user.accessToken);
    const token = signRaw({ sid: p.sid, typ: 'access' }, { issuer: 'someone-else', subject: p.sub, expiresIn: 600 });
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(token) })).status, 401);
  });

  test('expired token -> 401 TOKEN_EXPIRED', async () => {
    const p = jwt.decode(user.accessToken);
    const token = signRaw({ sid: p.sid, typ: 'access', exp: Math.floor(Date.now() / 1000) - 60 }, { subject: p.sub });
    const res = await api.get('/api/auth/me', { headers: f.bearer(token) });
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'TOKEN_EXPIRED');
  });

  test('admin-audience token is rejected on app routes', async () => {
    const p = jwt.decode(user.accessToken);
    const token = signRaw({ sid: p.sid, typ: 'access' }, { audience: config.auth.adminAudience, subject: p.sub, expiresIn: 600 });
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(token) })).status, 401);
  });

  test('a valid signature with an unknown session id -> 401 SESSION_REVOKED', async () => {
    const token = signRaw({ sid: '11111111-1111-1111-1111-111111111111', typ: 'access' }, { subject: user.userPublicId, expiresIn: 600 });
    const res = await api.get('/api/auth/me', { headers: f.bearer(token) });
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'SESSION_REVOKED');
  });
});

describe('Refresh, logout and sessions', () => {
  test('refresh rotates both tokens; the session id stays the same', async () => {
    const u = await f.registerViaApi(api);
    const res = await api.post('/api/auth/refresh', { refreshToken: u.refreshToken });
    assert.equal(res.status, 200, res.text);
    const t = res.json.data.tokens;
    assert.notEqual(t.refreshToken, u.refreshToken);
    assert.equal(jwt.decode(t.accessToken).sid, jwt.decode(u.accessToken).sid);
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(t.accessToken) })).status, 200);
  });

  test('reusing an old refresh token revokes the whole session (theft detection)', async () => {
    const u = await f.registerViaApi(api);
    const first = await api.post('/api/auth/refresh', { refreshToken: u.refreshToken });
    const newTokens = first.json.data.tokens;
    const reuse = await api.post('/api/auth/refresh', { refreshToken: u.refreshToken });
    assert.equal(reuse.status, 401);
    assert.equal(reuse.json.code, 'REFRESH_TOKEN_REUSED');
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(newTokens.accessToken) })).status, 401, 'access token of the session is dead');
    assert.equal((await api.post('/api/auth/refresh', { refreshToken: newTokens.refreshToken })).status, 401, 'new refresh token is dead too');
  });

  test('random / malformed refresh tokens are rejected', async () => {
    assert.equal((await api.post('/api/auth/refresh', { refreshToken: 'A'.repeat(64) })).json.code, 'INVALID_REFRESH_TOKEN');
    assert.equal((await api.post('/api/auth/refresh', { refreshToken: "' OR '1'='1" })).status, 400);
    assert.equal((await api.post('/api/auth/refresh', {})).status, 400);
  });

  test('only the refresh-token hash is stored in auth_sessions', async () => {
    const u = await f.registerViaApi(api);
    const rows = await f.db.query(
      'SELECT s.refresh_token_hash FROM auth_sessions s JOIN users x ON x.id = s.user_id WHERE x.public_id = ?',
      [u.userPublicId]
    );
    assert.equal(rows.length, 1);
    assert.match(rows[0].refresh_token_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(rows[0].refresh_token_hash, u.refreshToken);
  });

  test('logout ends this session immediately (access + refresh)', async () => {
    const u = await f.registerViaApi(api);
    assert.equal((await api.post('/api/auth/logout', undefined, { headers: f.bearer(u.accessToken) })).status, 200);
    const me = await api.get('/api/auth/me', { headers: f.bearer(u.accessToken) });
    assert.equal(me.status, 401);
    assert.equal(me.json.code, 'SESSION_REVOKED');
    assert.equal((await api.post('/api/auth/refresh', { refreshToken: u.refreshToken })).status, 401);
  });

  test('logout only affects the caller\'s own session', async () => {
    const u = await f.registerViaApi(api);
    const second = await f.loginViaApi(api, u.email);
    await api.post('/api/auth/logout', undefined, { headers: f.bearer(u.accessToken) });
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(second.accessToken) })).status, 200);
  });

  test('logout-all ends every app session of the user', async () => {
    const u = await f.registerViaApi(api);
    const second = await f.loginViaApi(api, u.email);
    const res = await api.post('/api/auth/logout-all', undefined, { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.sessionsRevoked, 2);
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(second.accessToken) })).status, 401);
  });
});

describe('Account status', () => {
  const setStatus = (publicId, status) => f.db.query('UPDATE users SET status = ? WHERE public_id = ?', [status, publicId]);

  test('SUSPENDED: existing tokens stop working, login and refresh are refused', async () => {
    const u = await f.registerViaApi(api);
    await setStatus(u.userPublicId, 'SUSPENDED');
    const me = await api.get('/api/auth/me', { headers: f.bearer(u.accessToken) });
    assert.equal(me.status, 403);
    assert.equal(me.json.code, 'ACCOUNT_SUSPENDED');
    const login = await f.loginViaApi(api, u.email);
    assert.equal(login.res.status, 403);
    assert.equal(login.res.json.code, 'ACCOUNT_SUSPENDED');
    assert.equal((await api.post('/api/auth/refresh', { refreshToken: u.refreshToken })).status, 403);
  });

  test('SUSPENDED + wrong password does not reveal the suspension', async () => {
    const u = await f.registerViaApi(api);
    await setStatus(u.userPublicId, 'SUSPENDED');
    const login = await f.loginViaApi(api, u.email, 'WrongPassw0rd');
    assert.equal(login.res.status, 401);
    assert.equal(login.res.json.code, 'INVALID_CREDENTIALS');
  });

  test('DELETED accounts look like unknown accounts', async () => {
    const u = await f.registerViaApi(api);
    await setStatus(u.userPublicId, 'DELETED');
    const login = await f.loginViaApi(api, u.email);
    assert.equal(login.res.status, 401);
    assert.equal(login.res.json.code, 'INVALID_CREDENTIALS');
  });

  test('PENDING accounts cannot log in yet', async () => {
    const u = await f.createUserDirect({ status: 'PENDING' });
    const login = await f.loginViaApi(api, u.email);
    assert.equal(login.res.status, 403);
    assert.equal(login.res.json.code, 'ACCOUNT_PENDING');
  });

  test('reactivated account can log in again', async () => {
    const u = await f.registerViaApi(api);
    await setStatus(u.userPublicId, 'SUSPENDED');
    await setStatus(u.userPublicId, 'ACTIVE');
    assert.equal((await f.loginViaApi(api, u.email)).res.status, 200);
  });
});

describe('Profile API', () => {
  test('GET /api/users/me returns own profile and roles', async () => {
    const u = await f.registerViaApi(api);
    const res = await api.get('/api/users/me', { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.user.id, u.userPublicId);
    assert.equal(res.json.data.profile.preferredLanguage, 'en');
    assert.deepEqual(res.json.data.activeRoles, ['CUSTOMER']);
  });

  test('PATCH /api/users/me updates allowed fields only', async () => {
    const u = await f.registerViaApi(api);
    const res = await api.patch('/api/users/me', { fullName: 'New Name', gender: 'FEMALE', dateOfBirth: '1995-06-15', bio: 'Hello', preferredLanguage: 'bn' }, { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.data.user.fullName, 'New Name');
    assert.equal(res.json.data.profile.gender, 'FEMALE');
    assert.equal(res.json.data.profile.preferredLanguage, 'bn');
  });

  test('PATCH /api/users/me rejects protected fields (mass assignment)', async () => {
    const u = await f.registerViaApi(api);
    for (const body of [{ email: 'x@y.com' }, { status: 'ACTIVE' }, { password_hash: 'x' }, { id: 1 }, { roles: ['DOCTOR'] }, { phone: '+919999999999' }]) {
      const res = await api.patch('/api/users/me', body, { headers: f.bearer(u.accessToken) });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    const [row] = await f.db.query('SELECT email, status FROM users WHERE public_id = ?', [u.userPublicId]);
    assert.equal(row.email, u.email.toLowerCase());
  });

  test('change password: wrong current password is refused', async () => {
    const u = await f.registerViaApi(api);
    const res = await api.post('/api/users/me/password', { currentPassword: 'WrongPassw0rd', newPassword: 'BrandNew123' }, { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'INVALID_CURRENT_PASSWORD');
  });

  test('change password: other sessions are signed out, this one stays, new password works', async () => {
    const u = await f.registerViaApi(api);
    const other = await f.loginViaApi(api, u.email);
    const res = await api.post('/api/users/me/password', { currentPassword: f.PASSWORD, newPassword: 'BrandNew123' }, { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.data.otherSessionsRevoked, 1);
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(u.accessToken) })).status, 200);
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(other.accessToken) })).status, 401);
    assert.equal((await f.loginViaApi(api, u.email, f.PASSWORD)).res.status, 401);
    assert.equal((await f.loginViaApi(api, u.email, 'BrandNew123')).res.status, 200);
  });
});
