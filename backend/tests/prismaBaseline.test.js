// Prisma baseline & deployment guard tests (isolated, non-database).
// Never creates or drops databases and never uses parabandhu_seva_test.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');
const guard = require('../scripts/lib/deployGuard');
const pm = require('../scripts/lib/prismaMigrations');

const BACKEND = path.resolve(__dirname, '..');
const INIT_SQL = path.join(BACKEND, 'prisma', 'migrations', '0_init', 'migration.sql');
const LOCK_FILE = path.join(BACKEND, 'prisma', 'migrations', 'migration_lock.toml');

describe('Baseline migration & deployment guard safety (non-database)', () => {
  test('0_init migration and MySQL lock file exist and contain no destructive SQL', () => {
    assert.ok(fs.existsSync(INIT_SQL), '0_init/migration.sql exists');
    assert.ok(fs.existsSync(LOCK_FILE), 'migration_lock.toml exists');
    assert.match(fs.readFileSync(LOCK_FILE, 'utf8'), /provider\s*=\s*"mysql"/);

    const sql = fs.readFileSync(INIT_SQL, 'utf8');
    for (const forbidden of [/\bDROP\b/i, /\bTRUNCATE\b/i, /\bDELETE\s+FROM\b/i, /\bCREATE\s+DATABASE\b/i, /\bUSE\s+/i]) {
      assert.doesNotMatch(sql, forbidden, `0_init must not contain ${forbidden}`);
    }
  });

  test('deployGuard allows only deploy, status, resolve --applied 0_init, and read-only diff', () => {
    assert.doesNotThrow(() => guard.assertAllowedCommand(['migrate', 'deploy']));
    assert.doesNotThrow(() => guard.assertAllowedCommand(['migrate', 'status']));
    assert.doesNotThrow(() => guard.assertAllowedCommand(['migrate', 'resolve', '--applied', '0_init']));
    assert.doesNotThrow(() => guard.assertAllowedCommand(['migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code']));

    for (const bad of [
      ['migrate', 'dev'],
      ['migrate', 'reset'],
      ['db', 'push'],
      ['db', 'execute'],
    ]) {
      assert.throws(() => guard.assertAllowedCommand(bad), /refused|allowed/i);
    }
  });

  test('deployGuard requires explicit matching confirmation and rejects unexpected database names', () => {
    const validUrl = 'mysql://root@localhost:3306/parabandhu_seva';
    assert.doesNotThrow(() =>
      guard.assertDeployInvocation(['migrate', 'status'], {
        PRISMA_DEPLOY_DATABASE_URL: validUrl,
        PRISMA_DEPLOY_CONFIRM: 'parabandhu_seva',
      })
    );

    assert.throws(
      () =>
        guard.assertDeployInvocation(['migrate', 'status'], {
          PRISMA_DEPLOY_DATABASE_URL: validUrl,
          PRISMA_DEPLOY_CONFIRM: 'wrong_name',
        }),
      /confirm/i
    );

    for (const badDb of ['parabandhu', 'parabandhu_seva_backup', 'mysql', 'test_parabandhu']) {
      assert.throws(
        () =>
          guard.assertDeployInvocation(['migrate', 'status'], {
            PRISMA_DEPLOY_DATABASE_URL: `mysql://root@localhost:3306/${badDb}`,
            PRISMA_DEPLOY_CONFIRM: badDb,
          }),
        /refus/i
      );
    }
  });

  test('prisma.deploy.config.js refuses migrate dev, migrate reset, and db push before connecting', () => {
    const CLI = require.resolve('prisma/build/index.js', { paths: [BACKEND] });
    for (const cmd of [['migrate', 'dev'], ['migrate', 'reset'], ['db', 'push']]) {
      const r = spawnSync(process.execPath, [CLI, ...cmd, '--config', 'prisma.deploy.config.js'], {
        cwd: BACKEND,
        encoding: 'utf8',
        env: {
          ...process.env,
          PRISMA_DEPLOY_DATABASE_URL: 'mysql://root@localhost:3306/parabandhu_seva',
          PRISMA_DEPLOY_CONFIRM: 'parabandhu_seva',
          NO_COLOR: '1',
        },
      });
      assert.notEqual(r.status, 0, `${cmd.join(' ')} must be refused`);
    }
  });

  test('scripts/prisma-deploy.js refuses running without explicit target URL and confirmation', () => {
    const r = spawnSync(process.execPath, [path.join('scripts', 'prisma-deploy.js'), 'migrate', 'status'], {
      cwd: BACKEND,
      encoding: 'utf8',
    });
    assert.notEqual(r.status, 0);
  });

  test('listMigrationDirs finds 0_init and feature migrations in order', () => {
    const dirs = pm.listMigrationDirs(pm.DEFAULT_MIGRATIONS_DIR);
    assert.equal(dirs[0], '0_init');
    assert.ok(dirs.includes('20261212182000_add_service_catalog'));
  });
});
