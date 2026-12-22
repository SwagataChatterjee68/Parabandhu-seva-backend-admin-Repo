// Stage 1 - dynamic marketplace roles (database only): migration 002, the
// versioned migration runner, and the new constraints.
//
// Part A reads the shared test database (parabandhu_seva_test) and changes nothing
// in it, so the other test files still see exactly the 9 built-in roles.
// Part B builds its OWN throwaway database (parabandhu_seva_migration_test), runs
// the migrations, re-runs them, rolls 002 back, re-applies it, and tests every
// constraint there. It is dropped at the end. The real database is never used.
require('./helpers/setup');

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const mysql = require('mysql2/promise');
const config = require('../src/config/env');
const { ROLE_POLICY } = require('../src/constants/rolePolicy');
const migrate = require('../scripts/migrate');
const { MIGRATIONS_DIR, schemaSqlForOtherDatabase } = require('../scripts/lib/sqlFiles');
const { startApi } = require('./helpers/api');
const f = require('./helpers/factory');

const BUILT_IN = ['CUSTOMER', 'SERVICE_PROVIDER', 'SELLER', 'JOB_SEEKER', 'EMPLOYER', 'DOCTOR', 'ADVOCATE', 'RIDER', 'RESTAURANT_OWNER'];
const PROFILE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'];
const M002 = '002_dynamic_marketplace_roles.sql';
const readSql = (...parts) => fs.readFileSync(path.join(MIGRATIONS_DIR, ...parts), 'utf8');
const quiet = () => {};

