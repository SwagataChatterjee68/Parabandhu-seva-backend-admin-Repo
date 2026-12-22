// Phase 4 - admin authentication, admin RBAC, Super Admin setup and audit logging.
require('./helpers/setup');

const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { startApi } = require('./helpers/api');
const f = require('./helpers/factory');
const { initializeSuperAdmin } = require('../scripts/create-super-admin');
const { ADMIN_PERMISSIONS } = require('../src/constants/adminPermissions');

let api;
before(async () => {
  api = await startApi();
  await f.ensureSuperAdmin();
});
after(async () => {
  await api.close();
  await f.db.closePool();
});

const lastAudit = async (action) =>
  (await f.db.query('SELECT * FROM admin_audit_logs WHERE action = ? ORDER BY id DESC LIMIT 1', [action]))[0];

describe('Super Admin initialization (seed script)', () => {
  test('creates the permission catalog and a SUPER_ADMIN role holding all of it', async () => {
    const [p] = await f.db.query('SELECT COUNT(*) AS n FROM admin_permissions');
    assert.ok(Number(p.n) >= ADMIN_PERMISSIONS.length);
    const [rp] = await f.db.query(
      "SELECT COUNT(*) AS n FROM admin_role_permissions arp JOIN admin_roles r ON r.id = arp.role_id WHERE r.role_name = 'SUPER_ADMIN'"
    );
    assert.equal(Number(rp.n), ADMIN_PERMISSIONS.length);
  });

  test('creates an ACTIVE user + ACTIVE admin_users row with a bcrypt password and no app roles', async () => {
    const [u] = await f.db.query(
      `SELECT u.id, u.status, u.password_hash, au.status AS admin_status,
              (SELECT COUNT(*) FROM user_roles ur WHERE ur.user_id = u.id) AS app_roles
         FROM users u JOIN admin_users au ON au.user_id = u.id WHERE u.email = ?`,
      [f.SUPER_ADMIN.email]
    );
    assert.equal(u.status, 'ACTIVE');
    assert.equal(u.admin_status, 'ACTIVE');
    assert.equal(Number(u.app_roles), 0);
    assert.match(u.password_hash, /^\$2b\$/);
    assert.ok(await bcrypt.compare(f.SUPER_ADMIN.password, u.password_hash));
  });

  test('writes exactly one SUPER_ADMIN_INITIALIZED audit record without secrets', async () => {
    const rows = await f.db.query("SELECT metadata FROM admin_audit_logs WHERE action = 'SUPER_ADMIN_INITIALIZED'");
    assert.equal(rows.length, 1);
    assert.ok(!rows[0].metadata.includes(f.SUPER_ADMIN.password));
    assert.ok(!/\$2b\$/.test(rows[0].metadata));
  });

  test('running it again changes nothing (duplicate execution prevented)', async () => {
    const count = async () =>
      (await f.db.query('SELECT (SELECT COUNT(*) FROM users) AS u, (SELECT COUNT(*) FROM admin_users) AS a, (SELECT COUNT(*) FROM admin_audit_logs) AS l'))[0];
    const before1 = await count();
    await assert.rejects(
      initializeSuperAdmin({ email: f.uniqueEmail('second'), fullName: 'Second', phone: f.uniquePhone(), password: 'AnotherPass1', linkExisting: false }),
      (err) => err.code === 'ALREADY_INITIALIZED'
    );
    assert.deepEqual(await count(), before1);
  });

  test('rejects weak passwords and missing fields before touching the database', async () => {
    await assert.rejects(
      initializeSuperAdmin({ email: f.uniqueEmail(), fullName: 'X Y', phone: f.uniquePhone(), password: 'weak', linkExisting: false }),
      (err) => err.code === 'INVALID_INPUT'
    );
    await assert.rejects(initializeSuperAdmin({ email: f.uniqueEmail(), password: 'GoodPass123', linkExisting: false }), (err) => err.code === 'INVALID_INPUT');
  });
});

