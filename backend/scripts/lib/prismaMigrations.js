// Helpers for the Prisma migrations folder (prisma/migrations) and _prisma_migrations.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const BACKEND = path.resolve(__dirname, '..', '..');
const DEFAULT_MIGRATIONS_DIR = path.join(BACKEND, 'prisma', 'migrations');
const DEFAULT_SCHEMA_FILE = path.join(BACKEND, 'prisma', 'schema.prisma');
const REVIEW_MARKER = '-- REVIEW REQUIRED';

// Migration folder names in apply order (Prisma sorts them by name).
const listMigrationDirs = (dir = DEFAULT_MIGRATIONS_DIR) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'migration.sql')))
      .map((e) => e.name)
      .sort()
    : [];

// Prisma records the SHA-256 of migration.sql as its checksum.
const migrationChecksum = (dir, name) =>
  crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, name, 'migration.sql'))).digest('hex');

const needsReview = (dir, name) => fs.readFileSync(path.join(dir, name, 'migration.sql'), 'utf8').includes(REVIEW_MARKER);

// Copies the lock file and the named migrations into a temporary folder (to deploy a subset).
const copySubset = (dir, names) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pbs-migrations-'));
  fs.copyFileSync(path.join(dir, 'migration_lock.toml'), path.join(tmp, 'migration_lock.toml'));
  for (const n of names) {
    fs.mkdirSync(path.join(tmp, n));
    fs.copyFileSync(path.join(dir, n, 'migration.sql'), path.join(tmp, n, 'migration.sql'));
  }
  return tmp;
};

// Compares the folder with the _prisma_migrations rows of a database.
// rows: [{ migration_name, checksum, finished_at, rolled_back_at }]
const migrationState = (dir, rows) => {
  const local = listMigrationDirs(dir);
  const applied = [];
  const failed = [];
  const modified = [];
  const unknown = [];
  for (const r of rows) {
    if (r.rolled_back_at) continue;
    if (!r.finished_at) { failed.push(r.migration_name); continue; }
    if (!local.includes(r.migration_name)) { unknown.push(r.migration_name); continue; }
    applied.push(r.migration_name);
    if (migrationChecksum(dir, r.migration_name) !== r.checksum) modified.push(r.migration_name);
  }
  const pending = local.filter((n) => !applied.includes(n) && !failed.includes(n));
  return { local, applied: [...new Set(applied)].sort(), pending, failed, modified, unknown, consistent: !failed.length && !modified.length && !unknown.length };
};

module.exports = {
  BACKEND,
  DEFAULT_MIGRATIONS_DIR,
  DEFAULT_SCHEMA_FILE,
  REVIEW_MARKER,
  listMigrationDirs,
  migrationChecksum,
  needsReview,
  copySubset,
  migrationState,
};
