// Static, non-destructive migration safety check for prisma/migrations and schema.prisma.
//
//   npm run prisma:migration:check                     (all migrations must be reviewed)
//   npm run prisma:migration:check -- --draft          (allow "-- REVIEW REQUIRED" while reviewing)
//   npm run prisma:migration:check -- --allow-removals (accept reported destructive SQL)
//
// Never creates or drops databases and never writes to `parabandhu_seva`.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const config = require('../src/config/env');
const pm = require('./lib/prismaMigrations');
const { annotationFeatures } = require('./lib/schemaAnnotations');

const BACKEND = pm.BACKEND;
const CLI = require.resolve('prisma/build/index.js', { paths: [BACKEND] });

const DESTRUCTIVE_SQL = [
  { label: 'DROP DATABASE', pattern: /\bDROP\s+DATABASE\b/i },
  { label: 'DROP TABLE', pattern: /\bDROP\s+TABLE\b/i },
  { label: 'TRUNCATE TABLE', pattern: /\bTRUNCATE\s+(?:TABLE\s+)?/i },
  { label: 'DELETE FROM', pattern: /\bDELETE\s+FROM\b/i },
];

const stripComments = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');

const check = async ({ draft = false, allowRemovals = false, log = console.log } = {}) => {
  const migrationsDir = process.env.PRISMA_MIGRATIONS_PATH ? path.resolve(process.env.PRISMA_MIGRATIONS_PATH) : pm.DEFAULT_MIGRATIONS_DIR;
  const schemaFile = process.env.PRISMA_SCHEMA_PATH ? path.resolve(process.env.PRISMA_SCHEMA_PATH) : pm.DEFAULT_SCHEMA_FILE;

  if (config.db.database !== 'parabandhu_seva') {
    throw new Error(`refusing database "${config.db.database}" - only "parabandhu_seva" is allowed`);
  }

  const problems = [];
  const all = pm.listMigrationDirs(migrationsDir);
  log(`[migration:check] Target database: ${config.db.database}; migrations found: ${all.length}`);

  const unreviewed = all.filter((n) => pm.needsReview(migrationsDir, n));
  if (unreviewed.length && !draft) {
    problems.push(`not reviewed (contains "${pm.REVIEW_MARKER}"): ${unreviewed.join(', ')}`);
  }

  for (const name of all) {
    const sqlPath = path.join(migrationsDir, name, 'migration.sql');
    if (!fs.existsSync(sqlPath)) {
      problems.push(`missing migration.sql in ${name}`);
      continue;
    }
    const sql = stripComments(fs.readFileSync(sqlPath, 'utf8'));
    if (!allowRemovals) {
      for (const rule of DESTRUCTIVE_SQL) {
        if (rule.pattern.test(sql)) {
          problems.push(`destructive statement (${rule.label}) in ${name}`);
        }
      }
    }
  }

  const val = spawnSync(process.execPath, [CLI, 'validate', '--schema', schemaFile], {
    cwd: BACKEND,
    encoding: 'utf8',
    env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1', NO_COLOR: '1' },
  });
  if (val.status !== 0) {
    problems.push(`prisma validate failed:\n${val.stdout || ''}${val.stderr || ''}`);
  } else {
    log('[migration:check] prisma validate: OK');
  }

  const annotations = annotationFeatures(fs.readFileSync(schemaFile, 'utf8'));
  log(`[migration:check] schema annotations: CHECK ${annotations.checks.length}, ON UPDATE ${annotations.onUpdate.length}, JSON_VALID ${annotations.json.length}`);

  problems.forEach((p) => log(`[migration:check] PROBLEM: ${p}`));
  log(problems.length ? '[migration:check] FAILED' : '[migration:check] OK');
  return { ok: !problems.length, problems, migrations: all };
};

if (require.main === module) {
  check({ draft: process.argv.includes('--draft'), allowRemovals: process.argv.includes('--allow-removals') })
    .then((r) => process.exit(r.ok ? 0 : 1))
    .catch((err) => {
      console.error(`[migration:check] Failed: ${err.message}`);
      process.exit(1);
    });
}

module.exports = { check };
