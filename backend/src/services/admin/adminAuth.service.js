// Admin panel authentication - separate endpoints, separate token audience
// ("pbs-admin") and separate session type (ADMIN) from the mobile-app login.
// An app access token can never be used on admin endpoints, and vice versa.
//
// Every admin login attempt (success or failure) is written to admin_audit_logs.
const { pool } = require('../../config/database');
const ApiError = require('../../utils/ApiError');
const { getProvider } = require('../auth/providers');
const {
  SESSION_TYPE,
  audienceFor,
  createSession,
  rotateSession,
  revokeSession,
  findActiveSession,
  findSessionByRefreshToken,
  accountStatusError,
} = require('../auth/session.service');
const { verifyAccessToken } = require('../../utils/tokens');
const { findUserById, toPublicUser } = require('../user.service');
const { getAdminContext } = require('./adminAccess.service');
const { tryWriteAuditLog } = require('../audit.service');

const INVALID_CREDENTIALS = () => new ApiError(401, 'Invalid email or password', undefined, 'INVALID_CREDENTIALS');

const adminView = (user, ctx) => ({
  user: toPublicUser(user),
  admin: { status: ctx.status, roles: ctx.roles, permissions: ctx.permissions, isSuperAdmin: ctx.isSuperAdmin },
});

// Checks that would block an admin; returns an ApiError or null.
const adminBlock = (user, ctx) => {
  if (!ctx) return { reason: 'NOT_AN_ADMIN', error: INVALID_CREDENTIALS() };
  if (user.status !== 'ACTIVE') return { reason: `ACCOUNT_${user.status}`, error: accountStatusError(user.status) };
  if (ctx.status !== 'ACTIVE') {
    return { reason: 'ADMIN_DISABLED', error: new ApiError(403, 'This admin account is disabled', undefined, 'ADMIN_DISABLED') };
  }
  if (!ctx.roles.length) {
    return { reason: 'ADMIN_NO_ROLES', error: new ApiError(403, 'This admin account has no admin role assigned', undefined, 'ADMIN_NO_ROLES') };
  }
  return null;
};

const login = async ({ email, password }, req) => {
  const identity = await getProvider('password').authenticate({ email, password });
  if (!identity) {
    await tryWriteAuditLog({ action: 'ADMIN_LOGIN_FAILED', req, metadata: { email, reason: 'INVALID_CREDENTIALS' } });
    throw INVALID_CREDENTIALS();
  }
  const user = await findUserById(identity.userId);
  const ctx = await getAdminContext(identity.userId);
  const block = adminBlock(user, ctx);
  if (block) {
    await tryWriteAuditLog({
      adminUserId: ctx ? ctx.adminUserId : null,
      action: 'ADMIN_LOGIN_FAILED',
      targetType: 'user',
      targetId: user.id,
      req,
      metadata: { email, reason: block.reason },
    });
    throw block.error;
  }

  const { tokens } = await createSession({ userId: user.id, userPublicId: user.public_id, type: SESSION_TYPE.ADMIN, req });
  await pool.execute('UPDATE users SET last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [user.id]);
  await tryWriteAuditLog({ adminUserId: ctx.adminUserId, action: 'ADMIN_LOGIN_SUCCESS', targetType: 'user', targetId: user.id, req });
  return { ...adminView(await findUserById(user.id), ctx), tokens };
};

const refresh = async (refreshToken, req) => {
  const result = await rotateSession({ refreshToken, type: SESSION_TYPE.ADMIN, req });
  // Admin rights may have been removed since login: re-check before issuing tokens.
  const user = await findUserById(result.userId);
  const ctx = await getAdminContext(result.userId);
  const block = adminBlock(user, ctx);
  if (block) {
    await revokeSession(result.sessionId, block.reason);
    throw block.reason === 'NOT_AN_ADMIN' ? new ApiError(403, 'Admin access has been removed', undefined, 'ADMIN_ACCESS_DENIED') : block.error;
  }
  return { tokens: result.tokens };
};

// Ends the admin session identified by the access token (Authorization header)
// and/or the refresh cookie. With a cookie, logout still works after the access
// token expired (e.g. after a page reload) and is idempotent.
//   accessToken  - bearer token or null
//   refreshToken - refresh cookie value or null (caller has passed the CSRF check)
const logout = async ({ accessToken, refreshToken }, req) => {
  const sessions = new Map(); // session id -> user id

  if (refreshToken) {
    const s = await findSessionByRefreshToken(refreshToken, SESSION_TYPE.ADMIN);
    if (s) sessions.set(s.session_id, s.user_id);
  }

  if (accessToken) {
    try {
      const payload = verifyAccessToken(accessToken, audienceFor(SESSION_TYPE.ADMIN));
      const s = await findActiveSession(payload.sid);
      if (s && s.session_type === SESSION_TYPE.ADMIN && s.user_public_id === payload.sub) {
        sessions.set(s.session_id, s.user_id);
      } else if (!refreshToken) {
        throw new ApiError(401, 'Session has ended. Please log in again.', undefined, 'SESSION_REVOKED');
      }
    } catch (err) {
      // Bearer-only logout keeps its original strictness; with a cookie we carry on.
      if (!refreshToken) throw err;
    }
  }

  for (const [sessionId, userId] of sessions) {
    await revokeSession(sessionId, 'LOGOUT');
    const ctx = await getAdminContext(userId);
    await tryWriteAuditLog({ adminUserId: ctx ? ctx.adminUserId : null, action: 'ADMIN_LOGOUT', targetType: 'user', targetId: userId, req });
  }
  return { sessionsEnded: sessions.size };
};

const me = async (auth, admin) => adminView(await findUserById(auth.userId), admin);

module.exports = { login, refresh, logout, me };
