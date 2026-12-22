// Phase 5 Stage E - user management and role requests:
//   GET  /api/admin/users
//   GET  /api/admin/users/:publicId
//   POST /api/admin/users/:publicId/status
//   GET  /api/admin/role-requests   (q search, status=ALL)
// Every row inserted here lives only in the isolated *_test database.
// Tests isolate their own rows with a unique search marker because other test
// files share the same database.
require('./helpers/setup');

const assert = require('node:assert/strict');
const crypto = require('crypto');
const { test, describe, before, after } = require('node:test');
const config = require('../src/config/env');
const { startApi } = require('./helpers/api');
const f = require('./helpers/factory');
const { hashPassword } = require('../src/utils/password');
const { likePattern, allowedStatusActions } = require('../src/services/admin/adminUsers.service');

let api;
let superToken;
let superUserId;
before(async () => {
  api = await startApi();
  await f.ensureSuperAdmin();
  const login = await f.adminLoginViaApi(api, f.SUPER_ADMIN.email, f.SUPER_ADMIN.password);
  assert.equal(login.res.status, 200, login.res.text);
  superToken = login.accessToken;
  [{ id: superUserId }] = await f.db.query('SELECT id FROM users WHERE email = ?', [f.SUPER_ADMIN.email]);
});
after(async () => {
  await api.close();
  await f.db.closePool();
});

/* ---------------- helpers (test database only) ---------------- */

const get = (path, token = superToken) => api.get(path, { headers: f.bearer(token) });
const post = (path, body, token = superToken) => api.post(path, body, { headers: f.bearer(token) });
// A suspension needs a reason; tests that are not about the reason get a default one.
const setStatus = (publicId, body, token) =>
  post(
    `/api/admin/users/${publicId}/status`,
    body.status === 'SUSPENDED' && !('reason' in body) ? { ...body, reason: 'Test-only reason' } : body,
    token
  );

const exec = (sql, params = []) => f.db.query(sql, params);

const adminToken = async (permissions) => {
  const admin = await f.createAdmin({ permissions });
  const login = await f.adminLoginViaApi(api, admin.email);
  assert.equal(login.res.status, 200, login.res.text);
  return { ...admin, token: login.accessToken };
};

// A test user with a chosen name / status. All emails end in @test.example.com.
const createUser = async ({ name = 'Stage E User', status = 'ACTIVE', email = f.uniqueEmail('stagee'), phone = f.uniquePhone() } = {}) => {
  const publicId = crypto.randomUUID();
  const hash = await hashPassword(f.PASSWORD);
  return f.db.withTransaction(async (conn) => {
    const [ins] = await conn.execute(
      'INSERT INTO users (public_id, full_name, phone, email, password_hash, status) VALUES (?, ?, ?, ?, ?, ?)',
      [publicId, name, phone, email, hash, status]
    );
    await conn.execute("INSERT INTO user_profiles (user_id, gender, bio) VALUES (?, 'OTHER', 'Test-only bio')", [ins.insertId]);
    await conn.execute("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE role_key = 'CUSTOMER'", [ins.insertId]);
    return { id: ins.insertId, publicId, email, phone, name };
  });
};

const grantRole = (userId, roleKey) => exec('INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE role_key = ?', [userId, roleKey]);
const addRider = (userId, status) =>
  exec("INSERT INTO rider_profiles (user_id, vehicle_type, verification_status) VALUES (?, 'BICYCLE', ?)", [userId, status]);
const addSeller = (userId, status) =>
  exec("INSERT INTO seller_profiles (user_id, business_name, verification_status) VALUES (?, 'Test Shop', ?)", [userId, status]);

const auditRows = (action, userId) =>
  exec('SELECT admin_user_id, target_type, target_id, metadata FROM admin_audit_logs WHERE action = ? AND target_id = ? ORDER BY id', [
    action,
    userId,
  ]);

const marker = () => `Zq${f.uniq()}`;
const listUsers = async (query, token) => {
  const res = await get(`/api/admin/users?${new URLSearchParams(query)}`, token);
  assert.equal(res.status, 200, res.text);
  return res.json.data;
};

const SENSITIVE = /password|\$2[aby]\$|refresh_token|token_hash|revoke_reason|ip_address|user_agent/i;

/* ---------------- validation ---------------- */