describe('Admin login', () => {
  test('Super Admin logs in and receives an admin-audience token and all permissions', async () => {
    const { res, accessToken } = await f.adminLoginViaApi(api, f.SUPER_ADMIN.email, f.SUPER_ADMIN.password);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.data.admin.isSuperAdmin, true);
    assert.deepEqual(res.json.data.admin.roles, ['SUPER_ADMIN']);
    assert.equal(res.json.data.admin.permissions.length, ADMIN_PERMISSIONS.length);
    assert.equal(jwt.decode(accessToken).aud, 'pbs-admin');
    assert.ok(!/\$2[aby]\$/.test(res.text));
    const audit = await lastAudit('ADMIN_LOGIN_SUCCESS');
    assert.ok(audit && audit.admin_user_id);
  });

  test('wrong password -> 401 and an ADMIN_LOGIN_FAILED audit record (no password stored)', async () => {
    const { res } = await f.adminLoginViaApi(api, f.SUPER_ADMIN.email, 'WrongPassw0rd!');
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'INVALID_CREDENTIALS');
    const audit = await lastAudit('ADMIN_LOGIN_FAILED');
    const meta = JSON.parse(audit.metadata);
    assert.equal(meta.email, f.SUPER_ADMIN.email);
    assert.ok(!audit.metadata.includes('WrongPassw0rd!'));
    assert.equal(meta.password, undefined);
  });

  test('unknown email -> same 401 as a wrong password', async () => {
    const a = await f.adminLoginViaApi(api, f.uniqueEmail('ghost'), 'WrongPassw0rd!');
    const b = await f.adminLoginViaApi(api, f.SUPER_ADMIN.email, 'WrongPassw0rd!');
    assert.deepEqual(a.res.json, b.res.json);
  });

  test('a normal user with the CORRECT password still cannot log in as admin', async () => {
    const u = await f.registerViaApi(api);
    const { res } = await f.adminLoginViaApi(api, u.email);
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'INVALID_CREDENTIALS');
    const audit = await lastAudit('ADMIN_LOGIN_FAILED');
    assert.equal(JSON.parse(audit.metadata).reason, 'NOT_AN_ADMIN');
  });

  test('a user holding many APP roles still has no admin access', async () => {
    const u = await f.registerViaApi(api);
    await api.post('/api/users/me/role-requests', { roleKey: 'JOB_SEEKER' }, { headers: f.bearer(u.accessToken) });
    assert.equal((await f.adminLoginViaApi(api, u.email)).res.status, 401);
    assert.equal((await api.get('/api/admin/auth/me', { headers: f.bearer(u.accessToken) })).status, 401);
  });

  test('DISABLED admin -> 403 ADMIN_DISABLED', async () => {
    const a = await f.createAdmin({ permissions: ['users.view'], adminStatus: 'DISABLED' });
    const { res } = await f.adminLoginViaApi(api, a.email);
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ADMIN_DISABLED');
  });

  test('admin whose USER account is suspended -> 403', async () => {
    const a = await f.createAdmin({ permissions: ['users.view'], userStatus: 'SUSPENDED' });
    const { res } = await f.adminLoginViaApi(api, a.email);
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ACCOUNT_SUSPENDED');
  });

  test('admin with no admin role -> 403 ADMIN_NO_ROLES', async () => {
    const a = await f.createAdmin({ withRole: false });
    const { res } = await f.adminLoginViaApi(api, a.email);
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ADMIN_NO_ROLES');
  });

  test('input validation on admin login', async () => {
    assert.equal((await api.post('/api/admin/auth/login', { email: 'x' })).status, 400);
    assert.equal((await api.post('/api/admin/auth/login', { email: f.SUPER_ADMIN.email, password: 'x', role: 'SUPER_ADMIN' })).status, 400);
  });
});

