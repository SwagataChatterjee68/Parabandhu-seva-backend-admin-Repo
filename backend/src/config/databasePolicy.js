// Single-database policy (Phase 6.2, decided by the project owner).
//
//   * The ONLY permitted database is `parabandhu_seva`.
//   * No other database (test, temporary, shadow, restore-check, rehearsal) may be
//     created, used or dropped by the application, the Prisma CLI, scripts or tests.
//   * Automated tests (NODE_ENV=test) may not access the database at all: the only
//     database holds real data, and the tests create and delete accounts.
//
// Every check here fails closed with a clear message, before any connection is made.
// Messages name settings only; they never contain passwords or connection strings.

const MAIN_DATABASE = 'parabandhu_seva';

class DatabasePolicyError extends Error {
  constructor(message) {
    super(`[database-policy] ${message}`);
    this.name = 'DatabasePolicyError';
    this.code = 'DATABASE_POLICY';
  }
}

// DB_NAME (or any other source) must be exactly `parabandhu_seva`. No fallback.
const assertMainDatabaseName = (name, source = 'DB_NAME') => {
  if (name === undefined || name === null || String(name).trim() === '') {
    throw new DatabasePolicyError(`${source} is not set. Set ${source}=${MAIN_DATABASE} in backend/.env (the only permitted database).`);
  }
  if (name !== MAIN_DATABASE) {
    throw new DatabasePolicyError(`${source} is "${name}", but the only permitted database is "${MAIN_DATABASE}".`);
  }
  return name;
};

const isTestRun = () => process.env.NODE_ENV === 'test';

// Called before the API's mysql2 pool or Prisma Client touches the database.
const assertDatabaseAccessAllowed = () => {
  if (isTestRun()) {
    throw new DatabasePolicyError(
      `automated tests (NODE_ENV=test) may not access the database. The only database is "${MAIN_DATABASE}" and holds real data; ` +
        'tests that need a database cannot run under the single-database policy.'
    );
  }
};

// Every helper that would CREATE or DROP a database calls this. Always refuses.
const refuseOtherDatabase = (name, purpose = 'use') => {
  throw new DatabasePolicyError(
    `refusing to ${purpose} database "${name}". Creating, using or dropping any database other than "${MAIN_DATABASE}" is not permitted.`
  );
};

module.exports = {
  MAIN_DATABASE,
  DatabasePolicyError,
  assertMainDatabaseName,
  assertDatabaseAccessAllowed,
  refuseOtherDatabase,
  isTestRun,
};
