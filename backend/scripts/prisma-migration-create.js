// DEVELOPMENT ONLY: drafts a new Prisma migration from the changes in schema.prisma.
//
//   npm run prisma:migration:create -- <name>        e.g. add_user_nickname
//
// 1. Uses prisma.config.js, which targets ONLY `parabandhu_seva`.
// 2. Asks Prisma for the SQL that turns `parabandhu_seva` into schema.prisma
//    (`prisma migrate diff --from-config-datasource --to-schema ... --script`; read-only).
// 3. Writes prisma/migrations/<timestamp>_<name>/migration.sql, starting with a
//    "-- REVIEW REQUIRED" header and automated MariaDB warnings. Nothing is applied.
// Never uses `prisma migrate dev` (it needs a shadow database and can reset data).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const config = require('../src/config/env');
const pm = require('./lib/prismaMigrations');
const { reviewWarnings } = require('./lib/migrationReview');

const BACKEND = pm.BACKEND;
const CLI = require.resolve('prisma/build/index.js', { paths: [BACKEND] });
const migrationsDir = process.env.PRISMA_MIGRATIONS_PATH ? path.resolve(process.env.PRISMA_MIGRATIONS_PATH) : pm.DEFAULT_MIGRATIONS_DIR;
const schemaFile = process.env.PRISMA_SCHEMA_PATH ? path.resolve(process.env.PRISMA_SCHEMA_PATH) : pm.DEFAULT_SCHEMA_FILE;
const referenceDb = config.db.database;

const prisma = (args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: BACKEND,
    encoding: 'utf8',
    env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1', NO_COLOR: '1' },
  });
  return { status: r.status, stdout: r.stdout || '', out: `${r.stdout || ''}${r.stderr || ''}` };
};

const timestamp = (d = new Date()) => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);

const create = (name, { log = console.log, now = new Date() } = {}) => {
  if (referenceDb !== 'parabandhu_seva') {
    throw new Error(`refusing database "${referenceDb}" - only "parabandhu_seva" is allowed`);
  }
  if (!/^[a-z][a-z0-9_]{2,60}$/.test(name || '')) throw new Error('give a migration name in snake_case, e.g. add_user_nickname');
  const status = prisma(['migrate', 'status']);
  if (status.status !== 0) {
    throw new Error(`${referenceDb} is not up to date with prisma/migrations.\n${status.out}`);
  }
  const diff = prisma(['migrate', 'diff', '--from-config-datasource', '--to-schema', schemaFile, '--script']);
  if (diff.status !== 0) throw new Error(`prisma migrate diff failed:\n${diff.out}`);
  const sql = diff.stdout.trim();
  if (!sql || /This is an empty migration/.test(sql)) throw new Error('schema.prisma has no changes compared with parabandhu_seva: nothing to create');

  const warnings = reviewWarnings(sql, fs.readFileSync(schemaFile, 'utf8'));
  const folder = `${timestamp(now)}_${name}`;
  const header = [
    `${pm.REVIEW_MARKER}: ${folder} (draft generated from schema.prisma by scripts/prisma-migration-create.js)`,
    '-- Delete the line above ONLY after a person has reviewed every statement. Checklist:',
    '--   * Prisma cannot see CHECK constraints, ON UPDATE CURRENT_TIMESTAMP or JSON_VALID checks.',
    '--     A MODIFY / CHANGE of a column removes them unless the statement restates them.',
    '--   * Every DROP loses data or a database rule. Prefer additive changes.',
    '--   * New tables: ENGINE=InnoDB, DEFAULT CHARSET utf8mb4, COLLATE utf8mb4_unicode_ci.',
    '--   * New JSON columns: LONGTEXT + CHECK (json_valid(col)), and /// @json in schema.prisma.',
    '--   * Keep the /// @check / @onUpdate / @json annotations in schema.prisma in step.',
    '--   * Existing mysql2 queries must keep working (names, types, NULL rules).',
    '--   * Then run: npm run prisma:migration:check',
    warnings.length ? '-- Automated warnings for this draft:' : '-- Automated warnings for this draft: none',
    ...warnings.map((w) => `--   WARNING: ${w}`),
  ];
  const dir = path.join(migrationsDir, folder);
  if (fs.existsSync(dir)) throw new Error(`${folder} already exists`);
  fs.mkdirSync(dir);
  const file = path.join(dir, 'migration.sql');
  fs.writeFileSync(file, `${header.join('\n')}\n\n${sql}\n`);
  log(`[migration:create] Draft written: ${path.relative(BACKEND, file)}`);
  log(`[migration:create] Warnings: ${warnings.length}`);
  warnings.forEach((w) => log(`  WARNING: ${w}`));
  log('[migration:create] Nothing was applied. Review the SQL, remove the REVIEW REQUIRED line, then run: npm run prisma:migration:check');
  return { folder, file, warnings, sql };
};

if (require.main === module) {
  try {
    create(process.argv[2]);
    process.exit(0);
  } catch (err) {
    console.error(`[migration:create] Failed: ${err.message}`);
    process.exit(1);
  }
}

module.exports = { create, timestamp };
