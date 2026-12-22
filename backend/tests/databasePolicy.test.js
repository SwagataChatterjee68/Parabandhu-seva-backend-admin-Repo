// Single-database policy (Phase 6.2). No test here connects to any database:
// every check proves that a refusal happens BEFORE a connection would be opened.
require('./helpers/setup');

const path = require('path');
const { spawnSync } = require('child_process');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');
const policy = require('../src/config/databasePolicy');
const { assertAllowedCliCommand } = require('../scripts/lib/prismaCliGuard');
const guard = require('../scripts/lib/deployGuard');

const BACKEND = path.resolve(__dirname, '..');
const CLI = require.resolve('prisma/build/index.js', { paths: [BACKEND] });
const POLICY = /database-policy/;

// Child processes get an unreachable database address (closed port 1 on loopback), so
// even if a guard failed, no command could reach the real server. Every assertion
// below requires the "[database-policy]" refusal, not a connection error.
const UNREACHABLE = { DB_HOST: '127.0.0.1', DB_PORT: '1' };
const node = (args, env = {}) =>
  spawnSync(process.execPath, args, {
    cwd: BACKEND,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1', ...UNREACHABLE, ...env },
  });

describe('database name', () => {
  test('only parabandhu_seva is accepted; missing or other names are refused', () => {
    assert.equal(policy.MAIN_DATABASE, 'parabandhu_seva');
    assert.equal(policy.assertMainDatabaseName('parabandhu_seva'), 'parabandhu_seva');
    for (const bad of [undefined, '', '  ', 'parabandhu_seva_test', 'parabandhu', 'mysql', 'PARABANDHU_SEVA']) {
      assert.throws(() => policy.assertMainDatabaseName(bad), POLICY, String(bad));
    }
  });

  test('src/config/env.js refuses a missing or different DB_NAME at load time (no fallback)', () => {
    const load = "require('./src/config/env')";
    const missing = node(['-e', load], { DB_NAME: '' });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /DB_NAME is not set/);
    const other = node(['-e', load], { DB_NAME: 'parabandhu_seva_test' });
    assert.notEqual(other.status, 0);
    assert.match(other.stderr, /only permitted database is "parabandhu_seva"/);
    const ok = node(['-e', `${load}; console.log('loaded')`], { DB_NAME: 'parabandhu_seva' });
    assert.equal(ok.status, 0, ok.stderr);
  });

  test('error messages never contain the database password', () => {
    const r = node(['-e', "require('./src/config/env')"], { DB_NAME: 'other_db', DB_PASSWORD: 'Secret-Marker-12345' });
    assert.doesNotMatch(`${r.stdout}${r.stderr}`, /Secret-Marker-12345/);
  });
});

describe('no database access during tests', () => {
  test('the mysql2 pool refuses every query without connecting', async () => {
    const db = require('../src/config/database');
    await assert.rejects(() => db.query('SELECT 1'), POLICY);
    await assert.rejects(() => db.queryText('SELECT 1'), POLICY);
    await assert.rejects(() => db.pool.execute('SELECT 1'), POLICY);
    await assert.rejects(() => db.getConnection(), POLICY);
    await assert.rejects(() => db.withTransaction(async () => 1), POLICY);
    await assert.rejects(() => db.checkConnection(), POLICY);
  });

  test('the Prisma Client is refused', () => {
    const { getPrisma } = require('../src/config/prisma');
    assert.throws(() => getPrisma(), POLICY);
  });

  test('direct mysql2 connections are refused', () => {
    assert.throws(() => require('mysql2/promise').createConnection({}), POLICY);
    assert.throws(() => require('mysql2').createConnection({}), POLICY);
  });
});

describe('no other database is created, used or dropped', () => {
  test('temporary-database helpers always refuse', async () => {
    const td = require('../scripts/lib/throwawayDatabase');
    const rc = require('../scripts/lib/restoreCompare');
    for (const fn of [td.createEmptyDatabase, td.dropDatabase, td.buildLegacyDatabase]) {
      await assert.rejects(() => fn('parabandhu_seva_test'), POLICY);
    }
    const fakeConn = { query: () => assert.fail('no SQL may be sent') };
    await assert.rejects(() => rc.createDatabase(fakeConn, 'x_test'), POLICY);
    await assert.rejects(() => rc.dropDatabase(fakeConn, 'x_test'), POLICY);
    await assert.rejects(() => rc.restoreInto(fakeConn, 'x_restorecheck_test', 'SELECT 1'), POLICY);
  });

  test('npm run test:db refuses before connecting', () => {
    const r = node(['scripts/setup-test-db.js']);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /refusing to create and rebuild the test database "parabandhu_seva_test"/);
  });

  test('the legacy SQL runner accepts only parabandhu_seva as target', async () => {
    const migrate = require('../scripts/migrate');
    await assert.rejects(() => migrate.run({ database: 'parabandhu_seva_test', log: () => {} }), POLICY);
  });
});

