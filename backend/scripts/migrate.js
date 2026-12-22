// Applies the SQL files in database/migrations to the database named in DB_NAME.
//
// Versioned: each file runs ONCE per database. After a file succeeds, its name and
// a SHA-256 checksum are recorded in the schema_migrations table, and later runs
// skip it. Running the command again is therefore always safe.
//
// Databases migrated before this tracking existed have no schema_migrations table.
// On their first run every file is applied again, which is safe because each file
// is written to be re-runnable (001 uses CREATE TABLE IF NOT EXISTS; 002 uses
// IF [NOT] EXISTS clauses and a guarded backfill).
//
// Files in database/migrations/rollback are never run by this script.
//
//   npm run migrate              -> uses backend/.env (DB_NAME)
//   npm run migrate -- --dry-run -> only lists what would run (changes nothing)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const config = require('../src/config/env');
const { assertMainDatabaseName } = require('../src/config/databasePolicy');
const { MIGRATIONS_DIR, listMigrations } = require('./lib/sqlFiles');

const TRACKING_TABLE_SQL = `CREATE TABLE IF NOT EXISTS schema_migrations (
  name VARCHAR(190) NOT NULL PRIMARY KEY,
  checksum CHAR(64) NOT NULL,
  applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

const checksumOf = (sql) => crypto.createHash('sha256').update(sql).digest('hex');

// Returns Map(name -> checksum) of applied migrations, or an empty map if the
// tracking table does not exist yet.
const readApplied = async (conn, database) => {
  const [[exists]] = await conn.query(
    'SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?',
    [database, 'schema_migrations']
  );
  if (!Number(exists.n)) return new Map();
  const [rows] = await conn.query('SELECT name, checksum FROM schema_migrations');
  return new Map(rows.map((r) => [r.name, r.checksum]));
};

// Returns the names of the files applied during THIS run.
const run = async ({ database = config.db.database, dryRun = false, log = console.log } = {}) => {
  // Single-database policy: this frozen legacy runner may only target parabandhu_seva.
  assertMainDatabaseName(database, 'migrate target database');
  const files = listMigrations();
  log(`[migrate] Target database: ${database}`);
  log(`[migrate] Migrations found: ${files.length ? files.join(', ') : '(none)'}`);
  if (!files.length) return [];

  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database,
    multipleStatements: true, // only for trusted local .sql files, never for user input
    charset: 'utf8mb4',
  });
  const applied = [];
  try {
    const done = await readApplied(conn, database);
    const pending = [];
    for (const file of files) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      const checksum = checksumOf(sql);
      if (done.has(file)) {
        if (done.get(file) !== checksum) {
          log(`[migrate] WARNING: ${file} has changed since it was applied. It is NOT run again; put changes in a new migration.`);
        }
        continue;
      }
      pending.push({ file, sql, checksum });
    }
    log(`[migrate] Pending: ${pending.length ? pending.map((p) => p.file).join(', ') : '(none - database is up to date)'}`);
    if (dryRun) return [];

    await conn.query(TRACKING_TABLE_SQL);
    for (const { file, sql, checksum } of pending) {
      await conn.query(sql);
      await conn.query('INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)', [file, checksum]);
      applied.push(file);
      log(`[migrate] Applied ${file}`);
    }
  } finally {
    await conn.end();
  }
  return applied;
};

if (require.main === module) {
  run({ dryRun: process.argv.includes('--dry-run') })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`[migrate] Failed: ${err.code || ''} ${err.message}`);
      process.exit(1);
    });
}

module.exports = { run, checksumOf, TRACKING_TABLE_SQL };
