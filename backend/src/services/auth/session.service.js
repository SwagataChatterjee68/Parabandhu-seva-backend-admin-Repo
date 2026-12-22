// Login sessions (table: auth_sessions, migration 001).
// One row per login (per device). The refresh token is stored only as a SHA-256 hash.
const crypto = require('crypto');
const config = require('../../config/env');
const { pool, query, withTransaction } = require('../../config/database');
const { generateRefreshToken, hashToken, signAccessToken } = require('../../utils/tokens');
const { clientIp, userAgent } = require('../../utils/requestContext');
const ApiError = require('../../utils/ApiError');

const SESSION_TYPE = { APP: 'APP', ADMIN: 'ADMIN' };

const audienceFor = (type) => (type === SESSION_TYPE.ADMIN ? config.auth.adminAudience : config.auth.appAudience);

const refreshTtlMs = (type) =>
  type === SESSION_TYPE.ADMIN ? config.auth.adminRefreshTtlHours * 3600 * 1000 : config.auth.appRefreshTtlDays * 86400 * 1000;

const buildTokens = ({ userPublicId, sessionPublicId, type, refreshToken, refreshExpiresAt }) => ({
  tokenType: 'Bearer',
  accessToken: signAccessToken({ userPublicId, sessionPublicId, audience: audienceFor(type) }),
  accessTokenExpiresIn: config.auth.accessTokenTtlSeconds,
  refreshToken,
  refreshTokenExpiresAt: new Date(refreshExpiresAt).toISOString(),
});

// executor: the pool, or a transaction connection.
const createSession = async ({ executor = pool, userId, userPublicId, type, req }) => {
  const sessionPublicId = crypto.randomUUID();
  const refreshToken = generateRefreshToken();
  const refreshExpiresAt = new Date(Date.now() + refreshTtlMs(type));
  await executor.execute(
    `INSERT INTO auth_sessions (public_id, user_id, session_type, refresh_token_hash, user_agent, ip_address, expires_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))`,
    [sessionPublicId, userId, type, hashToken(refreshToken), userAgent(req), clientIp(req), refreshExpiresAt]
  );
  return {
    sessionPublicId,
    tokens: buildTokens({ userPublicId, sessionPublicId, type, refreshToken, refreshExpiresAt }),
  };
};

// Used by the authentication middleware on every protected request.
const findActiveSession = async (sessionPublicId) => {
  const rows = await query(
    `SELECT s.id AS session_id, s.public_id AS session_public_id, s.session_type,
            u.id AS user_id, u.public_id AS user_public_id, u.status AS user_status
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.public_id = ? AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP(3)
      LIMIT 1`,
    [sessionPublicId]
  );
  return rows[0] || null;
};

// Live session for a CURRENT refresh token (used by cookie-based admin logout).
const findSessionByRefreshToken = async (refreshToken, type) => {
  const rows = await query(
    `SELECT id AS session_id, user_id FROM auth_sessions
      WHERE refresh_token_hash = ? AND session_type = ? AND revoked_at IS NULL
      LIMIT 1`,
    [hashToken(refreshToken), type]
  );
  return rows[0] || null;
};

const revokeSession = async (sessionId, reason, executor = pool) => {
  await executor.execute(
    'UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP(3), revoke_reason = ? WHERE id = ? AND revoked_at IS NULL',
    [reason, sessionId]
  );
};

// type: 'APP' | 'ADMIN' | null (all). exceptSessionId keeps the current session.
const revokeAllSessions = async ({ userId, type = null, exceptSessionId = null, reason, executor = pool }) => {
  const [result] = await executor.execute(
    `UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP(3), revoke_reason = ?
      WHERE user_id = ? AND revoked_at IS NULL
        AND (? IS NULL OR session_type = ?)
        AND (? IS NULL OR id <> ?)`,
    [reason, userId, type, type, exceptSessionId, exceptSessionId]
  );
  return result.affectedRows;
};

// Exchanges a refresh token for a new access token + a NEW refresh token (rotation).
// Presenting an old, already-rotated refresh token is treated as theft:
// the whole session is revoked.
const rotateSession = async ({ refreshToken, type, req }) => {
  const oldHash = hashToken(refreshToken);
  const outcome = await withTransaction(async (conn) => {
    const [rows] = await conn.execute(
      `SELECT s.id, s.public_id, s.user_id, s.session_type, s.expires_at, s.revoked_at,
              (s.expires_at > CURRENT_TIMESTAMP(3)) AS is_live,
              u.public_id AS user_public_id, u.status AS user_status
         FROM auth_sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.refresh_token_hash = ?
        FOR UPDATE`,
      [oldHash]
    );
    const s = rows[0];
    if (!s) {
      const [reused] = await conn.execute(
        'SELECT id FROM auth_sessions WHERE previous_token_hash = ? AND revoked_at IS NULL FOR UPDATE',
        [oldHash]
      );
      if (reused[0]) {
        await revokeSession(reused[0].id, 'REFRESH_TOKEN_REUSE', conn);
        return { error: 'REUSED' };
      }
      return { error: 'INVALID' };
    }
    if (s.session_type !== type) return { error: 'INVALID' };
    if (s.revoked_at || !Number(s.is_live)) return { error: 'EXPIRED' };
    if (s.user_status !== 'ACTIVE') {
      await revokeSession(s.id, `ACCOUNT_${s.user_status}`, conn);
      return { error: 'ACCOUNT', status: s.user_status };
    }
    const newToken = generateRefreshToken();
    await conn.execute(
      `UPDATE auth_sessions
          SET refresh_token_hash = ?, previous_token_hash = ?, last_used_at = CURRENT_TIMESTAMP(3), ip_address = ?, user_agent = ?
        WHERE id = ?`,
      [hashToken(newToken), oldHash, clientIp(req), userAgent(req), s.id]
    );
    return { session: s, newToken };
  });

  if (outcome.error === 'REUSED') {
    throw new ApiError(401, 'This refresh token was already used. The session has been ended for safety; please log in again.', undefined, 'REFRESH_TOKEN_REUSED');
  }
  if (outcome.error === 'INVALID') throw new ApiError(401, 'Invalid refresh token', undefined, 'INVALID_REFRESH_TOKEN');
  if (outcome.error === 'EXPIRED') throw new ApiError(401, 'Session has expired. Please log in again.', undefined, 'SESSION_EXPIRED');
  if (outcome.error === 'ACCOUNT') throw accountStatusError(outcome.status);

  const { session, newToken } = outcome;
  return {
    sessionId: session.id,
    sessionPublicId: session.public_id,
    userId: session.user_id,
    userPublicId: session.user_public_id,
    tokens: buildTokens({
      userPublicId: session.user_public_id,
      sessionPublicId: session.public_id,
      type,
      refreshToken: newToken,
      refreshExpiresAt: session.expires_at,
    }),
  };
};

// Consistent errors for accounts that are not ACTIVE.
const accountStatusError = (status) => {
  if (status === 'SUSPENDED') return new ApiError(403, 'This account is suspended. Please contact support.', undefined, 'ACCOUNT_SUSPENDED');
  if (status === 'PENDING') return new ApiError(403, 'This account is not active yet.', undefined, 'ACCOUNT_PENDING');
  return new ApiError(401, 'Session has ended. Please log in again.', undefined, 'ACCOUNT_INACTIVE');
};

module.exports = {
  SESSION_TYPE,
  audienceFor,
  createSession,
  findActiveSession,
  findSessionByRefreshToken,
  revokeSession,
  revokeAllSessions,
  rotateSession,
  accountStatusError,
};
