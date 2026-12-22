// Application-user authentication (mobile app users).
// Admin authentication lives separately in services/admin/adminAuth.service.js.
const crypto = require('crypto');
const { pool, withTransaction } = require('../../config/database');
const ApiError = require('../../utils/ApiError');
const { hashPassword } = require('../../utils/password');
const { getProvider } = require('./providers');
const { SESSION_TYPE, createSession, rotateSession, revokeSession, revokeAllSessions, accountStatusError } = require('./session.service');
const { findUserById, toPublicUser } = require('../user.service');
const { getUserRoleState } = require('../role.service');

const ACCOUNT_EXISTS = () =>
  new ApiError(409, 'An account with these details already exists. Please log in instead.', undefined, 'ACCOUNT_EXISTS');

const INVALID_CREDENTIALS = () => new ApiError(401, 'Invalid email or password', undefined, 'INVALID_CREDENTIALS');

// Builds the standard response after register/login.
const sessionResponse = async (userId, tokens) => {
  const user = await findUserById(userId);
  const { roles, activeRoles } = await getUserRoleState(userId);
  return { user: toPublicUser(user), roles, activeRoles, tokens };
};

// Registration: creates the user, the empty user_profiles row and the CUSTOMER role
// in ONE transaction. Other roles are requested later (role-requests API).
const register = async ({ fullName, email, phone, password }, req) => {
  const passwordHash = await hashPassword(password); // slow step outside the transaction
  let created;
  try {
    created = await withTransaction(async (conn) => {
      const [dupes] = await conn.execute('SELECT id FROM users WHERE email = ? OR phone = ? LIMIT 1', [email, phone]);
      if (dupes.length) throw ACCOUNT_EXISTS();

      const [[customerRole]] = await conn.execute("SELECT id FROM roles WHERE role_key = 'CUSTOMER'");
      if (!customerRole) throw new Error('CUSTOMER role is missing from the roles table');

      const publicId = crypto.randomUUID();
      const [ins] = await conn.execute(
        `INSERT INTO users (public_id, full_name, phone, email, password_hash, status, last_login_at)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE', CURRENT_TIMESTAMP(3))`,
        [publicId, fullName, phone, email, passwordHash]
      );
      const userId = ins.insertId;
      await conn.execute('INSERT INTO user_profiles (user_id) VALUES (?)', [userId]);
      await conn.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, customerRole.id]);
      const { tokens } = await createSession({ executor: conn, userId, userPublicId: publicId, type: SESSION_TYPE.APP, req });
      return { userId, tokens };
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw ACCOUNT_EXISTS(); // lost a race with an identical registration
    throw err;
  }
  return sessionResponse(created.userId, created.tokens);
};

const login = async ({ email, password }, req) => {
  const identity = await getProvider('password').authenticate({ email, password });
  if (!identity) throw INVALID_CREDENTIALS();

  const user = await findUserById(identity.userId);
  if (!user || user.status === 'DELETED') throw INVALID_CREDENTIALS();
  if (user.status !== 'ACTIVE') throw accountStatusError(user.status);

  const { tokens } = await createSession({ userId: user.id, userPublicId: user.public_id, type: SESSION_TYPE.APP, req });
  await pool.execute('UPDATE users SET last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [user.id]);
  return sessionResponse(user.id, tokens);
};

// ---------------------------------------------------------------- Google Login
// One account per person: a first Google sign-in creates an ordinary CUSTOMER account
// (no password, no phone) linked through user_auth_identities; later sign-ins with the
// same Firebase UID always resolve to that account. An existing account is NEVER linked
// automatically because the email matches - that returns ACCOUNT_LINK_REQUIRED.
const GOOGLE = 'google';

const ACCOUNT_LINK_REQUIRED = () =>
  new ApiError(409, 'An account with this email already exists. Please sign in with your email and password.', undefined, 'ACCOUNT_LINK_REQUIRED');

const GOOGLE_EMAIL_NOT_VERIFIED = () =>
  new ApiError(403, 'Your Google account email is not verified. Please verify it with Google and try again.', undefined, 'GOOGLE_EMAIL_NOT_VERIFIED');

const findGoogleIdentity = async (uid) => {
  const [rows] = await pool.execute(
    `SELECT i.id AS identity_id, u.id AS user_id, u.public_id, u.status
       FROM user_auth_identities i
       JOIN users u ON u.id = i.user_id
      WHERE i.provider = ? AND i.provider_uid = ?
      LIMIT 1`,
    [GOOGLE, uid]
  );
  return rows[0] || null;
};

// users.full_name rules (2-150 characters), from the verified Google profile.
const googleFullName = ({ name, email }) => {
  const clean = (value) =>
    String(value || '')
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 150)
      .trim();
  const fromName = clean(name);
  if (fromName.length >= 2) return fromName;
  const fromEmail = clean(email ? email.split('@')[0] : '');
  return fromEmail.length >= 2 ? fromEmail : 'Customer';
};

