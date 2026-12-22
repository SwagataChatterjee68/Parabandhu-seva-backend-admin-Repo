// Builds a fresh, isolated TEST database (decision D6):
//   1. DROP + CREATE the test database (name must end in "_test" - safety guard)
//   2. Apply every Prisma migration in prisma/migrations with `prisma migrate deploy`
//      (0_init = schema.sql + legacy migrations 001 and 002, proven identical, plus any
//      later reviewed migrations). This is the same history the main database follows.
//
// It never touches the real parabandhu_seva database.
//   npm run test:db
//
// SINGLE-DATABASE POLICY (Phase 6.2): a separate test database is no longer permitted,
// and the main database must never be dropped or rebuilt. run() therefore refuses
// immediately, before connecting to the server. `npm test` (which starts with
// `npm run test:db`) stops here with this message instead of touching any database.
const path = require('path');
const { spawnSync } = require('child_process');
const mysql = require('mysql2/promise');
const config = require('../src/config/env');
const { refuseOtherDatabase } = require('../src/config/databasePolicy');

const TEST_DB = process.env.TEST_DB_NAME || `${config.db.database.replace(/_test$/, '')}_test`;
const BACKEND = path.resolve(__dirname, '..');
const CLI = require.resolve('prisma/build/index.js', { paths: [BACKEND] });

const run = async ({ log = console.log } = {}) => {
  refuseOtherDatabase(TEST_DB, 'create and rebuild the test');
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    charset: 'utf8mb4',
  });
  try {
    log(`[test-db] Recreating ${TEST_DB}`);
    await conn.query(`DROP DATABASE IF EXISTS \`${TEST_DB}\``);
    await conn.query(`CREATE DATABASE \`${TEST_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally {
    await conn.end();
  }
  // prisma.config.js forces a *_test name; DB_NAME selects exactly this database.
  const r = spawnSync(process.execPath, [CLI, 'migrate', 'deploy'], {
    cwd: BACKEND,
    encoding: 'utf8',
    env: { ...process.env, DB_NAME: TEST_DB, PRISMA_HIDE_UPDATE_MESSAGE: '1', NO_COLOR: '1' },
  });
  if (r.status !== 0) {
    throw new Error(`prisma migrate deploy failed for ${TEST_DB}:\n${r.stdout || ''}${r.stderr || ''}`);
  }
  const applied = (r.stdout.match(/└─ (\S+)\//g) || []).map((m) => m.slice(3, -1));
  log(`[test-db] Applied Prisma migrations: ${applied.join(', ') || '(none)'}`);
  log(`[test-db] Ready: ${TEST_DB}`);
  return TEST_DB;
};

if (require.main === module) {
  run()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`[test-db] Failed: ${err.code || ''} ${err.message}`);
      process.exit(1);
    });
}

module.exports = { run, TEST_DB };
