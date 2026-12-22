// Phase 4 - application roles: discovery, eligibility, requests, approval,
// multiple roles, role switching and privilege-escalation prevention.
require('./helpers/setup');

const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const { startApi } = require('./helpers/api');
const f = require('./helpers/factory');
const { ROLE_POLICY, getRolePolicy } = require('../src/constants/rolePolicy');

let api;
let superAdminToken;

before(async () => {
  api = await startApi();
  await f.ensureSuperAdmin();
  superAdminToken = (await f.adminLoginViaApi(api, f.SUPER_ADMIN.email, f.SUPER_ADMIN.password)).accessToken;
  assert.ok(superAdminToken, 'super admin can log in');
});
after(async () => {
  await api.close();
  await f.db.closePool();
});

const decide = (userPublicId, roleKey, decision) =>
  api.post(`/api/admin/role-requests/${userPublicId}/${roleKey}/decision`, { decision, note: 'test' }, { headers: f.bearer(superAdminToken) });
const requestRole = (token, roleKey, profile, headers = {}) =>
  api.post('/api/users/me/role-requests', profile === undefined ? { roleKey } : { roleKey, profile }, { headers: { ...f.bearer(token), ...headers } });
const myRoles = async (token) => (await api.get('/api/users/me/role-requests', { headers: f.bearer(token) })).json.data;
const doctorProfile = () => ({ specialization: 'Cardiology', registrationNo: `REG-${f.uniq()}`, consultationFee: 500 });

describe('Role discovery', () => {
  test('GET /api/roles lists exactly the roles in the database', async () => {
    const dbRoles = (await f.db.query('SELECT role_key FROM roles ORDER BY id')).map((r) => r.role_key);
    const res = await api.get('/api/roles');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.data.roles.map((r) => r.roleKey), dbRoles);
    assert.equal(dbRoles.length, 9);
  });

  test('every database role has an explicit policy; no invented roles', async () => {
    const dbRoles = (await f.db.query('SELECT role_key FROM roles')).map((r) => r.role_key).sort();
    assert.deepEqual(Object.keys(ROLE_POLICY).sort(), dbRoles);
    for (const k of ['ADMIN', 'SUPER_ADMIN', 'DRIVER', 'PROVIDER']) assert.equal(dbRoles.includes(k), false, `${k} is not an app role`);
  });

  test('a role without a policy is never self-requestable (safe default)', () => {
    assert.equal(getRolePolicy('SOME_FUTURE_ROLE').selfRequestable, false);
  });

  test('catalog shows eligibility and required profile fields', async () => {
    const roles = Object.fromEntries((await api.get('/api/roles')).json.data.roles.map((r) => [r.roleKey, r]));
    assert.equal(roles.CUSTOMER.autoAssigned, true);
    assert.equal(roles.CUSTOMER.selfRequestable, false);
    assert.equal(roles.JOB_SEEKER.approvalRequired, false);
    assert.equal(roles.RESTAURANT_OWNER.approvalRequired, false);
    for (const k of ['SERVICE_PROVIDER', 'SELLER', 'EMPLOYER', 'DOCTOR', 'ADVOCATE', 'RIDER']) {
      assert.equal(roles[k].approvalRequired, true, k);
      assert.equal(roles[k].selfRequestable, true, k);
    }
    const doctorRequired = roles.DOCTOR.profileFields.filter((x) => x.required).map((x) => x.name);
    assert.deepEqual(doctorRequired.sort(), ['registrationNo', 'specialization']);
  });
});

