// MUST be required first in every test file (before any src/ module).
// Sets fast, test-only settings. Real secrets from backend/.env are never needed.
//
// SINGLE-DATABASE POLICY (Phase 6.2): the only permitted database is parabandhu_seva,
// and it holds real data. Tests therefore get NO database access at all:
//   * NODE_ENV=test makes src/config/database.js and src/config/prisma.js refuse every
//     connection (src/config/databasePolicy.js);
//   * below, the mysql2 driver's createConnection is replaced so a test file cannot
//     open a direct connection either (e.g. to create a database). createPool is left
//     alone because src/config/database.js creates its (blocked) pool at load time.
// Tests that need the database fail with a "[database-policy]" error instead of
// writing anywhere. There is no separate test database any more.
process.env.NODE_ENV = 'test';
process.env.DB_NAME = 'parabandhu_seva'; // the only accepted name; never connected to from tests
delete process.env.TEST_DB_NAME;

{
  const { assertDatabaseAccessAllowed } = require('../../src/config/databasePolicy');
  const refuse = () => {
    assertDatabaseAccessAllowed(); // always throws while NODE_ENV=test
    throw new Error('[database-policy] database access refused during tests');
  };
  for (const driver of [require('mysql2'), require('mysql2/promise')]) {
    driver.createConnection = refuse;
  }
}
process.env.JWT_ACCESS_SECRET = 'test-only-jwt-secret-not-used-anywhere-else-0123456789abcdef';
process.env.BCRYPT_ROUNDS = process.env.BCRYPT_ROUNDS || '4'; // fast hashing in tests only
process.env.REDIS_URL = '';
// Never use real Firebase credentials from backend/.env: Google Login tests stub the
// verification (src/config/firebase.js setTestOverride) or use throwaway local keys.
for (const key of ['FIREBASE_PROJECT_ID', 'FIREBASE_SERVICE_ACCOUNT_PATH', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY']) {
  process.env[key] = '';
}

// Generous limits by default; tests/rateLimit.test.js sets its own low values first.
const defaults = {
  RATE_LIMIT_GLOBAL_MAX: '100000',
  RATE_LIMIT_LOGIN_MAX: '100000',
  RATE_LIMIT_LOGIN_ACCOUNT_MAX: '100000',
  RATE_LIMIT_LOGIN_IP_MAX: '100000',
  RATE_LIMIT_ADMIN_LOGIN_MAX: '100000',
  RATE_LIMIT_ADMIN_LOGIN_ACCOUNT_MAX: '100000',
  RATE_LIMIT_ADMIN_LOGIN_IP_MAX: '100000',
  RATE_LIMIT_REGISTER_MAX: '100000',
  RATE_LIMIT_REFRESH_MAX: '100000',
  RATE_LIMIT_GOOGLE_LOGIN_MAX: '100000',
  RATE_LIMIT_ADMIN_API_MAX: '100000',
  RATE_LIMIT_DISCOVERY_MAX: '100000',
  RATE_LIMIT_AVAILABILITY_READ_MAX: '100000',
  RATE_LIMIT_AVAILABILITY_WRITE_MAX: '100000',
  RATE_LIMIT_HEARTBEAT_MAX: '100000',
};
for (const [key, value] of Object.entries(defaults)) {
  if (process.env[key] === undefined) process.env[key] = value;
}