// Same strict session settings the API uses (src/config/database.js).
const STRICT = "SET SESSION sql_mode = 'STRICT_ALL_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ZERO_IN_DATE,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION', time_zone = '+00:00'";
const connect = async (database) => {
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database,
    multipleStatements: true, // only for the trusted migration files
    charset: 'utf8mb4',
  });
  await conn.query(STRICT);
  return conn;
};
const rowsOf = async (conn, sql, params = []) => (await conn.query(sql, params))[0];
// MariaDB CHECK failures are errno 4025. (mysql2 labels that number with a MySQL
// error name, so match the number and message rather than err.code.)
const checkFailed = (constraint) => (err) => err.errno === 4025 && err.message.includes(`CONSTRAINT \`${constraint}\` failed`);
const enumValues = (columnType) => columnType.replace(/^enum\(|\)$/g, '').split(',').map((v) => v.replace(/'/g, ''));

// ---------------------------------------------------------------- Part A
describe('Part A - shared test database after migration 002 (read-only)', () => {
  let api;
  before(async () => {
    api = await startApi();
  });
  after(async () => {
    await api.close();
    await f.db.closePool();
  });

  test('migrations are recorded once each in schema_migrations', async () => {
    const rows = await f.db.query('SELECT name, checksum FROM schema_migrations ORDER BY name');
    assert.deepEqual(rows.map((r) => r.name), ['001_auth_sessions.sql', M002]);
    for (const r of rows) assert.equal(r.checksum, migrate.checksumOf(readSql(r.name)));
  });

  test('the 9 built-in roles keep their ids and keys, and are system roles', async () => {
    const rows = await f.db.query('SELECT id, role_key, is_active, is_system, sort_order, description, profile_schema FROM roles ORDER BY id');
    assert.deepEqual(rows.map((r) => r.role_key), BUILT_IN);
    rows.forEach((r, i) => {
      assert.equal(r.id, i + 1, `${r.role_key} keeps id ${i + 1}`);
      assert.equal(r.is_active, 1);
      assert.equal(r.is_system, 1);
      assert.equal(r.sort_order, r.id);
      assert.equal(r.description, null);
      assert.equal(r.profile_schema, null);
    });
  });

  test('the new policy columns copy rolePolicy.js exactly (no approval policy changed)', async () => {
    const rows = await f.db.query('SELECT role_key, self_requestable, approval_required FROM roles');
    for (const r of rows) {
      const policy = ROLE_POLICY[r.role_key];
      assert.ok(policy, `${r.role_key} has a code policy`);
      assert.equal(Boolean(r.self_requestable), policy.selfRequestable, `${r.role_key} selfRequestable`);
      assert.equal(Boolean(r.approval_required), policy.approvalRequired, `${r.role_key} approvalRequired`);
    }
  });

  test('roles columns have the expected types and safe defaults', async () => {
    const cols = await f.db.query(
      `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS def
         FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'roles' ORDER BY ORDINAL_POSITION`
    );
    const by = Object.fromEntries(cols.map((c) => [c.name, c]));
    assert.deepEqual(
      cols.map((c) => c.name),
      ['id', 'role_key', 'display_name', 'description', 'is_active', 'is_system', 'self_requestable', 'approval_required', 'profile_schema', 'sort_order', 'created_at', 'updated_at']
    );
    assert.equal(by.id.type, 'bigint(20) unsigned', 'existing id type preserved');
    assert.equal(by.role_key.type, 'varchar(40)');
    assert.equal(by.display_name.type, 'varchar(80)');
    assert.equal(by.description.type, 'varchar(255)');
    for (const [name, def] of [['is_active', '1'], ['is_system', '0'], ['self_requestable', '0'], ['approval_required', '1']]) {
      assert.equal(by[name].type, 'tinyint(1)');
      assert.equal(by[name].nullable, 'NO');
      assert.equal(by[name].def, def, `${name} default`);
    }
    assert.equal(by.profile_schema.type, 'longtext', 'MariaDB stores JSON as LONGTEXT');
    assert.equal(by.profile_schema.nullable, 'YES');
    assert.equal(by.sort_order.def, '0');
    assert.equal(by.updated_at.type, 'datetime(3)');
  });

  test('existing user_roles assignments still work (a new user is a CUSTOMER)', async () => {
    const user = await f.registerViaApi(api);
    assert.equal(user.res.status, 201);
    const me = await api.get('/api/auth/me', { headers: f.bearer(user.accessToken) });
    assert.deepEqual(me.json.data.activeRoles, ['CUSTOMER']);
  });

  test('GET /api/roles (mobile contract) is unchanged: same roles, same fields, no new columns leaked', async () => {
    const res = await api.get('/api/roles');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.data.roles.map((r) => r.roleKey), BUILT_IN);
    for (const role of res.json.data.roles) {
      for (const key of Object.keys(role)) {
        assert.ok(['roleKey', 'displayName', 'autoAssigned', 'selfRequestable', 'approvalRequired', 'profileFields', 'note'].includes(key), `unexpected field ${key}`);
      }
    }
  });

  test('user_role_profiles exists, is empty, and built-in profile tables are untouched', async () => {
    const [{ n }] = await f.db.query('SELECT COUNT(*) AS n FROM user_role_profiles');
    assert.equal(Number(n), 0, 'no built-in profile data was moved into the generic table');
    const tables = (await f.db.query(
      `SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME IN ('provider_profiles','seller_profiles','doctor_profiles','advocate_profiles','rider_profiles','employer_profiles')`
    )).map((r) => r.t);
    assert.equal(tables.length, 6);
  });
});

// ---------------------------------------------------------------- Part B
const MIG_DB = `${config.db.database.replace(/_test$/, '')}_migration_test`;

describe(`Part B - migration lifecycle and constraints (isolated ${MIG_DB})`, () => {
  let admin; // connection without a default database, for CREATE/DROP DATABASE
  let db; // strict-mode connection to MIG_DB
  const fixture = {};

  before(async () => {
    assert.match(MIG_DB, /^[A-Za-z0-9_]+_test$/, 'scratch database name must end in _test');
    assert.notEqual(MIG_DB, config.db.database);
    admin = await mysql.createConnection({ host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password, multipleStatements: true });
    await admin.query(`DROP DATABASE IF EXISTS \`${MIG_DB}\``);
    await admin.query(`CREATE DATABASE \`${MIG_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    db = await connect(MIG_DB);

    // A database as it looks TODAY in development: schema.sql + 001 applied by the
    // old runner (so no schema_migrations table), with existing data.
    await db.query(schemaSqlForOtherDatabase());
    await db.query(readSql('001_auth_sessions.sql'));
    const addUser = async (label) => {
      const [r] = await db.query(
        "INSERT INTO users (public_id, full_name, phone, email, password_hash, status) VALUES (?, ?, ?, ?, 'x', 'ACTIVE')",
        [crypto.randomUUID(), label, `+9190000${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`, `${label}.${f.uniq()}@test.example.com`]
      );
      return r.insertId;
    };
    fixture.customer = await addUser('customer');
    fixture.employer = await addUser('employer');
    fixture.seller = await addUser('seller');
    await db.query(
      `INSERT INTO user_roles (user_id, role_id) SELECT u, r.id FROM (SELECT ? AS u UNION ALL SELECT ? UNION ALL SELECT ?) x JOIN roles r ON r.role_key = 'CUSTOMER'`,
      [fixture.customer, fixture.employer, fixture.seller]
    );
    await db.query("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE role_key = 'SELLER'", [fixture.seller]);
    await db.query("INSERT INTO employer_profiles (user_id, company_name, verification_status) VALUES (?, 'Rejected Co', 'REJECTED')", [fixture.employer]);
    await db.query("INSERT INTO seller_profiles (user_id, business_name, verification_status) VALUES (?, 'Shop', 'APPROVED')", [fixture.seller]);
    fixture.rolesBefore = await rowsOf(db, 'SELECT id, role_key, display_name, created_at FROM roles ORDER BY id');
    fixture.userRolesBefore = await rowsOf(db, 'SELECT user_id, role_id, assigned_at FROM user_roles ORDER BY user_id, role_id');
  });

  after(async () => {
    if (db) await db.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS \`${MIG_DB}\``);
      await admin.end();
    }
  });

  test('dry run lists pending migrations and changes nothing', async () => {
    const applied = await migrate.run({ database: MIG_DB, dryRun: true, log: quiet });
    assert.deepEqual(applied, []);
    const [{ n }] = await rowsOf(db, "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'schema_migrations'", [MIG_DB]);
    assert.equal(Number(n), 0, 'dry run does not create the tracking table');
  });

  test('first run on an existing database applies 001 (harmless) and 002, and records both', async () => {
    const applied = await migrate.run({ database: MIG_DB, log: quiet });
    assert.deepEqual(applied, ['001_auth_sessions.sql', M002]);
    const names = (await rowsOf(db, 'SELECT name FROM schema_migrations ORDER BY name')).map((r) => r.name);
    assert.deepEqual(names, ['001_auth_sessions.sql', M002]);
  });

  test('existing roles, user_roles and profile records are preserved', async () => {
    assert.deepEqual(await rowsOf(db, 'SELECT id, role_key, display_name, created_at FROM roles ORDER BY id'), fixture.rolesBefore);
    assert.deepEqual(await rowsOf(db, 'SELECT user_id, role_id, assigned_at FROM user_roles ORDER BY user_id, role_id'), fixture.userRolesBefore);
    const [emp] = await rowsOf(db, 'SELECT verification_status FROM employer_profiles WHERE user_id = ?', [fixture.employer]);
    assert.equal(emp.verification_status, 'REJECTED', 'REJECTED is NOT converted to SUSPENDED');
    const [seller] = await rowsOf(db, 'SELECT verification_status FROM seller_profiles WHERE user_id = ?', [fixture.seller]);
    assert.equal(seller.verification_status, 'APPROVED');
  });

  test('running migrate again applies nothing', async () => {
    assert.deepEqual(await migrate.run({ database: MIG_DB, log: quiet }), []);
  });

  test('executing 002 again by hand is harmless and never overwrites later changes', async () => {
    await db.query("UPDATE roles SET description = 'Edited later', approval_required = TRUE WHERE role_key = 'RESTAURANT_OWNER'");
    await db.query(readSql(M002)); // bypasses the tracking table on purpose
    const [row] = await rowsOf(db, "SELECT description, approval_required, is_system FROM roles WHERE role_key = 'RESTAURANT_OWNER'");
    assert.equal(row.description, 'Edited later');
    assert.equal(row.approval_required, 1);
    assert.equal(row.is_system, 1);
    await db.query("UPDATE roles SET description = NULL, approval_required = FALSE WHERE role_key = 'RESTAURANT_OWNER'");
  });

  test('a changed migration file is reported, not re-run', async () => {
    await db.query("UPDATE schema_migrations SET checksum = REPEAT('0', 64) WHERE name = ?", [M002]);
    const lines = [];
    assert.deepEqual(await migrate.run({ database: MIG_DB, log: (l) => lines.push(l) }), []);
    assert.ok(lines.some((l) => l.includes(`WARNING: ${M002} has changed`)));
    await db.query('UPDATE schema_migrations SET checksum = ? WHERE name = ?', [migrate.checksumOf(readSql(M002)), M002]);
  });

  test('rollback restores the previous structure, keeps role data, and 002 can be applied again', async () => {
    await db.query("UPDATE employer_profiles SET verification_status = 'SUSPENDED' WHERE user_id = ?", [fixture.employer]);
    await db.query(readSql('rollback', '002_dynamic_marketplace_roles.down.sql'));

    const roleCols = (await rowsOf(db, "SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'roles' ORDER BY ORDINAL_POSITION", [MIG_DB])).map((r) => r.c);
    assert.deepEqual(roleCols, ['id', 'role_key', 'display_name', 'created_at']);
    const [{ n }] = await rowsOf(db, "SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'user_role_profiles'", [MIG_DB]);
    assert.equal(Number(n), 0);
    assert.deepEqual(await rowsOf(db, 'SELECT id, role_key, display_name, created_at FROM roles ORDER BY id'), fixture.rolesBefore);
    assert.deepEqual(await rowsOf(db, 'SELECT user_id, role_id, assigned_at FROM user_roles ORDER BY user_id, role_id'), fixture.userRolesBefore);
    const [emp] = await rowsOf(db, 'SELECT verification_status FROM employer_profiles WHERE user_id = ?', [fixture.employer]);
    assert.equal(emp.verification_status, 'REJECTED', 'documented irreversible step: SUSPENDED becomes REJECTED');

    assert.deepEqual(await migrate.run({ database: MIG_DB, log: quiet }), [M002]);
    const [role] = await rowsOf(db, "SELECT is_system FROM roles WHERE role_key = 'CUSTOMER'");
    assert.equal(role.is_system, 1);
  });

  describe('constraints after migration', () => {
    let customRoleId;
    const insertProfile = (userId, roleId, extra = {}) =>
      db.query('INSERT INTO user_role_profiles (user_id, role_id, profile_data, status) VALUES (?, ?, ?, ?)', [
        userId,
        roleId,
        extra.profileData === undefined ? JSON.stringify({ licenceNo: 'L-1' }) : extra.profileData,
        extra.status || 'PENDING',
      ]);

    before(async () => {
      const [r] = await db.query(
        "INSERT INTO roles (role_key, display_name, profile_schema) VALUES ('PHOTOGRAPHER', 'Photographer', ?)",
        [JSON.stringify({ fields: [{ name: 'portfolioUrl', type: 'url', required: true }] })]
      );
      customRoleId = r.insertId;
    });

    test('a new (custom) role gets safe defaults and keeps existing ids unchanged', async () => {
      const [role] = await rowsOf(db, 'SELECT * FROM roles WHERE id = ?', [customRoleId]);
      assert.equal(role.is_active, 1);
      assert.equal(role.is_system, 0);
      assert.equal(role.self_requestable, 0, 'cannot be requested until the Super Admin enables it');
      assert.equal(role.approval_required, 1, 'needs approval by default');
      assert.equal(JSON.parse(role.profile_schema).fields[0].name, 'portfolioUrl');
      assert.ok(role.updated_at instanceof Date);
      assert.ok(customRoleId > 9);
    });

    test('CUSTOMER cannot be deactivated or made a non-system role', async () => {
      await assert.rejects(db.query("UPDATE roles SET is_active = FALSE WHERE role_key = 'CUSTOMER'"), checkFailed('chk_roles_customer_protected'));
      await assert.rejects(db.query("UPDATE roles SET is_system = FALSE WHERE role_key = 'CUSTOMER'"), checkFailed('chk_roles_customer_protected'));
      const [row] = await rowsOf(db, "SELECT is_active, is_system FROM roles WHERE role_key = 'CUSTOMER'");
      assert.deepEqual({ ...row }, { is_active: 1, is_system: 1 });
    });

    test('other roles (built-in or custom) can be deactivated', async () => {
      await db.query('UPDATE roles SET is_active = FALSE WHERE id = ?', [customRoleId]);
      await db.query('UPDATE roles SET is_active = TRUE WHERE id = ?', [customRoleId]);
    });

    test('CUSTOMER cannot be deleted while users hold it', async () => {
      await assert.rejects(db.query("DELETE FROM roles WHERE role_key = 'CUSTOMER'"), { code: 'ER_ROW_IS_REFERENCED_2' });
    });

    test('profile_schema and profile_data must be valid JSON', async () => {
      await assert.rejects(db.query('UPDATE roles SET profile_schema = ? WHERE id = ?', ['{not json', customRoleId]), checkFailed('roles.profile_schema'));
      await assert.rejects(insertProfile(fixture.customer, customRoleId, { profileData: '{broken' }), checkFailed('user_role_profiles.profile_data'));
    });

    test('a user can have a generic profile; it defaults to PENDING with no review data', async () => {
      await insertProfile(fixture.customer, customRoleId);
      const [p] = await rowsOf(db, 'SELECT * FROM user_role_profiles WHERE user_id = ? AND role_id = ?', [fixture.customer, customRoleId]);
      assert.equal(p.status, 'PENDING');
      assert.deepEqual(JSON.parse(p.profile_data), { licenceNo: 'L-1' });
      assert.equal(p.rejection_reason, null);
      assert.equal(p.reviewed_by, null);
      assert.equal(p.reviewed_at, null);
    });

    test('duplicate profiles for the same user and role are refused', async () => {
      await assert.rejects(insertProfile(fixture.customer, customRoleId), { code: 'ER_DUP_ENTRY' });
    });

    test('every valid status is accepted; anything else is refused', async () => {
      for (const status of PROFILE_STATUSES) {
        await db.query('UPDATE user_role_profiles SET status = ? WHERE user_id = ? AND role_id = ?', [status, fixture.customer, customRoleId]);
      }
      // MariaDB matches ENUM values ignoring case and trailing spaces and always
      // stores the canonical value, so 'approved ' is saved as 'APPROVED'.
      await db.query("UPDATE user_role_profiles SET status = 'approved ' WHERE user_id = ? AND role_id = ?", [fixture.customer, customRoleId]);
      const [canonical] = await rowsOf(db, 'SELECT status FROM user_role_profiles WHERE user_id = ? AND role_id = ?', [fixture.customer, customRoleId]);
      assert.equal(canonical.status, 'APPROVED');
      for (const bad of ['DEACTIVATED', 'ACTIVE', '', 'PENDINGX']) {
        await assert.rejects(
          db.query('UPDATE user_role_profiles SET status = ? WHERE user_id = ? AND role_id = ?', [bad, fixture.customer, customRoleId]),
          (err) => err.code === 'WARN_DATA_TRUNCATED' || err.code === 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD',
          `status "${bad}" must be refused`
        );
      }
      const [{ type }] = await rowsOf(db, "SELECT COLUMN_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'user_role_profiles' AND COLUMN_NAME = 'status'", [MIG_DB]);
      assert.deepEqual(enumValues(type), PROFILE_STATUSES);
    });

    test('profiles cannot point at a missing user or role (no orphans)', async () => {
      await assert.rejects(insertProfile(fixture.customer, 999999), { code: 'ER_NO_REFERENCED_ROW_2' });
      await assert.rejects(insertProfile(999999, customRoleId), { code: 'ER_NO_REFERENCED_ROW_2' });
    });

    test('a role that has profiles cannot be deleted', async () => {
      await assert.rejects(db.query('DELETE FROM roles WHERE id = ?', [customRoleId]), { code: 'ER_ROW_IS_REFERENCED_2' });
    });

    test('deleting the reviewer keeps the profile (reviewed_by becomes NULL)', async () => {
      const [r] = await db.query(
        "INSERT INTO users (public_id, full_name, phone, email, password_hash, status) VALUES (?, 'Reviewer', '+919111111111', ?, 'x', 'ACTIVE')",
        [crypto.randomUUID(), `reviewer.${f.uniq()}@test.example.com`]
      );
      await db.query(
        "UPDATE user_role_profiles SET status = 'REJECTED', rejection_reason = 'Unclear licence', reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP(3) WHERE user_id = ? AND role_id = ?",
        [r.insertId, fixture.customer, customRoleId]
      );
      await db.query('DELETE FROM users WHERE id = ?', [r.insertId]);
      const [p] = await rowsOf(db, 'SELECT status, rejection_reason, reviewed_by, reviewed_at FROM user_role_profiles WHERE user_id = ? AND role_id = ?', [fixture.customer, customRoleId]);
      assert.equal(p.status, 'REJECTED');
      assert.equal(p.rejection_reason, 'Unclear licence');
      assert.equal(p.reviewed_by, null);
      assert.ok(p.reviewed_at instanceof Date);
    });

    test('the profile follows its user (same rule as the built-in profile tables)', async () => {
      const [r] = await db.query(
        "INSERT INTO users (public_id, full_name, phone, email, password_hash, status) VALUES (?, 'Temp', '+919222222222', ?, 'x', 'ACTIVE')",
        [crypto.randomUUID(), `temp.${f.uniq()}@test.example.com`]
      );
      await insertProfile(r.insertId, customRoleId);
      await db.query('DELETE FROM users WHERE id = ?', [r.insertId]);
      const [{ n }] = await rowsOf(db, 'SELECT COUNT(*) AS n FROM user_role_profiles WHERE user_id = ?', [r.insertId]);
      assert.equal(Number(n), 0);
    });

    test('employer profiles accept SUSPENDED and keep their earlier values and order', async () => {
      const [{ type }] = await rowsOf(db, "SELECT COLUMN_TYPE AS type FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'employer_profiles' AND COLUMN_NAME = 'verification_status'", [MIG_DB]);
      assert.deepEqual(enumValues(type), ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']);
      await db.query("UPDATE employer_profiles SET verification_status = 'SUSPENDED' WHERE user_id = ?", [fixture.employer]);
      const [emp] = await rowsOf(db, 'SELECT verification_status FROM employer_profiles WHERE user_id = ?', [fixture.employer]);
      assert.equal(emp.verification_status, 'SUSPENDED');
      await assert.rejects(db.query("UPDATE employer_profiles SET verification_status = 'BANNED' WHERE user_id = ?", [fixture.employer]), (err) =>
        ['WARN_DATA_TRUNCATED', 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD'].includes(err.code)
      );
    });

    test('CUSTOMER access is independent of other role profiles', async () => {
      // A user whose generic profile is SUSPENDED still holds CUSTOMER in user_roles.
      await db.query("UPDATE user_role_profiles SET status = 'SUSPENDED' WHERE user_id = ? AND role_id = ?", [fixture.customer, customRoleId]);
      const [{ n }] = await rowsOf(db, "SELECT COUNT(*) AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.role_key = 'CUSTOMER'", [fixture.customer]);
      assert.equal(Number(n), 1);
    });
  });
});