describe('Admin authorization (permissions and Super Admin)', () => {
  let reviewer;
  let reviewerToken;
  let superToken;
  before(async () => {
    reviewer = await f.createAdmin({ permissions: ['roles.review'] });
    reviewerToken = (await f.adminLoginViaApi(api, reviewer.email)).accessToken;
    superToken = (await f.adminLoginViaApi(api, f.SUPER_ADMIN.email, f.SUPER_ADMIN.password)).accessToken;
  });

  test('admin with roles.review can list role requests', async () => {
    const res = await api.get('/api/admin/role-requests?status=PENDING&page=1&pageSize=5', { headers: f.bearer(reviewerToken) });
    assert.equal(res.status, 200, res.text);
    assert.ok(Array.isArray(res.json.data.items));
    assert.equal(res.json.data.pagination.pageSize, 5);
  });

  test('admin WITHOUT audit_logs.view is denied the audit log', async () => {
    const res = await api.get('/api/admin/audit-logs', { headers: f.bearer(reviewerToken) });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'PERMISSION_DENIED');
  });

  test('non-super admin is denied Super Admin endpoints', async () => {
    const res = await api.get('/api/admin/rbac/permissions', { headers: f.bearer(reviewerToken) });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'SUPER_ADMIN_REQUIRED');
  });

  test('Super Admin can access every admin endpoint', async () => {
    assert.equal((await api.get('/api/admin/audit-logs', { headers: f.bearer(superToken) })).status, 200);
    assert.equal((await api.get('/api/admin/role-requests', { headers: f.bearer(superToken) })).status, 200);
    const rbac = await api.get('/api/admin/rbac/permissions', { headers: f.bearer(superToken) });
    assert.equal(rbac.status, 200);
    assert.equal(rbac.json.data.permissions.length >= ADMIN_PERMISSIONS.length, true);
  });

  test('audit log API returns login records without secrets', async () => {
    const res = await api.get('/api/admin/audit-logs?action=ADMIN_LOGIN_SUCCESS&pageSize=5', { headers: f.bearer(superToken) });
    assert.equal(res.status, 200);
    assert.ok(res.json.data.items.length > 0);
    assert.ok(res.json.data.items.every((i) => i.action === 'ADMIN_LOGIN_SUCCESS'));
    assert.ok(!/password|\$2b\$|Bearer /i.test(res.text));
  });

  test('admin permissions are re-checked on every request (revocation is immediate)', async () => {
    const a = await f.createAdmin({ permissions: ['roles.review'] });
    const token = (await f.adminLoginViaApi(api, a.email)).accessToken;
    assert.equal((await api.get('/api/admin/role-requests', { headers: f.bearer(token) })).status, 200);
    await f.db.query("DELETE arp FROM admin_role_permissions arp JOIN admin_roles r ON r.id = arp.role_id WHERE r.role_name = ?", [a.roleName]);
    assert.equal((await api.get('/api/admin/role-requests', { headers: f.bearer(token) })).status, 403);
  });

  test('disabling an admin blocks their existing token and refresh', async () => {
    const a = await f.createAdmin({ permissions: ['roles.review'] });
    const login = await f.adminLoginViaApi(api, a.email);
    await f.db.query("UPDATE admin_users SET status = 'DISABLED' WHERE id = ?", [a.adminUserId]);
    const res = await api.get('/api/admin/auth/me', { headers: f.bearer(login.accessToken) });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ADMIN_ACCESS_DENIED');
    assert.equal((await f.adminRefreshViaApi(api, login.refreshToken)).status, 403);
  });

  test('app-user tokens are rejected on admin endpoints', async () => {
    const u = await f.registerViaApi(api);
    const res = await api.get('/api/admin/role-requests', { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'INVALID_TOKEN');
  });

  test('admin tokens are rejected on app endpoints', async () => {
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(superToken) })).status, 401);
  });

  test('admin refresh tokens cannot be used on the app refresh endpoint (and vice versa)', async () => {
    const adminLogin = await f.adminLoginViaApi(api, reviewer.email);
    assert.equal((await api.post('/api/auth/refresh', { refreshToken: adminLogin.refreshToken })).status, 401);
    const u = await f.registerViaApi(api);
    assert.equal((await f.adminRefreshViaApi(api, u.refreshToken)).status, 401);
  });

  test('admin refresh + logout work and logout is audit-logged', async () => {
    const login = await f.adminLoginViaApi(api, reviewer.email);
    const r = await f.adminRefreshViaApi(api, login.refreshToken);
    assert.equal(r.status, 200, r.text);
    const newToken = r.json.data.tokens.accessToken;
    assert.equal((await api.post('/api/admin/auth/logout', undefined, { headers: f.bearer(newToken) })).status, 200);
    assert.equal((await api.get('/api/admin/auth/me', { headers: f.bearer(newToken) })).status, 401);
    assert.ok(await lastAudit('ADMIN_LOGOUT'));
  });

  test('missing token on admin endpoints -> 401', async () => {
    assert.equal((await api.get('/api/admin/auth/me')).status, 401);
    assert.equal((await api.get('/api/admin/audit-logs')).status, 401);
  });

  test('role-request detail endpoint returns profile fields for review', async () => {
    const u = await f.registerViaApi(api);
    await api.post('/api/users/me/role-requests', { roleKey: 'RIDER', profile: { vehicleType: 'CAR' } }, { headers: f.bearer(u.accessToken) });
    const res = await api.get(`/api/admin/role-requests/${u.userPublicId}/RIDER`, { headers: f.bearer(reviewerToken) });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.data.profile.vehicleType, 'CAR');
    assert.equal(res.json.data.status, 'PENDING');
    assert.ok(!/password/i.test(res.text));
  });
});