const googleAvatarUrl = (picture) => (picture && picture.length <= 500 && /^https:\/\/\S+$/i.test(picture) ? picture : null);

// Known Google identity: the same account-status rules as password login, then a new session.
const signInLinkedGoogleUser = async (row, identity, req) => {
  if (row.status !== 'ACTIVE') throw accountStatusError(row.status);
  const { tokens } = await createSession({ userId: row.user_id, userPublicId: row.public_id, type: SESSION_TYPE.APP, req });
  await pool.execute('UPDATE users SET last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [row.user_id]);
  await pool.execute(
    'UPDATE user_auth_identities SET provider_email = ?, email_verified = ?, last_used_at = CURRENT_TIMESTAMP(3) WHERE id = ?',
    [identity.email, identity.emailVerified, row.identity_id]
  );
  return sessionResponse(row.user_id, tokens);
};

// New Google identity: user + profile + CUSTOMER role + identity + session in ONE transaction.
const createGoogleCustomer = (identity, req) =>
  withTransaction(async (conn) => {
    const [taken] = await conn.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [identity.email]);
    if (taken.length) throw ACCOUNT_LINK_REQUIRED();

    const [[customerRole]] = await conn.execute("SELECT id FROM roles WHERE role_key = 'CUSTOMER'");
    if (!customerRole) throw new Error('CUSTOMER role is missing from the roles table');

    const publicId = crypto.randomUUID();
    const [ins] = await conn.execute(
      `INSERT INTO users (public_id, full_name, phone, email, password_hash, avatar_url, status, email_verified_at, last_login_at)
       VALUES (?, ?, NULL, ?, NULL, ?, 'ACTIVE', CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3))`,
      [publicId, googleFullName(identity), identity.email, googleAvatarUrl(identity.picture)]
    );
    const userId = ins.insertId;
    await conn.execute('INSERT INTO user_profiles (user_id) VALUES (?)', [userId]);
    await conn.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, customerRole.id]);
    await conn.execute(
      `INSERT INTO user_auth_identities (user_id, provider, provider_uid, provider_email, email_verified, last_used_at)
       VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))`,
      [userId, GOOGLE, identity.uid, identity.email, identity.emailVerified]
    );
    const { tokens } = await createSession({ executor: conn, userId, userPublicId: publicId, type: SESSION_TYPE.APP, req });
    return { userId, tokens };
  });

// POST /api/auth/google - returns the same { user, roles, activeRoles, tokens } as login.
const loginWithGoogle = async ({ idToken }, req) => {
  const identity = await getProvider('google').verify(idToken);

  const linked = await findGoogleIdentity(identity.uid);
  if (linked) return signInLinkedGoogleUser(linked, identity, req);

  // A NEW account only for a Google-verified email address.
  if (!identity.email || !identity.emailVerified) throw GOOGLE_EMAIL_NOT_VERIFIED();

  let created;
  try {
    created = await createGoogleCustomer(identity, req);
  } catch (err) {
    const emailTaken = err.errorCode === 'ACCOUNT_LINK_REQUIRED';
    if (!emailTaken && err.code !== 'ER_DUP_ENTRY' && err.code !== 'ER_LOCK_DEADLOCK') throw err;
    // Possibly a lost race: a simultaneous first sign-in with the SAME Google account
    // (same verified Firebase UID) may have just created the account - then use it.
    // Matching is by UID only; an account found by email alone is never signed in.
    const winner = await findGoogleIdentity(identity.uid);
    if (winner) return signInLinkedGoogleUser(winner, identity, req);
    if (emailTaken) throw err;
    const [taken] = await pool.execute('SELECT 1 FROM users WHERE email = ? LIMIT 1', [identity.email]);
    if (taken.length) throw ACCOUNT_LINK_REQUIRED();
    throw err;
  }
  return sessionResponse(created.userId, created.tokens);
};

const refresh = async (refreshToken, req) => {
  const result = await rotateSession({ refreshToken, type: SESSION_TYPE.APP, req });
  return { tokens: result.tokens };
};

const logout = async (auth) => {
  await revokeSession(auth.sessionId, 'LOGOUT');
};

const logoutAll = async (auth) => {
  const count = await revokeAllSessions({ userId: auth.userId, type: SESSION_TYPE.APP, reason: 'LOGOUT_ALL' });
  return { sessionsRevoked: count };
};

module.exports = { register, login, loginWithGoogle, refresh, logout, logoutAll };