describe('Users API - input validation', () => {
  const cases = [
    ['status=BANNED', 'unknown status'],
    ['registeredFrom=2026-13-01', 'impossible month'],
    ['registeredFrom=2026-02-30', 'impossible day'],
    ['registeredFrom=01-02-2026', 'wrong date format'],
    ['registeredFrom=2026-03-02&registeredTo=2026-03-01', 'from after to'],
    ['pageSize=101', 'page size over the maximum'],
    ['page=0', 'page below 1'],
    [`q=${'x'.repeat(101)}`, 'search text too long'],
    ['roleKey=not%20a%20role', 'malformed role key'],
    ['sort=name', 'unknown parameter'],
  ];
  for (const [qs, label] of cases) {
    test(`list rejects ${label}`, async () => {
      const res = await get(`/api/admin/users?${qs}`);
      assert.equal(res.status, 400, res.text);
      assert.equal(res.json.code, 'VALIDATION_ERROR');
    });
  }

  test('details reject a malformed id and return 404 for an unknown one', async () => {
    const bad = await get('/api/admin/users/not-a-uuid');
    assert.equal(bad.status, 400);
    assert.equal(bad.json.code, 'VALIDATION_ERROR');
    const missing = await get(`/api/admin/users/${crypto.randomUUID()}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.json.code, 'USER_NOT_FOUND');
  });

  test('status change rejects bad bodies', async () => {
    const u = await createUser();
    for (const body of [{}, { status: 'DELETED' }, { status: 'PENDING' }, { status: 'SUSPENDED', extra: 1 }, { status: 'SUSPENDED', reason: 'x'.repeat(501) }]) {
      const res = await setStatus(u.publicId, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.json.code, 'VALIDATION_ERROR');
    }
    assert.equal((await setStatus(crypto.randomUUID(), { status: 'SUSPENDED' })).json.code, 'USER_NOT_FOUND');
    const [row] = await exec('SELECT status FROM users WHERE id = ?', [u.id]);
    assert.equal(row.status, 'ACTIVE');
  });

  test('suspension requires a reason (at least 3 characters); reactivation does not', async () => {
    const u = await createUser();
    for (const body of [{ status: 'SUSPENDED' }, { status: 'SUSPENDED', reason: '   ' }, { status: 'SUSPENDED', reason: 'ab' }]) {
      const res = await post(`/api/admin/users/${u.publicId}/status`, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.ok(res.json.details.some((d) => d.field === 'reason'), res.text);
    }
    const [row] = await exec('SELECT status FROM users WHERE id = ?', [u.id]);
    assert.equal(row.status, 'ACTIVE');
    assert.equal((await post(`/api/admin/users/${u.publicId}/status`, { status: 'SUSPENDED', reason: 'Spam' })).status, 200);
    assert.equal((await post(`/api/admin/users/${u.publicId}/status`, { status: 'ACTIVE' })).status, 200);
  });

  test('list rejects an unknown sort order', async () => {
    const res = await get('/api/admin/users?sort=name;DROP');
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'VALIDATION_ERROR');
  });
});

/* ---------------- permissions ---------------- */

describe('Users API - permissions (enforced by the backend)', () => {
  let target;
  before(async () => {
    target = await createUser();
  });

  test('no token -> 401; app-user token -> 401', async () => {
    assert.equal((await api.get('/api/admin/users')).status, 401);
    const appLogin = await f.loginViaApi(api, target.email);
    assert.equal(appLogin.res.status, 200, appLogin.res.text);
    const res = await get('/api/admin/users', appLogin.accessToken);
    assert.equal(res.status, 401);
  });

  test('an admin without users.view cannot list or open users', async () => {
    const { token } = await adminToken(['roles.review']);
    for (const path of ['/api/admin/users', `/api/admin/users/${target.publicId}`]) {
      const res = await get(path, token);
      assert.equal(res.status, 403, path);
      assert.equal(res.json.code, 'PERMISSION_DENIED');
    }
    assert.equal((await setStatus(target.publicId, { status: 'SUSPENDED' }, token)).json.code, 'PERMISSION_DENIED');
  });

  test('users.view can read but cannot change status', async () => {
    const { token } = await adminToken(['users.view']);
    assert.equal((await get('/api/admin/users', token)).status, 200);
    assert.equal((await get(`/api/admin/users/${target.publicId}`, token)).status, 200);
    const res = await setStatus(target.publicId, { status: 'SUSPENDED' }, token);
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'PERMISSION_DENIED');
    const [row] = await exec('SELECT status FROM users WHERE id = ?', [target.id]);
    assert.equal(row.status, 'ACTIVE');
  });

  test('users.manage alone can change status (and nothing else)', async () => {
    const { token } = await adminToken(['users.manage']);
    assert.equal((await get('/api/admin/users', token)).status, 403);
    const u = await createUser();
    const res = await setStatus(u.publicId, { status: 'SUSPENDED' }, token);
    assert.equal(res.status, 200, res.text);
  });

  test('role-request endpoints still require roles.review', async () => {
    const { token } = await adminToken(['users.view', 'users.manage']);
    const res = await get('/api/admin/role-requests?status=ALL', token);
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'PERMISSION_DENIED');
  });
});

/* ---------------- list: search, filters, pagination ---------------- */

describe('Users API - list, search, filters and pagination', () => {
  test('searches by name, email, phone and exact public id', async () => {
    const m = marker();
    const phone = `+9198${String(crypto.randomInt(0, 1e8)).padStart(8, '0')}`;
    const a = await createUser({ name: `Alpha ${m}`, phone });
    const b = await createUser({ name: 'Someone Else', email: `${m.toLowerCase()}.b@test.example.com` });

    const byName = await listUsers({ q: `alpha ${m}` });
    assert.deepEqual(byName.items.map((i) => i.id), [a.publicId]);

    const byEmail = await listUsers({ q: `${m.toLowerCase()}.b@` });
    assert.deepEqual(byEmail.items.map((i) => i.id), [b.publicId]);

    const byPhone = await listUsers({ q: phone.slice(3) }); // without the +91 prefix
    assert.ok(byPhone.items.some((i) => i.id === a.publicId));

    const byId = await listUsers({ q: b.publicId.toUpperCase() });
    assert.deepEqual(byId.items.map((i) => i.id), [b.publicId]);

    const both = await listUsers({ q: m });
    assert.equal(both.pagination.total, 2);
  });

  test('LIKE wildcards in the search text are matched literally', async () => {
    const m = marker();
    await createUser({ name: `Percent ${m} 100% sure` });
    await createUser({ name: `Under ${m} a_b` });
    assert.equal((await listUsers({ q: `${m} 100%` })).pagination.total, 1);
    assert.equal((await listUsers({ q: `${m} a_b` })).pagination.total, 1);
    assert.equal((await listUsers({ q: `${m} %` })).pagination.total, 0);
    assert.equal(likePattern('a%b_c\\'), '%a\\%b\\_c\\\\%');
  });

  test('filters by account status', async () => {
    const m = marker();
    const active = await createUser({ name: `Status ${m}` });
    const suspended = await createUser({ name: `Status ${m}`, status: 'SUSPENDED' });
    const pending = await createUser({ name: `Status ${m}`, status: 'PENDING' });
    assert.deepEqual((await listUsers({ q: m, status: 'SUSPENDED' })).items.map((i) => i.id), [suspended.publicId]);
    assert.deepEqual((await listUsers({ q: m, status: 'PENDING' })).items.map((i) => i.id), [pending.publicId]);
    assert.deepEqual((await listUsers({ q: m, status: 'ACTIVE' })).items.map((i) => i.id), [active.publicId]);
    assert.equal((await listUsers({ q: m })).pagination.total, 3);
  });

  test('role filter matches ACTIVE role holders only (approval roles need an APPROVED profile)', async () => {
    const m = marker();
    const approved = await createUser({ name: `Role ${m}` });
    await addRider(approved.id, 'APPROVED');
    await grantRole(approved.id, 'RIDER');
    const pendingRider = await createUser({ name: `Role ${m}` });
    await addRider(pendingRider.id, 'PENDING');
    const suspendedRider = await createUser({ name: `Role ${m}` });
    await addRider(suspendedRider.id, 'SUSPENDED');
    await grantRole(suspendedRider.id, 'RIDER');
    const seeker = await createUser({ name: `Role ${m}` });
    await grantRole(seeker.id, 'JOB_SEEKER');

    assert.deepEqual((await listUsers({ q: m, roleKey: 'RIDER' })).items.map((i) => i.id), [approved.publicId]);
    assert.deepEqual((await listUsers({ q: m, roleKey: 'job_seeker' })).items.map((i) => i.id), [seeker.publicId]);
    assert.equal((await listUsers({ q: m, roleKey: 'CUSTOMER' })).pagination.total, 4);
    assert.equal((await listUsers({ q: m, roleKey: 'NO_SUCH_ROLE' })).pagination.total, 0);

    const all = await listUsers({ q: m });
    const byId = new Map(all.items.map((i) => [i.id, i]));
    assert.deepEqual(byId.get(approved.publicId).activeRoles, ['CUSTOMER', 'RIDER']);
    assert.deepEqual(byId.get(pendingRider.publicId).activeRoles, ['CUSTOMER']);
    assert.deepEqual(byId.get(suspendedRider.publicId).activeRoles, ['CUSTOMER']);
  });

  test('registration date filter uses calendar days in the reporting time zone', async () => {
    const m = marker();
    const offset = config.reporting.utcOffset;
    const early = await createUser({ name: `Date ${m}` });
    const late = await createUser({ name: `Date ${m}` });
    // 2020-01-01 at 00:30 local time, and 23:30 local time on the same day.
    await exec("UPDATE users SET created_at = CONVERT_TZ('2020-01-01 00:30:00', ?, '+00:00') WHERE id = ?", [offset, early.id]);
    await exec("UPDATE users SET created_at = CONVERT_TZ('2020-01-01 23:30:00', ?, '+00:00') WHERE id = ?", [offset, late.id]);

    assert.equal((await listUsers({ q: m, registeredFrom: '2020-01-01', registeredTo: '2020-01-01' })).pagination.total, 2);
    assert.equal((await listUsers({ q: m, registeredFrom: '2020-01-02' })).pagination.total, 0);
    assert.equal((await listUsers({ q: m, registeredTo: '2019-12-31' })).pagination.total, 0);
    assert.equal((await listUsers({ q: m, registeredTo: '2020-01-01' })).pagination.total, 2);
  });

  test('pagination is stable, newest first, with an accurate total', async () => {
    const m = marker();
    const made = [];
    for (let i = 0; i < 5; i += 1) {
      const u = await createUser({ name: `Page ${m} ${i}` });
      await exec('UPDATE users SET created_at = ? WHERE id = ?', [`2021-06-0${i + 1} 10:00:00`, u.id]);
      made.push(u.publicId);
    }
    const newestFirst = [...made].reverse();
    const p1 = await listUsers({ q: m, pageSize: 2, page: 1 });
    const p2 = await listUsers({ q: m, pageSize: 2, page: 2 });
    const p3 = await listUsers({ q: m, pageSize: 2, page: 3 });
    const p4 = await listUsers({ q: m, pageSize: 2, page: 4 });
    assert.deepEqual(p1.pagination, { page: 1, pageSize: 2, total: 5 });
    assert.deepEqual([...p1.items, ...p2.items, ...p3.items].map((i) => i.id), newestFirst);
    assert.equal(p4.items.length, 0);
    const oldest = await listUsers({ q: m, pageSize: 5, sort: 'oldest' });
    assert.deepEqual(oldest.items.map((i) => i.id), made);
  });

  test('search text is data, never SQL (injection attempts match nothing and break nothing)', async () => {
    const m = marker();
    await createUser({ name: `Inject ${m}` });
    for (const q of ["' OR '1'='1", "x' OR 1=1 -- ", '"; DROP TABLE users; --', "\\' OR 1=1 #", `${m}' UNION SELECT password_hash FROM users -- `]) {
      const data = await listUsers({ q });
      assert.equal(data.pagination.total, 0, q);
      const rr = await get(`/api/admin/role-requests?status=ALL&${new URLSearchParams({ q })}`);
      assert.equal(rr.status, 200, q);
      assert.equal(rr.json.data.pagination.total, 0, q);
    }
    // The table is still there and the real row is still found.
    assert.equal((await listUsers({ q: m })).pagination.total, 1);
  });

  test('list items expose safe fields only and flag admin accounts', async () => {
    const data = await listUsers({ q: 'superadmin@test.example.com' });
    const item = data.items[0];
    assert.equal(item.isAdmin, true);
    assert.deepEqual(Object.keys(item).sort(), [
      'activeRoles',
      'avatarUrl',
      'createdAt',
      'email',
      'fullName',
      'id',
      'isAdmin',
      'lastLoginAt',
      'phone',
      'status',
    ]);
    const res = await get('/api/admin/users?pageSize=100');
    assert.ok(!SENSITIVE.test(res.text));
  });
});

