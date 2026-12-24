// READ-ONLY audit of the application database (DB_NAME in backend/.env).
//
// Compares the live structure with the verified Prisma baseline
// (prisma/migrations/0_init/migration.sql) and reports the migration history and
// row counts. It changes nothing:
//   * it runs inside START TRANSACTION READ ONLY (any write would be rejected);
//   * it only uses SELECT / SHOW statements;
//   * no extra or temporary database is created;
//   * it prints counts and structure only - never row contents of users, admins,
//     sessions or any personal data, and never credentials.
//
//   npm run db:audit            -> readable report
//   npm run db:audit -- --json  -> the same as JSON
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const config = require('../src/config/env');
const { MIGRATIONS_DIR, listMigrations } = require('./lib/sqlFiles');
const { parseBaselineTables, readLiveTables, compareTables, isIdentical } = require('./lib/baselineCompare');
const { parseBaselineFeatures, readDatabaseFeatures, diffFeatures } = require('./lib/baselineFeatures');

const BASELINE_FILE = path.resolve(__dirname, '..', 'prisma', 'migrations', '0_init', 'migration.sql');

const audit = async ({ database = config.db.database } = {}) => {
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database,
    charset: 'utf8mb4',
    ssl: require('../src/config/databaseSsl').sslOption(config.db.sslCa),
  });
  try {
    await conn.query('START TRANSACTION READ ONLY');
    const q = async (sql, params = []) => (await conn.query(sql, params))[0];

    const [server] = await q('SELECT VERSION() AS version, @@global.sql_mode AS globalSqlMode, @@global.time_zone AS globalTimeZone, @@global.max_connections AS maxConnections');
    const [schema] = await q('SELECT DEFAULT_CHARACTER_SET_NAME AS charset, DEFAULT_COLLATION_NAME AS collation FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [database]);
    const tableNames = (await q("SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME", [database])).map((r) => r.t);
    const has = (t) => tableNames.includes(t);

    const otherObjects = {
      views: (await q('SELECT TABLE_NAME AS n FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?', [database])).map((r) => r.n),
      triggers: (await q('SELECT TRIGGER_NAME AS n FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?', [database])).map((r) => r.n),
      routines: (await q('SELECT ROUTINE_NAME AS n FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ?', [database])).map((r) => r.n),
      events: (await q('SELECT EVENT_NAME AS n FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ?', [database])).map((r) => r.n),
    };

    // Migration history (legacy runner + Prisma).
    const legacy = [];
    if (has('schema_migrations')) {
      for (const r of await q('SELECT name, checksum, applied_at FROM schema_migrations ORDER BY name')) legacy.push(r);
    }
    const files = listMigrations().map((file) => {
      const checksum = crypto.createHash('sha256').update(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')).digest('hex');
      const row = legacy.find((r) => r.name === file);
      return { file, recorded: Boolean(row), checksumMatches: row ? row.checksum === checksum : null, appliedAt: row ? row.applied_at : null };
    });
    const prismaMigrations = has('_prisma_migrations')
      ? await q('SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at')
      : null;

    // Structure versus the verified baseline.
    const baselineSql = fs.readFileSync(BASELINE_FILE, 'utf8');
    const structure = compareTables(parseBaselineTables(baselineSql), await readLiveTables(conn, database));
    const expectedFeatures = parseBaselineFeatures(baselineSql);
    const liveFeatures = await readDatabaseFeatures(conn, database);
    const features = {
      counts: {
        checks: { live: liveFeatures.checks.length, baseline: expectedFeatures.checks.length },
        onUpdate: { live: liveFeatures.onUpdate.length, baseline: expectedFeatures.onUpdate.length },
        json: { live: liveFeatures.json.length, baseline: expectedFeatures.json.length },
      },
      differences: diffFeatures(expectedFeatures, liveFeatures, ['baseline', 'live']),
    };

    // Row counts (numbers only).
    const rowCounts = {};
    for (const t of tableNames) rowCounts[t] = Number((await q(`SELECT COUNT(*) AS n FROM \`${t}\``))[0].n);

    // Facts that migration 002 depends on (no personal data).
    const roleColumns = (await q('SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [database, 'roles'])).map((r) => r.c);
    const roleSelect = ['id', 'role_key', 'display_name', ...['is_active', 'is_system', 'self_requestable', 'approval_required', 'sort_order'].filter((c) => roleColumns.includes(c))];
    const roles = has('roles') ? await q(`SELECT ${roleSelect.map((c) => `\`${c}\``).join(', ')} FROM roles ORDER BY id`) : [];
    const roleAssignments = has('user_roles')
      ? await q('SELECT r.role_key, COUNT(*) AS n FROM user_roles ur JOIN roles r ON r.id = ur.role_id GROUP BY r.role_key ORDER BY r.role_key')
      : [];
    const employerStatuses = has('employer_profiles')
      ? await q('SELECT verification_status AS status, COUNT(*) AS n FROM employer_profiles GROUP BY verification_status')
      : [];
    const userStatuses = has('users') ? await q('SELECT status, COUNT(*) AS n FROM users GROUP BY status') : [];
    const adminStatuses = has('admin_users') ? await q('SELECT status, COUNT(*) AS n FROM admin_users GROUP BY status') : [];
    const [{ autoIncrement: rolesNextId } = {}] = await q("SELECT AUTO_INCREMENT AS autoIncrement FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'roles'", [database]);

    await conn.query('ROLLBACK');
    return {
      target: { database, host: config.db.host, port: config.db.port },
      server: { ...server, databaseCharset: schema && schema.charset, databaseCollation: schema && schema.collation },
      tableCount: tableNames.filter((t) => t !== '_prisma_migrations').length, // application tables
      otherObjects,
      migrations: { legacyTableExists: has('schema_migrations'), files, prismaTableExists: has('_prisma_migrations'), prismaMigrations },
      structure: { identicalToBaseline: isIdentical(structure), ...structure },
      features,
      data: {
        rowCounts,
        nonEmptyTables: Object.entries(rowCounts).filter(([, n]) => n > 0).map(([t, n]) => `${t}=${n}`),
        roles: roles.map((r) => ({ ...r })),
        rolesNextId: Number(rolesNextId),
        roleAssignments: roleAssignments.map((r) => ({ ...r, n: Number(r.n) })),
        employerStatuses: employerStatuses.map((r) => ({ ...r, n: Number(r.n) })),
        userStatuses: userStatuses.map((r) => ({ ...r, n: Number(r.n) })),
        adminStatuses: adminStatuses.map((r) => ({ ...r, n: Number(r.n) })),
      },
    };
  } finally {
    await conn.end();
  }
};

const print = (r) => {
  const out = [];
  out.push(`Database ${r.target.database} on ${r.target.host}:${r.target.port} - MariaDB ${r.server.version}`);
  out.push(`  default charset ${r.server.databaseCharset} / ${r.server.databaseCollation}; ${r.tableCount} application tables${r.migrations.prismaTableExists ? ' (+ _prisma_migrations)' : ''}`);
  out.push(`  views/triggers/routines/events: ${Object.values(r.otherObjects).map((v) => v.length).join('/')}`);
  out.push('Migration history:');
  out.push(`  schema_migrations table: ${r.migrations.legacyTableExists ? 'present' : 'MISSING'}`);
  for (const f of r.migrations.files) out.push(`  ${f.file}: ${f.recorded ? `recorded${f.checksumMatches ? '' : ' (CHECKSUM DIFFERS)'}` : 'NOT recorded'}`);
  out.push(`  _prisma_migrations: ${r.migrations.prismaTableExists ? JSON.stringify(r.migrations.prismaMigrations) : 'not present (not baselined)'}`);
  out.push(`Structure versus baseline 0_init: ${r.structure.identicalToBaseline ? 'IDENTICAL' : 'DIFFERENT'}`);
  if (r.structure.missingTables.length) out.push(`  missing tables: ${r.structure.missingTables.join(', ')}`);
  if (r.structure.extraTables.length) out.push(`  tables not in the baseline: ${r.structure.extraTables.join(', ')}`);
  for (const [t, d] of Object.entries(r.structure.tables)) {
    out.push(`  ${t}:`);
    d.missingLines.forEach((l) => out.push(`    missing: ${l}`));
    d.extraLines.forEach((l) => out.push(`    differs/extra: ${l}`));
    d.missingForeignKeys.forEach((l) => out.push(`    missing FK: ${l}`));
    d.extraForeignKeys.forEach((l) => out.push(`    extra FK: ${l}`));
    if (d.orderDiffers) out.push('    column/index order differs');
    if (d.tableOptions) out.push(`    table options: live "${d.tableOptions.live}" expected "${d.tableOptions.expected}"`);
  }
  const c = r.features.counts;
  out.push(`CHECK ${c.checks.live}/${c.checks.baseline}, ON UPDATE ${c.onUpdate.live}/${c.onUpdate.baseline}, JSON_VALID ${c.json.live}/${c.json.baseline}`);
  r.features.differences.forEach((d) => out.push(`  ${d}`));
  out.push('Data (row counts only):');
  out.push(`  non-empty tables: ${r.data.nonEmptyTables.join(', ') || '(none)'}`);
  out.push(`  users by status: ${JSON.stringify(r.data.userStatuses)}`);
  out.push(`  admin accounts by status: ${JSON.stringify(r.data.adminStatuses)}`);
  out.push(`  roles: ${JSON.stringify(r.data.roles)} (next id ${r.data.rolesNextId})`);
  out.push(`  role assignments: ${JSON.stringify(r.data.roleAssignments)}`);
  out.push(`  employer profile statuses: ${JSON.stringify(r.data.employerStatuses)}`);
  return out.join('\n');
};

if (require.main === module) {
  audit()
    .then((r) => {
      console.log(process.argv.includes('--json') ? JSON.stringify(r, null, 2) : print(r));
      process.exit(0);
    })
    .catch((err) => {
      console.error(`[db-audit] Failed: ${err.code || ''} ${err.message}`);
      process.exit(1);
    });
}

module.exports = { audit, print };
