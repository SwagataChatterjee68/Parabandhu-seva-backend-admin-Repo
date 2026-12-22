// Prisma migration workflow tests (isolated filesystem/mocked checks, no DB writes or *_test DBs).
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const pm = require('../scripts/lib/prismaMigrations');
const { reviewWarnings } = require('../scripts/lib/migrationReview');
const { removals, blockingRemovals } = require('../scripts/lib/schemaRemovals');
const { check } = require('../scripts/prisma-migration-check');

const BACKEND = path.resolve(__dirname, '..');

let tmp;
let MIG;
let SCHEMA;

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pbs-wf-unit-'));
  MIG = path.join(tmp, 'migrations');
  SCHEMA = path.join(tmp, 'schema.prisma');
  fs.cpSync(path.join(BACKEND, 'prisma', 'migrations'), MIG, { recursive: true });
  fs.copyFileSync(path.join(BACKEND, 'prisma', 'schema.prisma'), SCHEMA);
});

after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('Prisma migration workflow (isolated non-database)', () => {
  test('static migration check passes on current reviewed migrations and schema.prisma', async () => {
    const logs = [];
    const res = await check({ log: (m) => logs.push(m) });
    assert.equal(res.ok, true, logs.join('\n'));
    assert.ok(res.migrations.includes('20261212182000_add_service_catalog'));
  });

  test('static migration check flags unreviewed drafts unless --draft is passed', async () => {
    const draftDir = path.join(MIG, '20261212999999_draft_example');
    fs.mkdirSync(draftDir);
    fs.writeFileSync(path.join(draftDir, 'migration.sql'), `${pm.REVIEW_MARKER}: draft\nCREATE TABLE example_tbl (id INT PRIMARY KEY);\n`);

    const prevMig = process.env.PRISMA_MIGRATIONS_PATH;
    const prevSchema = process.env.PRISMA_SCHEMA_PATH;
    process.env.PRISMA_MIGRATIONS_PATH = MIG;
    process.env.PRISMA_SCHEMA_PATH = SCHEMA;
    try {
      const blocked = await check({ log: () => {} });
      assert.equal(blocked.ok, false);
      assert.ok(blocked.problems.some((p) => /not reviewed/i.test(p)));

      const allowed = await check({ draft: true, log: () => {} });
      assert.equal(allowed.ok, true);
    } finally {
      if (prevMig === undefined) delete process.env.PRISMA_MIGRATIONS_PATH;
      else process.env.PRISMA_MIGRATIONS_PATH = prevMig;
      if (prevSchema === undefined) delete process.env.PRISMA_SCHEMA_PATH;
      else process.env.PRISMA_SCHEMA_PATH = prevSchema;
      fs.rmSync(draftDir, { recursive: true, force: true });
    }
  });

  test('static migration check blocks destructive SQL unless --allow-removals is passed', async () => {
    const badDir = path.join(MIG, '20261212999998_bad_drop');
    fs.mkdirSync(badDir);
    fs.writeFileSync(path.join(badDir, 'migration.sql'), 'DROP TABLE users;\n');

    const prevMig = process.env.PRISMA_MIGRATIONS_PATH;
    process.env.PRISMA_MIGRATIONS_PATH = MIG;
    try {
      const blocked = await check({ log: () => {} });
      assert.equal(blocked.ok, false);
      assert.ok(blocked.problems.some((p) => /DROP TABLE/i.test(p)));
    } finally {
      if (prevMig === undefined) delete process.env.PRISMA_MIGRATIONS_PATH;
      else process.env.PRISMA_MIGRATIONS_PATH = prevMig;
      fs.rmSync(badDir, { recursive: true, force: true });
    }
  });

  test('reviewWarnings flags DROP and MODIFY statements', () => {
    const w = reviewWarnings('ALTER TABLE `users` DROP COLUMN `bio`;\nALTER TABLE `users` MODIFY `full_name` VARCHAR(100);', '');
    assert.ok(w.length >= 2);
  });

  test('schemaRemovals detects dropped tables and columns from mocked snapshots', () => {
    const beforeSnap = {
      tables: [JSON.stringify({ TABLE_NAME: 'users' }), JSON.stringify({ TABLE_NAME: 'categories' })],
      columns: [
        JSON.stringify({ TABLE_NAME: 'users', COLUMN_NAME: 'id', EXTRA: '', COLUMN_TYPE: 'bigint', IS_NULLABLE: 'NO', COLUMN_DEFAULT: null, COLLATION_NAME: null }),
        JSON.stringify({ TABLE_NAME: 'users', COLUMN_NAME: 'email', EXTRA: '', COLUMN_TYPE: 'varchar(191)', IS_NULLABLE: 'YES', COLUMN_DEFAULT: null, COLLATION_NAME: 'utf8mb4_unicode_ci' }),
      ],
      indexes: [],
      foreignKeys: [],
      checks: [],
    };
    const afterSnap = {
      tables: [JSON.stringify({ TABLE_NAME: 'users' })],
      columns: [
        JSON.stringify({ TABLE_NAME: 'users', COLUMN_NAME: 'id', EXTRA: '', COLUMN_TYPE: 'bigint', IS_NULLABLE: 'NO', COLUMN_DEFAULT: null, COLLATION_NAME: null }),
      ],
      indexes: [],
      foreignKeys: [],
      checks: [],
    };
    const diff = removals(beforeSnap, afterSnap);
    const blocking = blockingRemovals(diff);
    assert.ok(blocking.length >= 2);
  });
});