/* ---------------- details ---------------- */

describe('Users API - details', () => {
  test('returns profile, roles with their statuses, account flags and session counts', async () => {
    const u = await createUser({ name: 'Detail Person' });
    await addRider(u.id, 'PENDING');
    await addSeller(u.id, 'REJECTED');
    await grantRole(u.id, 'JOB_SEEKER');
    const appLogin = await f.loginViaApi(api, u.email);
    assert.equal(appLogin.res.status, 200, appLogin.res.text);

    const res = await get(`/api/admin/users/${u.publicId}`);
    assert.equal(res.status, 200, res.text);
    const d = res.json.data;
    assert.equal(d.user.id, u.publicId);
    assert.equal(d.user.fullName, 'Detail Person');
    assert.equal(d.profile.gender, 'OTHER');
    assert.equal(d.profile.bio, 'Test-only bio');
    const roles = Object.fromEntries(d.roles.map((r) => [r.roleKey, r.status]));
    assert.deepEqual(roles, { CUSTOMER: 'ACTIVE', JOB_SEEKER: 'ACTIVE', RIDER: 'PENDING', SELLER: 'REJECTED' });
    // Role-specific profile details for approval roles; none for the others.
    const byKey = Object.fromEntries(d.roles.map((r) => [r.roleKey, r]));
    assert.deepEqual(byKey.RIDER.profile, { vehicleType: 'BICYCLE', vehicleNumber: null });
    assert.deepEqual(byKey.SELLER.profile, { businessName: 'Test Shop', businessAddress: null });
    assert.equal(byKey.CUSTOMER.profile, null);
    assert.deepEqual(d.activeRoles.sort(), ['CUSTOMER', 'JOB_SEEKER']);
    assert.deepEqual(d.account, { isAdmin: false, isSelf: false, activeSessions: { app: 1, admin: 0 }, allowedActions: ['SUSPEND'] });
    assert.ok(!SENSITIVE.test(res.text));
  });

  test("an admin's own account and other admin accounts offer no status actions", async () => {
    const self = await get(`/api/admin/users/${(await exec('SELECT public_id FROM users WHERE id = ?', [superUserId]))[0].public_id}`);
    assert.equal(self.json.data.account.isSelf, true);
    assert.equal(self.json.data.account.isAdmin, true);
    assert.deepEqual(self.json.data.account.allowedActions, []);

    const other = await f.createAdmin({ permissions: [] });
    const res = await get(`/api/admin/users/${other.publicId}`);
    assert.equal(res.json.data.account.isAdmin, true);
    assert.equal(res.json.data.account.isSelf, false);
    assert.deepEqual(res.json.data.account.allowedActions, []);
  });

  test('allowedStatusActions covers every status', () => {
    assert.deepEqual(allowedStatusActions({ status: 'ACTIVE' }), ['SUSPEND']);
    assert.deepEqual(allowedStatusActions({ status: 'SUSPENDED' }), ['REACTIVATE']);
    assert.deepEqual(allowedStatusActions({ status: 'PENDING' }), []);
    assert.deepEqual(allowedStatusActions({ status: 'DELETED' }), []);
    assert.deepEqual(allowedStatusActions({ status: 'ACTIVE', isAdmin: true }), []);
    assert.deepEqual(allowedStatusActions({ status: 'SUSPENDED', isSelf: true }), []);
  });
});