describe('Prisma CLI (prisma.config.js -> parabandhu_seva)', () => {
  test('allowlist: safe commands pass, destructive and other-database commands are refused', () => {
    const env = {};
    for (const ok of [
      [],
      ['--help'],
      ['validate'],
      ['format'],
      ['generate'],
      ['migrate', 'status'],
      ['migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code'],
      ['migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--script'],
      ['db', 'pull', '--print'],
      ['validate', '--schema', 'prisma/schema.prisma'],
    ]) {
      assert.doesNotThrow(() => assertAllowedCliCommand(ok, env), ok.join(' '));
    }
    for (const bad of [
      ['migrate', 'dev'],
      ['migrate', 'reset', '--force'],
      ['migrate', 'resolve', '--applied', 'x'],
      ['migrate', 'resolve', '--rolled-back', 'x'],
      ['db', 'push'],
      ['db', 'push', '--accept-data-loss'],
      ['db', 'execute', '--stdin'],
      ['db', 'seed'],
      ['db', 'pull'],
      ['db', 'pull', '--force'],
      ['studio'],
      ['debug'],
      ['migrate', 'diff', '--from-migrations', 'prisma/migrations', '--to-schema', 'prisma/schema.prisma'],
      ['migrate', 'diff', '--from-config-datasource', '--to-schema', 'x', '--shadow-database-url', 'mysql://x'],
      ['migrate', 'diff', '--from-empty', '--to-schema', 'prisma/schema.prisma'],
      ['migrate', 'deploy'],
    ]) {
      assert.throws(() => assertAllowedCliCommand(bad, env), POLICY, bad.join(' '));
    }
  });

  test('migrate deploy needs PRISMA_MIGRATE_DEPLOY_CONFIRM=parabandhu_seva; tests may not use it at all', () => {
    assert.throws(() => assertAllowedCliCommand(['migrate', 'deploy'], { PRISMA_MIGRATE_DEPLOY_CONFIRM: 'yes' }), POLICY);
    assert.doesNotThrow(() => assertAllowedCliCommand(['migrate', 'deploy'], { PRISMA_MIGRATE_DEPLOY_CONFIRM: 'parabandhu_seva' }));
    const test = { NODE_ENV: 'test', PRISMA_MIGRATE_DEPLOY_CONFIRM: 'parabandhu_seva' };
    for (const cmd of [['migrate', 'deploy'], ['migrate', 'status'], ['db', 'pull', '--print']]) {
      assert.throws(() => assertAllowedCliCommand(cmd, test), POLICY, cmd.join(' '));
    }
    assert.doesNotThrow(() => assertAllowedCliCommand(['validate'], test));
  });

  test('the real CLI refuses migrate dev, migrate reset and db push before connecting', () => {
    for (const cmd of [['migrate', 'dev'], ['migrate', 'reset', '--force'], ['db', 'push', '--accept-data-loss']]) {
      const r = node([CLI, ...cmd], { NODE_ENV: '' });
      assert.notEqual(r.status, 0, cmd.join(' '));
      assert.match(`${r.stdout}${r.stderr}`, POLICY, cmd.join(' '));
    }
  });
});

describe('guarded deployment path', () => {
  test('only parabandhu_seva is an allowed target; *_test is refused', () => {
    assert.equal(guard.assertAllowedTarget('parabandhu_seva'), 'parabandhu_seva');
    for (const bad of ['parabandhu_seva_test', 'x_test', 'mysql']) assert.throws(() => guard.assertAllowedTarget(bad), /REFUSED/);
  });

  test('path overrides and test runs are refused', () => {
    const env = { PRISMA_DEPLOY_DATABASE_URL: 'mysql://root@localhost:3306/parabandhu_seva', PRISMA_DEPLOY_CONFIRM: 'parabandhu_seva' };
    assert.throws(() => guard.assertDeployInvocation(['migrate', 'status'], { ...env, PRISMA_MIGRATIONS_PATH: 'x' }), /REFUSED/);
    assert.throws(() => guard.assertDeployInvocation(['migrate', 'status'], { ...env, NODE_ENV: 'test' }), /REFUSED/);
  });

  test('prisma-deploy.js: verify, baseline and deploy are disabled (they need temporary databases)', () => {
    for (const cmd of ['verify', 'baseline', 'deploy']) {
      const r = node(['scripts/prisma-deploy.js', cmd, '--use-env-file', '--confirm', 'parabandhu_seva']);
      assert.notEqual(r.status, 0, cmd);
      assert.match(r.stderr, /disabled by the single-database policy/, cmd);
    }
  });
});
