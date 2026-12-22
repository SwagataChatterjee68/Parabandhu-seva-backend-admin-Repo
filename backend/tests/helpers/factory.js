// Test data helpers. All data goes into the isolated *_test database, which is
// dropped and rebuilt by `npm test` (scripts/setup-test-db.js) on every run.
// No real customer data is used: emails end in @test.example.com.
const crypto = require('crypto');
const db = require('../../src/config/database');
const config = require('../../src/config/env');
const { hashPassword } = require('../../src/utils/password');
const { initializeSuperAdmin, syncPermissions } = require('../../scripts/create-super-admin');

let counter = 0;
const uniq = () => `${Date.now().toString(36)}${process.pid.toString(36)}${(counter += 1).toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const uniqueEmail = (prefix = 'user') => `${prefix}.${uniq()}@test.example.com`;
const uniquePhone = () => `+919${String(crypto.randomInt(0, 1e9)).padStart(9, '0')}`;
const PASSWORD = 'TestPassw0rd!';

const bearer = (token) => ({ authorization: `Bearer ${token}` });

// Registers through the public API (exactly like the mobile app would).
const registerViaApi = async (api, overrides = {}, opts = {}) => {
  const input = { fullName: 'Test User', email: uniqueEmail(), phone: uniquePhone(), password: PASSWORD, ...overrides };
  const res = await api.post('/api/auth/register', input, opts);
  const data = res.json && res.json.data;
  return {
    ...input,
    res,
    userPublicId: data ? data.user.id : null,
    accessToken: data ? data.tokens.accessToken : null,
    refreshToken: data ? data.tokens.refreshToken : null,
  };
};

const loginViaApi = async (api, email, password = PASSWORD, opts = {}) => {
  const res = await api.post('/api/auth/login', { email, password }, opts);
  return { res, accessToken: res.json?.data?.tokens?.accessToken, refreshToken: res.json?.data?.tokens?.refreshToken };
};

// Finds one cookie in a response's Set-Cookie headers.
const ADMIN_COOKIE = 'pbs_admin_rt';
const getSetCookie = (res, name = ADMIN_COOKIE) => {
  for (const line of [].concat(res.headers['set-cookie'] || [])) {
    const [pair, ...attributes] = line.split(';').map((s) => s.trim());
    const index = pair.indexOf('=');
    if (pair.slice(0, index) === name) return { value: decodeURIComponent(pair.slice(index + 1)), attributes, raw: line };
  }
  return null;
};

// Admin login: the refresh token arrives ONLY as the HttpOnly cookie (decision P1).
const adminLoginViaApi = async (api, email, password = PASSWORD, opts = {}) => {
  const res = await api.post('/api/admin/auth/login', { email, password }, opts);
  const cookie = getSetCookie(res);
  return { res, accessToken: res.json?.data?.tokens?.accessToken, refreshToken: cookie ? cookie.value : undefined };
};

// Headers a real browser on the admin panel sends (trusted Origin + X-Requested-With).
const browserHeaders = (extra = {}) => ({
  origin: config.corsOrigins[0],
  'x-requested-with': 'XMLHttpRequest',
  ...extra,
});

// Admin refresh exactly like the panel: cookie + browser headers, no body.
const adminRefreshViaApi = (api, refreshToken, headers = browserHeaders()) =>
  api.post('/api/admin/auth/refresh', undefined, {
    headers: { ...headers, ...(refreshToken ? { cookie: `${ADMIN_COOKIE}=${refreshToken}` } : {}) },
  });

// Creates a user directly in the test DB (bypasses the registration rate limiter).
const createUserDirect = async ({ status = 'ACTIVE', password = PASSWORD, email = uniqueEmail(), withCustomerRole = true } = {}) => {
  const publicId = crypto.randomUUID();
  const hash = await hashPassword(password);
  return db.withTransaction(async (conn) => {
    const [ins] = await conn.execute(
      'INSERT INTO users (public_id, full_name, phone, email, password_hash, status) VALUES (?, ?, ?, ?, ?, ?)',
      [publicId, 'Direct Test User', uniquePhone(), email, hash, status]
    );
    await conn.execute('INSERT INTO user_profiles (user_id) VALUES (?)', [ins.insertId]);
    if (withCustomerRole) {
      await conn.execute("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE role_key = 'CUSTOMER'", [ins.insertId]);
    }
    return { id: ins.insertId, publicId, email, password };
  });
};

// Creates an admin with a custom admin role holding exactly `permissions`.
const createAdmin = async ({ permissions = [], adminStatus = 'ACTIVE', userStatus = 'ACTIVE', withRole = true } = {}) => {
  await syncPermissions();
  const user = await createUserDirect({ status: userStatus, withCustomerRole: false });
  return db.withTransaction(async (conn) => {
    const [au] = await conn.execute('INSERT INTO admin_users (user_id, status) VALUES (?, ?)', [user.id, adminStatus]);
    let roleName = null;
    if (withRole) {
      roleName = `TEST_ROLE_${uniq().toUpperCase()}`;
      const [r] = await conn.execute('INSERT INTO admin_roles (role_name, description) VALUES (?, ?)', [roleName, 'test role']);
      for (const key of permissions) {
        await conn.execute(
          'INSERT INTO admin_role_permissions (role_id, permission_id) SELECT ?, id FROM admin_permissions WHERE permission_key = ?',
          [r.insertId, key]
        );
      }
      await conn.execute('INSERT INTO admin_user_roles (admin_user_id, role_id) VALUES (?, ?)', [au.insertId, r.insertId]);
    }
    return { ...user, adminUserId: au.insertId, roleName };
  });
};

const SUPER_ADMIN = { email: 'superadmin@test.example.com', password: 'SuperAdm1nTest!', fullName: 'Test Super Admin', phone: '+919000000001' };

const ensureSuperAdmin = async () => {
  try {
    await initializeSuperAdmin({ ...SUPER_ADMIN, linkExisting: false });
  } catch (err) {
    if (err.code !== 'ALREADY_INITIALIZED') throw err;
  }
  return SUPER_ADMIN;
};

module.exports = {
  db,
  PASSWORD,
  SUPER_ADMIN,
  uniq,
  uniqueEmail,
  uniquePhone,
  bearer,
  registerViaApi,
  loginViaApi,
  adminLoginViaApi,
  adminRefreshViaApi,
  browserHeaders,
  getSetCookie,
  ADMIN_COOKIE,
  createUserDirect,
  createAdmin,
  ensureSuperAdmin,
};