/* ---------------- suspend / reactivate ---------------- */

describe('Users API - suspend and reactivate', () => {
  test('suspending revokes every active session, blocks the user at once, and is audit-logged', async () => {
    const u = await createUser();
    const s1 = await f.loginViaApi(api, u.email);
    const s2 = await f.loginViaApi(api, u.email);
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(s1.accessToken) })).status, 200);

    const res = await setStatus(u.publicId, { status: 'SUSPENDED', reason: 'Test: repeated spam' });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.data, { user: { id: u.publicId }, previousStatus: 'ACTIVE', status: 'SUSPENDED', sessionsRevoked: 2 });
    assert.ok(!SENSITIVE.test(res.text));

    const [row] = await exec('SELECT status FROM users WHERE id = ?', [u.id]);
    assert.equal(row.status, 'SUSPENDED');
    const open = await exec('SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ? AND revoked_at IS NULL', [u.id]);
    assert.equal(Number(open[0].n), 0);
    const reasons = await exec('SELECT DISTINCT revoke_reason FROM auth_sessions WHERE user_id = ?', [u.id]);
    assert.deepEqual(reasons.map((r) => r.revoke_reason), ['ACCOUNT_SUSPENDED']);

    // Existing access tokens and refresh tokens stop working, and so does a new login.
    const me = await api.get('/api/auth/me', { headers: f.bearer(s1.accessToken) });
    assert.equal(me.status, 401);
    assert.equal((await api.post('/api/auth/refresh', { refreshToken: s2.refreshToken })).status >= 400, true);
    const again = await f.loginViaApi(api, u.email);
    assert.equal(again.res.status, 403);
    assert.equal(again.res.json.code, 'ACCOUNT_SUSPENDED');

    const [audit] = await auditRows('USER_SUSPENDED', u.id);
    assert.ok(audit, 'audit row written');
    assert.equal(audit.target_type, 'user');
    const meta = typeof audit.metadata === 'string' ? JSON.parse(audit.metadata) : audit.metadata;
    assert.deepEqual(meta, { userPublicId: u.publicId, from: 'ACTIVE', to: 'SUSPENDED', reason: 'Test: repeated spam', sessionsRevoked: 2 });
  });

  test('a request already authorised before suspension is refused afterwards (status re-checked per request)', async () => {
    const u = await createUser();
    const s = await f.loginViaApi(api, u.email);
    await exec("UPDATE users SET status = 'SUSPENDED' WHERE id = ?", [u.id]); // session rows left untouched on purpose
    const res = await api.get('/api/auth/me', { headers: f.bearer(s.accessToken) });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ACCOUNT_SUSPENDED');
  });

  test('reactivating restores access (sessions stay revoked) and is audit-logged', async () => {
    const u = await createUser();
    await setStatus(u.publicId, { status: 'SUSPENDED' });
    const res = await setStatus(u.publicId, { status: 'ACTIVE', reason: 'Appeal accepted' });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.data, { user: { id: u.publicId }, previousStatus: 'SUSPENDED', status: 'ACTIVE', sessionsRevoked: 0 });
    assert.equal((await f.loginViaApi(api, u.email)).res.status, 200);
    const rows = await auditRows('USER_REACTIVATED', u.id);
    assert.equal(rows.length, 1);
    const meta = typeof rows[0].metadata === 'string' ? JSON.parse(rows[0].metadata) : rows[0].metadata;
    assert.equal(meta.reason, 'Appeal accepted');
    assert.equal(meta.from, 'SUSPENDED');
  });

  test('invalid transitions are refused with 409 and change nothing', async () => {
    const active = await createUser();
    const suspended = await createUser({ status: 'SUSPENDED' });
    const pending = await createUser({ status: 'PENDING' });
    const deleted = await createUser({ status: 'DELETED' });
    const cases = [
      [active, 'ACTIVE'],
      [suspended, 'SUSPENDED'],
      [pending, 'SUSPENDED'],
      [pending, 'ACTIVE'],
      [deleted, 'SUSPENDED'],
      [deleted, 'ACTIVE'],
    ];
    for (const [u, status] of cases) {
      const res = await setStatus(u.publicId, { status });
      assert.equal(res.status, 409, `${status} -> ${res.text}`);
      assert.equal(res.json.code, 'INVALID_STATUS_TRANSITION');
    }
    const rows = await exec('SELECT id, status FROM users WHERE id IN (?, ?, ?, ?) ORDER BY id', [active.id, suspended.id, pending.id, deleted.id]);
    assert.deepEqual(rows.map((r) => r.status), ['ACTIVE', 'SUSPENDED', 'PENDING', 'DELETED']);
    for (const u of [active, suspended, pending, deleted]) {
      assert.equal((await auditRows('USER_SUSPENDED', u.id)).length + (await auditRows('USER_REACTIVATED', u.id)).length, 0);
    }
  });

  test('an admin cannot suspend themselves (even the Super Admin)', async () => {
    const [{ public_id: superPublicId }] = await exec('SELECT public_id FROM users WHERE id = ?', [superUserId]);
    const res = await setStatus(superPublicId, { status: 'SUSPENDED' });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'CANNOT_CHANGE_OWN_STATUS');

    const manager = await adminToken(['users.manage', 'users.view']);
    const own = await setStatus(manager.publicId, { status: 'SUSPENDED' }, manager.token);
    assert.equal(own.status, 403);
    assert.equal(own.json.code, 'CANNOT_CHANGE_OWN_STATUS');
    const [row] = await exec('SELECT status FROM users WHERE id = ?', [manager.id]);
    assert.equal(row.status, 'ACTIVE');
    assert.equal((await get('/api/admin/auth/me', manager.token)).status, 200, 'session still valid');
  });

  test('an admin cannot suspend (or reactivate) another admin, active or disabled', async () => {
    const manager = await adminToken(['users.manage']);
    const other = await f.createAdmin({ permissions: ['roles.review'] });
    const disabled = await f.createAdmin({ permissions: [], adminStatus: 'DISABLED' });
    const suspendedAdmin = await f.createAdmin({ permissions: [], userStatus: 'SUSPENDED' });
    for (const [target, status] of [
      [other, 'SUSPENDED'],
      [disabled, 'SUSPENDED'],
      [suspendedAdmin, 'ACTIVE'],
    ]) {
      for (const token of [manager.token, superToken]) {
        const res = await setStatus(target.publicId, { status }, token);
        assert.equal(res.status, 403, res.text);
        assert.equal(res.json.code, 'CANNOT_CHANGE_ADMIN_STATUS');
      }
    }
    const [row] = await exec('SELECT status FROM users WHERE id = ?', [other.id]);
    assert.equal(row.status, 'ACTIVE');
    assert.equal((await auditRows('USER_SUSPENDED', other.id)).length, 0);
  });

  test('two concurrent suspensions: exactly one succeeds, one audit row', async () => {
    const u = await createUser();
    const results = await Promise.all([setStatus(u.publicId, { status: 'SUSPENDED' }), setStatus(u.publicId, { status: 'SUSPENDED' })]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await auditRows('USER_SUSPENDED', u.id)).length, 1);
  });

  test('suspended users appear under the SUSPENDED filter afterwards', async () => {
    const m = marker();
    const u = await createUser({ name: `After ${m}` });
    await setStatus(u.publicId, { status: 'SUSPENDED' });
    assert.deepEqual((await listUsers({ q: m, status: 'SUSPENDED' })).items.map((i) => i.id), [u.publicId]);
  });
});

