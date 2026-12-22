// Helpers shared by the database scripts (migrate, setup-test-db).
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');
const SCHEMA_FILE = path.join(ROOT, 'database', 'schema.sql');
const MIGRATIONS_DIR = path.join(ROOT, 'database', 'migrations');

// Migration files run in name order: 001_..., 002_..., etc.
const listMigrations = () =>
  fs.existsSync(MIGRATIONS_DIR)
    ? fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^\d+_.+\.sql$/.test(f)).sort()
    : [];

// schema.sql begins with "CREATE DATABASE ... parabandhu_seva; USE parabandhu_seva;".
// When loading it into the TEST database those two statements must be removed,
// otherwise the script would switch to (and change) the real database.
const schemaSqlForOtherDatabase = () => {
  const sql = fs.readFileSync(SCHEMA_FILE, 'utf8');
  const cleaned = sql
    .split(/\r?\n/)
    .filter((line) => !/^\s*CREATE\s+DATABASE\b/i.test(line) && !/^\s*USE\s+/i.test(line))
    .join('\n');
  if (/^\s*(CREATE\s+DATABASE|USE)\b/im.test(cleaned)) {
    throw new Error('schema.sql still contains CREATE DATABASE / USE after cleaning - refusing to continue');
  }
  return cleaned;
};

module.exports = { ROOT, SCHEMA_FILE, MIGRATIONS_DIR, listMigrations, schemaSqlForOtherDatabase };
