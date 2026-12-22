// The read-only database audit (scripts/db-audit.js + scripts/lib/baselineCompare.js).
// Runs against the test database only; the audit itself never writes.
require('./helpers/setup');

const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');
const config = require('../src/config/env');
const { audit } = require('../scripts/db-audit');
const { parseBaselineTables, compareTables, isIdentical } = require('../scripts/lib/baselineCompare');

const BASELINE = fs.readFileSync(path.resolve(__dirname, '..', 'prisma', 'migrations', '0_init', 'migration.sql'), 'utf8');
const clone = (x) => JSON.parse(JSON.stringify(x));

describe('database audit', () => {
  // The audit compares with the 0_init baseline only, so reviewed feature migrations are
  // reported as differences. Exactly these - and nothing else - are expected:
  //   20261209150009_google_auth_identities: + user_auth_identities; users.phone and
  //   users.password_hash NOT NULL -> NULL.
  test('the test database (built by prisma migrate deploy) equals the baseline plus the reviewed feature migrations', async () => {
    const r = await audit({ database: config.db.database });
    assert.equal(r.structure.identicalToBaseline, false);
    assert.deepEqual(r.structure.missingTables, []);
    assert.deepEqual(r.structure.extraTables, ['user_auth_identities']);
    assert.deepEqual(Object.keys(r.structure.tables), ['users'], JSON.stringify(r.structure.tables, null, 2));
    assert.deepEqual(r.structure.tables.users.missingLines, ['`phone` varchar(20) NOT NULL', '`password_hash` varchar(255) NOT NULL']);
    assert.deepEqual(r.structure.tables.users.extraLines, ['`phone` varchar(20) DEFAULT NULL', '`password_hash` varchar(255) DEFAULT NULL']);
    assert.deepEqual(r.structure.tables.users.missingForeignKeys, []);
    assert.deepEqual(r.structure.tables.users.extraForeignKeys, []);
    assert.equal(r.tableCount, 78);
    assert.deepEqual(r.features.differences, []);
    assert.deepEqual(r.features.counts, { checks: { live: 45, baseline: 45 }, onUpdate: { live: 14, baseline: 14 }, json: { live: 10, baseline: 10 } });
    assert.deepEqual(r.migrations.files.map((f) => [f.file, f.recorded, f.checksumMatches]), [
      ['001_auth_sessions.sql', true, true],
      ['002_dynamic_marketplace_roles.sql', true, true],
    ]);
    assert.equal(r.migrations.prismaTableExists, true);
    assert.deepEqual(r.migrations.prismaMigrations.map((m) => m.migration_name), ['0_init', '20261209150009_google_auth_identities']);
    assert.equal(r.data.roles.length >= 9, true);
  });

  test('the report contains counts and role keys only, never personal data', async () => {
    const r = await audit({ database: config.db.database });
    const { structure, ...rest } = r;
    assert.doesNotMatch(JSON.stringify(rest), /@|password|token_hash|\$2[aby]\$/i);
    // Structure differences are column DEFINITIONS (e.g. "`password_hash` varchar(255) ..."), never row values.
    for (const t of Object.values(structure.tables)) {
      for (const line of [...t.missingLines, ...t.extraLines]) assert.match(line, /^`\w+` [a-z]+(\(\d+\))? (NOT NULL|DEFAULT NULL)$/);
    }
    assert.doesNotMatch(JSON.stringify(structure), /@|\$2[aby]\$/);
  });

  test('the comparison parses all 77 tables and 106 foreign keys from the baseline', () => {
    const tables = parseBaselineTables(BASELINE);
    assert.equal(Object.keys(tables).length, 77);
    assert.equal(Object.values(tables).reduce((n, t) => n + t.fks.length, 0), 106);
    assert.ok(isIdentical(compareTables(tables, clone(tables))));
  });

  test('it reports missing tables, columns, CHECKs, ON UPDATE, JSON_VALID, changed ENUMs, foreign keys and extra objects', () => {
    const expected = parseBaselineTables(BASELINE);
    const live = clone(expected);
    delete live.user_role_profiles;
    live.roles.body = live.roles.body.filter((l) => !/`profile_schema`|`updated_at`|chk_roles_customer_protected/.test(l));
    live.employer_profiles.body = live.employer_profiles.body.map((l) => l.replace(",'SUSPENDED')", ')'));
    live.user_roles.fks = live.user_roles.fks.slice(1);
    live.legacy_extra = { head: 'CREATE TABLE `legacy_extra` (', body: [], tail: ') ENGINE=InnoDB', fks: [] };
    live.users.tail = live.users.tail.replace('utf8mb4_unicode_ci', 'utf8mb4_general_ci');

    const r = compareTables(expected, live);
    assert.equal(isIdentical(r), false);
    assert.deepEqual(r.missingTables, ['user_role_profiles']);
    assert.deepEqual(r.extraTables, ['legacy_extra']);
    assert.equal(r.tables.roles.missingLines.length, 3);
    assert.ok(r.tables.roles.missingLines.some((l) => l.includes('CHECK (json_valid(`profile_schema`))')));
    assert.ok(r.tables.roles.missingLines.some((l) => l.includes('ON UPDATE current_timestamp')));
    assert.ok(r.tables.roles.missingLines.some((l) => l.startsWith('CONSTRAINT `chk_roles_customer_protected`')));
    assert.ok(r.tables.employer_profiles.missingLines[0].includes("'SUSPENDED'"));
    assert.equal(r.tables.user_roles.missingForeignKeys.length, 1);
    assert.ok(r.tables.users.tableOptions);
  });
});