describe('Role requests and eligibility', () => {
  test('JOB_SEEKER and RESTAURANT_OWNER become active immediately', async () => {
    const u = await f.registerViaApi(api);
    for (const key of ['JOB_SEEKER', 'RESTAURANT_OWNER']) {
      const res = await requestRole(u.accessToken, key);
      assert.equal(res.status, 201, res.text);
      assert.equal(res.json.data.role.status, 'ACTIVE');
    }
    assert.deepEqual((await myRoles(u.accessToken)).activeRoles.sort(), ['CUSTOMER', 'JOB_SEEKER', 'RESTAURANT_OWNER']);
  });

  test('requesting an active role again -> 409', async () => {
    const u = await f.registerViaApi(api);
    await requestRole(u.accessToken, 'JOB_SEEKER');
    const again = await requestRole(u.accessToken, 'JOB_SEEKER');
    assert.equal(again.status, 409);
    assert.equal(again.json.code, 'ROLE_ALREADY_ACTIVE');
  });

  test('CUSTOMER cannot be requested (auto-assigned only)', async () => {
    const u = await f.registerViaApi(api);
    const res = await requestRole(u.accessToken, 'CUSTOMER');
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ROLE_NOT_REQUESTABLE');
  });

  test('privileged / non-existent roles cannot be requested', async () => {
    const u = await f.registerViaApi(api);
    for (const key of ['ADMIN', 'SUPER_ADMIN', 'DRIVER', 'ROOT']) {
      const res = await requestRole(u.accessToken, key);
      assert.equal(res.status, 404, key);
      assert.equal(res.json.code, 'ROLE_NOT_FOUND');
    }
    assert.deepEqual((await myRoles(u.accessToken)).activeRoles, ['CUSTOMER']);
  });

  test('approval roles start PENDING and are NOT active', async () => {
    const u = await f.registerViaApi(api);
    const res = await requestRole(u.accessToken, 'DOCTOR', doctorProfile());
    assert.equal(res.status, 201, res.text);
    assert.equal(res.json.data.role.status, 'PENDING');
    const state = await myRoles(u.accessToken);
    assert.deepEqual(state.activeRoles, ['CUSTOMER']);
    const [ur] = await f.db.query(
      "SELECT COUNT(*) AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id JOIN users x ON x.id = ur.user_id WHERE x.public_id = ? AND r.role_key = 'DOCTOR'",
      [u.userPublicId]
    );
    assert.equal(Number(ur.n), 0, 'no user_roles row before approval');
  });

  test('every approval role validates its required profile fields', async () => {
    const u = await f.registerViaApi(api);
    for (const key of ['SELLER', 'EMPLOYER', 'DOCTOR', 'ADVOCATE', 'RIDER']) {
      const res = await requestRole(u.accessToken, key, {});
      assert.equal(res.status, 400, key);
      assert.ok(res.json.details.every((d) => d.field.startsWith('profile.')), key);
    }
  });

  test('all six approval roles can be requested with valid details', async () => {
    const u = await f.registerViaApi(api);
    const profiles = {
      SERVICE_PROVIDER: { headline: 'Electrician', experienceYears: 5 },
      SELLER: { businessName: 'Test Store' },
      EMPLOYER: { companyName: 'Test Co', websiteUrl: 'https://example.com' },
      DOCTOR: doctorProfile(),
      ADVOCATE: { practiceArea: 'Civil', barRegistrationNo: `BAR-${f.uniq()}` },
      RIDER: { vehicleType: 'MOTORCYCLE', vehicleNumber: 'WB01AB1234' },
    };
    for (const [key, profile] of Object.entries(profiles)) {
      const res = await requestRole(u.accessToken, key, profile);
      assert.equal(res.status, 201, `${key}: ${res.text}`);
      assert.equal(res.json.data.role.status, 'PENDING');
    }
    assert.equal((await myRoles(u.accessToken)).roles.filter((r) => r.status === 'PENDING').length, 6);
  });

  test('duplicate pending request -> 409', async () => {
    const u = await f.registerViaApi(api);
    await requestRole(u.accessToken, 'SELLER', { businessName: 'Shop' });
    const again = await requestRole(u.accessToken, 'SELLER', { businessName: 'Shop 2' });
    assert.equal(again.status, 409);
    assert.equal(again.json.code, 'ROLE_REQUEST_PENDING');
  });

  test('a professional registration number cannot be reused by another account', async () => {
    const a = await f.registerViaApi(api);
    const b = await f.registerViaApi(api);
    const profile = doctorProfile();
    assert.equal((await requestRole(a.accessToken, 'DOCTOR', profile)).status, 201);
    const res = await requestRole(b.accessToken, 'DOCTOR', { ...profile, specialization: 'Other' });
    assert.equal(res.status, 409);
    assert.equal(res.json.code, 'PROFESSIONAL_ID_IN_USE');
  });

  test('profile cannot set its own verification status (mass assignment)', async () => {
    const u = await f.registerViaApi(api);
    const res = await requestRole(u.accessToken, 'DOCTOR', { ...doctorProfile(), verificationStatus: 'APPROVED' });
    assert.equal(res.status, 400);
    const res2 = await requestRole(u.accessToken, 'SELLER', { businessName: 'X', verification_status: 'APPROVED' });
    assert.equal(res2.status, 400);
  });

  test('roles without a profile reject profile fields', async () => {
    const u = await f.registerViaApi(api);
    const res = await requestRole(u.accessToken, 'JOB_SEEKER', { anything: 'x' });
    assert.equal(res.status, 400);
  });

  test('role request requires login', async () => {
    const res = await api.post('/api/users/me/role-requests', { roleKey: 'JOB_SEEKER' });
    assert.equal(res.status, 401);
  });
});