/* ---------------- role requests (Stage E additions) ---------------- */

describe('Role requests - q search and status=ALL', () => {
  let reviewer;
  before(async () => {
    reviewer = await adminToken(['roles.review']);
  });
  const listRequests = async (query) => {
    const res = await get(`/api/admin/role-requests?${new URLSearchParams(query)}`, reviewer.token);
    assert.equal(res.status, 200, res.text);
    return res.json.data;
  };

  test('status=ALL returns every status; default stays PENDING', async () => {
    const m = marker();
    const statuses = ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'];
    for (const s of statuses) {
      const u = await createUser({ name: `Req ${m} ${s}` });
      await addRider(u.id, s);
    }
    const all = await listRequests({ status: 'ALL', q: m });
    assert.equal(all.pagination.total, 4);
    assert.deepEqual(all.items.map((i) => i.status).sort(), [...statuses].sort());
    const byDefault = await listRequests({ q: m });
    assert.deepEqual(byDefault.items.map((i) => i.status), ['PENDING']);
    for (const s of statuses) assert.deepEqual((await listRequests({ status: s, q: m })).items.map((i) => i.status), [s]);
  });

  test('q searches the applicant name, email, phone and id; combines with roleKey', async () => {
    const m = marker();
    const u = await createUser({ name: `Applicant ${m}`, email: `${m.toLowerCase()}@test.example.com` });
    await addRider(u.id, 'PENDING');
    await addSeller(u.id, 'PENDING');

    assert.equal((await listRequests({ q: `applicant ${m}` })).pagination.total, 2);
    assert.equal((await listRequests({ q: `${m.toLowerCase()}@test` })).pagination.total, 2);
    assert.equal((await listRequests({ q: u.phone.slice(-9) })).items.filter((i) => i.user.id === u.publicId).length, 2);
    assert.equal((await listRequests({ q: u.publicId })).pagination.total, 2);
    const rider = await listRequests({ q: m, roleKey: 'RIDER', status: 'ALL' });
    assert.deepEqual(rider.items.map((i) => i.roleKey), ['RIDER']);
    assert.equal((await listRequests({ q: `${m} 100%` })).pagination.total, 0);
  });

  test('pagination works with search and ALL', async () => {
    const m = marker();
    for (let i = 0; i < 3; i += 1) {
      const u = await createUser({ name: `Paged ${m}` });
      await addRider(u.id, i === 0 ? 'APPROVED' : 'PENDING');
    }
    const p1 = await listRequests({ q: m, status: 'ALL', pageSize: 2, page: 1 });
    const p2 = await listRequests({ q: m, status: 'ALL', pageSize: 2, page: 2 });
    assert.equal(p1.pagination.total, 3);
    assert.equal(p1.items.length + p2.items.length, 3);
    assert.equal(new Set([...p1.items, ...p2.items].map((i) => i.user.id)).size, 3);
  });

  test('invalid filters are rejected', async () => {
    for (const qs of ['status=all', 'status=OPEN', `q=${'y'.repeat(101)}`, 'roleKey=CUSTOMER', 'foo=bar']) {
      const res = await get(`/api/admin/role-requests?${qs}`, reviewer.token);
      assert.equal(res.status, 400, qs);
    }
  });

  test('details include the applicant and allowed decisions; decisions are audit-logged with notes', async () => {
    const u = await createUser({ name: 'Decision Applicant' });
    await addRider(u.id, 'PENDING');
    const detail = await get(`/api/admin/role-requests/${u.publicId}/RIDER`, reviewer.token);
    assert.equal(detail.status, 200, detail.text);
    assert.deepEqual(detail.json.data.allowedDecisions, ['APPROVE', 'REJECT']);
    assert.equal(detail.json.data.lastDecision, null);
    assert.equal(detail.json.data.user.fullName, 'Decision Applicant');
    assert.ok(detail.json.data.user.createdAt);
    assert.ok(!SENSITIVE.test(detail.text));

    const reject = await post(`/api/admin/role-requests/${u.publicId}/RIDER/decision`, { decision: 'REJECT', note: 'Documents unclear' }, reviewer.token);
    assert.equal(reject.status, 200, reject.text);
    const afterReject = (await get(`/api/admin/role-requests/${u.publicId}/RIDER`, reviewer.token)).json.data;
    assert.deepEqual(afterReject.allowedDecisions, ['APPROVE']);
    // The latest decision and its note come from the audit log (admin name only, no IP/email).
    assert.equal(afterReject.lastDecision.decision, 'REJECT');
    assert.equal(afterReject.lastDecision.note, 'Documents unclear');
    assert.equal(afterReject.lastDecision.from, 'PENDING');
    assert.equal(afterReject.lastDecision.to, 'REJECTED');
    assert.ok(afterReject.lastDecision.decidedAt);
    assert.deepEqual(Object.keys(afterReject.lastDecision.admin), ['fullName']);
    // A decision on another role of the same user is not mixed in.
    await addSeller(u.id, 'PENDING');
    assert.equal((await get(`/api/admin/role-requests/${u.publicId}/SELLER`, reviewer.token)).json.data.lastDecision, null);
    const [rejectAudit] = await auditRows('ROLE_REQUEST_REJECTED', u.id);
    const rMeta = typeof rejectAudit.metadata === 'string' ? JSON.parse(rejectAudit.metadata) : rejectAudit.metadata;
    assert.equal(rMeta.note, 'Documents unclear');

    const approve = await post(`/api/admin/role-requests/${u.publicId}/RIDER/decision`, { decision: 'APPROVE' }, reviewer.token);
    assert.equal(approve.status, 200, approve.text);
    assert.equal((await auditRows('ROLE_REQUEST_APPROVED', u.id)).length, 1);
    assert.deepEqual((await get(`/api/admin/role-requests/${u.publicId}/RIDER`, reviewer.token)).json.data.allowedDecisions, ['SUSPEND']);
    // The approved role now shows as ACTIVE on the user's details.
    const user = await get(`/api/admin/users/${u.publicId}`);
    assert.ok(user.json.data.activeRoles.includes('RIDER'));

    const bad = await post(`/api/admin/role-requests/${u.publicId}/RIDER/decision`, { decision: 'REJECT' }, reviewer.token);
    assert.equal(bad.status, 409);
    assert.equal(bad.json.code, 'INVALID_STATUS_TRANSITION');
  });
});
