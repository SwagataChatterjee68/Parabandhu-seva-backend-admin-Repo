// Identity provider: email + password (the only provider enabled today).
//
// Every identity provider answers ONE question - "which existing user is this?" -
// and returns { userId } or null. It never decides roles, permissions or account
// status; that is done by the shared auth services using MariaDB, so other
// providers (e.g. Firebase Phone Auth) can be added later without changing them.
const { query } = require('../../../config/database');
const { verifyPassword, burnPasswordCheck } = require('../../../utils/password');

const authenticate = async ({ email, password }) => {
  const rows = await query('SELECT id, password_hash FROM users WHERE email = ? LIMIT 1', [email]);
  const user = rows[0];
  // Unknown email, or an account without a password (Google-only sign-in): never a match.
  // Both run one bcrypt comparison, so the response time reveals neither case.
  if (!user || !user.password_hash) {
    await burnPasswordCheck(password);
    return null;
  }
  const ok = await verifyPassword(password, user.password_hash);
  return ok ? { userId: user.id } : null;
};

module.exports = { name: 'password', authenticate };