describe('Approval, multiple roles and role-protected routes', () => {
  let u;
  before(async () => {
    u = await f.registerViaApi(api);
    await requestRole(u.accessToken, 'JOB_SEEKER');
    await requestRole(u.accessToken, 'DOCTOR', doctorProfile());
    await requestRole(u.accessToken, 'SELLER', { businessName: 'Multi Role Shop' });
  });

  test('pending role cannot use its role-protected route', async () => {
    const res = await api.get('/api/users/me/roles/DOCTOR', { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ROLE_REQUIRED');
  });

  test('admin approval activates the role (same account, no new user)', async () => {
    const res = await decide(u.userPublicId, 'DOCTOR', 'APPROVE');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.data.status, 'APPROVED');
    const state = await myRoles(u.accessToken);
    assert.deepEqual(state.activeRoles.sort(), ['CUSTOMER', 'DOCTOR', 'JOB_SEEKER']);
    const [cnt] = await f.db.query('SELECT COUNT(*) AS n FROM users WHERE email = ?', [u.email.toLowerCase()]);
    assert.equal(Number(cnt.n), 1, 'still exactly one account');
  });

  test('approved role can use its route; the route returns only the caller\'s profile', async () => {
    const res = await api.get('/api/users/me/roles/DOCTOR', { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.data.profile.verificationStatus, 'APPROVED');
    assert.equal(res.json.data.profile.specialization, 'Cardiology');
  });

  test('role-protected route still blocks roles the user does not have', async () => {
    const res = await api.get('/api/users/me/roles/RIDER', { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 403);
  });

  test('role switching: selecting an owned role works', async () => {
    const res = await api.get('/api/users/me/roles/DOCTOR', { headers: { ...f.bearer(u.accessToken), 'X-Active-Role': 'doctor' } });
    assert.equal(res.status, 200);
    const me = await api.get('/api/auth/me', { headers: { ...f.bearer(u.accessToken), 'X-Active-Role': 'JOB_SEEKER' } });
    assert.equal(me.json.data.selectedRole, 'JOB_SEEKER');
  });

  test('role switching cannot select a role the user does not have', async () => {
    for (const role of ['SELLER' /* still pending */, 'RIDER', 'SUPER_ADMIN', 'ADMIN']) {
      const res = await api.get('/api/auth/me', { headers: { ...f.bearer(u.accessToken), 'X-Active-Role': role } });
      assert.equal(res.status, 403, role);
      assert.equal(res.json.code, 'ROLE_NOT_GRANTED');
    }
  });

  test('selected role must match the route\'s required role', async () => {
    const res = await api.get('/api/users/me/roles/DOCTOR', { headers: { ...f.bearer(u.accessToken), 'X-Active-Role': 'JOB_SEEKER' } });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ACTIVE_ROLE_MISMATCH');
  });

  test('suspending a role removes access immediately', async () => {
    assert.equal((await decide(u.userPublicId, 'DOCTOR', 'SUSPEND')).json.data.status, 'SUSPENDED');
    assert.equal((await api.get('/api/users/me/roles/DOCTOR', { headers: f.bearer(u.accessToken) })).status, 403);
    assert.ok(!(await myRoles(u.accessToken)).activeRoles.includes('DOCTOR'));
  });

  test('a suspended role cannot be re-requested by the user', async () => {
    const res = await requestRole(u.accessToken, 'DOCTOR', doctorProfile());
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'ROLE_SUSPENDED');
  });

  test('admin can reinstate a suspended role', async () => {
    assert.equal((await decide(u.userPublicId, 'DOCTOR', 'APPROVE')).json.data.status, 'APPROVED');
    assert.equal((await api.get('/api/users/me/roles/DOCTOR', { headers: f.bearer(u.accessToken) })).status, 200);
  });

  test('rejected request can be resubmitted and goes back to PENDING', async () => {
    assert.equal((await decide(u.userPublicId, 'SELLER', 'REJECT')).json.data.status, 'REJECTED');
    const res = await requestRole(u.accessToken, 'SELLER', { businessName: 'Fixed Shop Name' });
    assert.equal(res.status, 201);
    assert.equal(res.json.data.role.status, 'PENDING');
  });

  test('invalid status transitions are refused', async () => {
    const res = await decide(u.userPublicId, 'DOCTOR', 'REJECT'); // DOCTOR is APPROVED
    assert.equal(res.status, 409);
    assert.equal(res.json.code, 'INVALID_STATUS_TRANSITION');
  });

  test('EMPLOYER suspension uses REJECTED (schema has no SUSPENDED for employers)', async () => {
    const e = await f.registerViaApi(api);
    await requestRole(e.accessToken, 'EMPLOYER', { companyName: 'Employer Co' });
    await decide(e.userPublicId, 'EMPLOYER', 'APPROVE');
    const res = await decide(e.userPublicId, 'EMPLOYER', 'SUSPEND');
    assert.equal(res.json.data.status, 'REJECTED');
    assert.ok(!(await myRoles(e.accessToken)).activeRoles.includes('EMPLOYER'));
  });

  test('roles without approval cannot be sent to the approval endpoint', async () => {
    const res = await decide(u.userPublicId, 'JOB_SEEKER', 'APPROVE');
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'ROLE_HAS_NO_APPROVAL');
  });

  test('role decisions are audit-logged in the same transaction', async () => {
    const rows = await f.db.query(
      "SELECT action, metadata FROM admin_audit_logs l JOIN users x ON x.id = l.target_id WHERE x.public_id = ? AND l.action LIKE 'ROLE_%' ORDER BY l.id",
      [u.userPublicId]
    );
    const actions = rows.map((r) => r.action);
    assert.ok(actions.includes('ROLE_REQUEST_APPROVED'));
    assert.ok(actions.includes('ROLE_SUSPENDED'));
    assert.ok(actions.includes('ROLE_REQUEST_REJECTED'));
    assert.equal(JSON.parse(rows[0].metadata).roleKey, 'DOCTOR');
  });

  test('a normal user cannot call the approval endpoint (no self-approval)', async () => {
    const res = await api.post(`/api/admin/role-requests/${u.userPublicId}/SELLER/decision`, { decision: 'APPROVE' }, { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 401);
    assert.ok(!(await myRoles(u.accessToken)).activeRoles.includes('SELLER'));
  });

  test('suspended ACCOUNT loses all roles at once', async () => {
    const x = await f.registerViaApi(api);
    await requestRole(x.accessToken, 'JOB_SEEKER');
    await f.db.query("UPDATE users SET status = 'SUSPENDED' WHERE public_id = ?", [x.userPublicId]);
    assert.equal((await api.get('/api/users/me/roles/JOB_SEEKER', { headers: f.bearer(x.accessToken) })).status, 403);
  });
});
