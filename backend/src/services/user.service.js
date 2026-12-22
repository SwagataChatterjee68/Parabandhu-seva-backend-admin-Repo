// The signed-in user's own account. Every query is scoped to the caller's user id
// (taken from the verified session, never from the request), so one user can
// never read or change another user's account.
const { query, withTransaction } = require('../config/database');
const ApiError = require('../utils/ApiError');
const { hashPassword, verifyPassword } = require('../utils/password');
const { revokeAllSessions } = require('./auth/session.service');
const { getUserRoleState } = require('./role.service');

// The ONLY user fields ever returned to clients (no password_hash, no internal id).
const toPublicUser = (u) => ({
  id: u.public_id,
  fullName: u.full_name,
  email: u.email,
  phone: u.phone,
  avatarUrl: u.avatar_url,
  status: u.status,
  emailVerified: Boolean(u.email_verified_at),
  phoneVerified: Boolean(u.phone_verified_at),
  lastLoginAt: u.last_login_at,
  createdAt: u.created_at,
});

const PUBLIC_USER_COLUMNS =
  'id, public_id, full_name, email, phone, avatar_url, status, email_verified_at, phone_verified_at, last_login_at, created_at';

const findUserById = async (userId) => {
  const rows = await query(`SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE id = ?`, [userId]);
  return rows[0] || null;
};

const getMe = async (userId) => {
  const user = await findUserById(userId);
  if (!user) throw new ApiError(404, 'User not found', undefined, 'USER_NOT_FOUND');
  const [profile] = await query(
    'SELECT date_of_birth, gender, bio, preferred_language FROM user_profiles WHERE user_id = ?',
    [userId]
  );
  const { roles, activeRoles } = await getUserRoleState(userId);
  return {
    user: toPublicUser(user),
    profile: {
      dateOfBirth: profile ? profile.date_of_birth : null,
      gender: profile ? profile.gender : null,
      bio: profile ? profile.bio : null,
      preferredLanguage: profile ? profile.preferred_language : 'en',
    },
    roles,
    activeRoles,
  };
};

// Allowed fields only (validated by updateMeBody); mapped to columns here.
const USER_COLUMNS = { fullName: 'full_name', avatarUrl: 'avatar_url' };
const PROFILE_COLUMNS = { dateOfBirth: 'date_of_birth', gender: 'gender', bio: 'bio', preferredLanguage: 'preferred_language' };

const updateMe = async (userId, data) => {
  const userSets = Object.entries(USER_COLUMNS).filter(([k]) => data[k] !== undefined);
  const profileSets = Object.entries(PROFILE_COLUMNS).filter(([k]) => data[k] !== undefined);
  if (data.fullName === null) throw new ApiError(400, 'Validation failed', [{ field: 'fullName', message: 'Full name cannot be empty' }], 'VALIDATION_ERROR');

  await withTransaction(async (conn) => {
    if (userSets.length) {
      await conn.execute(
        `UPDATE users SET ${userSets.map(([, col]) => `${col} = ?`).join(', ')} WHERE id = ?`,
        [...userSets.map(([k]) => data[k]), userId]
      );
    }
    if (profileSets.length) {
      const cols = profileSets.map(([, col]) => col);
      await conn.execute(
        `INSERT INTO user_profiles (user_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})
         ON DUPLICATE KEY UPDATE ${cols.map((c) => `${c} = VALUES(${c})`).join(', ')}`,
        [userId, ...profileSets.map(([k]) => data[k])]
      );
    }
  });
  return getMe(userId);
};

// Changes the password and signs out every OTHER session of this user.
const changePassword = async (userId, currentSessionId, { currentPassword, newPassword }) => {
  const [row] = await query('SELECT password_hash FROM users WHERE id = ?', [userId]);
  if (row && !row.password_hash) {
    throw new ApiError(400, 'This account signs in with Google and has no password to change.', undefined, 'PASSWORD_NOT_SET');
  }
  if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
    throw new ApiError(400, 'Current password is incorrect', undefined, 'INVALID_CURRENT_PASSWORD');
  }
  const newHash = await hashPassword(newPassword);
  let revoked = 0;
  await withTransaction(async (conn) => {
    await conn.execute('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, userId]);
    revoked = await revokeAllSessions({ userId, exceptSessionId: currentSessionId, reason: 'PASSWORD_CHANGED', executor: conn });
  });
  return { otherSessionsRevoked: revoked };
};

module.exports = { toPublicUser, PUBLIC_USER_COLUMNS, findUserById, getMe, updateMe, changePassword };
