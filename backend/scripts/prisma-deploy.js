// Guarded Prisma migration commands for the main database. See
// PRISMA_MIGRATION_WORKFLOW.md. Intentionally NOT an npm script.
//
// SINGLE-DATABASE POLICY (Phase 6.2): only `status` runs. verify, baseline and deploy
// are refused up front because they build temporary *_test databases, which are no
// longer permitted. The descriptions below document what they did.
//
//   node scripts/prisma-deploy.js status   --confirm DB [target]
//   node scripts/prisma-deploy.js verify   --confirm DB [target]
//   node scripts/prisma-deploy.js baseline --confirm DB [target] --backup FILE
//   node scripts/prisma-deploy.js deploy   --confirm DB [target] --backup FILE [--allow-removals]
//
// target: --use-env-file (DB_* from backend/.env, DB_NAME must equal --confirm)
//         or PRISMA_DEPLOY_DATABASE_URL=mysql://USER:PASSWORD@HOST:PORT/DB in the shell.
//
//   status    READ-ONLY. Legacy SQL history (001/002 + checksums), baseline, applied /
//             pending / failed / modified migrations. Exit 0 = up to date, 3 = pending
//             migrations (otherwise consistent), 1 = problem.
//   verify    READ-ONLY on the target. status + a drift check: the target's complete
//             structure must equal a temporary database built from the migrations it has
//             applied. When nothing is pending, also schema.prisma (Prisma diff) and its
//             /// annotations (CHECK / ON UPDATE / JSON_VALID) must match.
//   baseline  ONE TIME for a database built by the old SQL migrations: proves the backup is
//             current, proves the structure equals 0_init, then records 0_init as applied
//             without running it (prisma migrate resolve --applied 0_init).
//   deploy    Applies pending migrations, after: baseline registered, legacy checksums,
//             no failed/modified migrations, no unreviewed migration, drift check, a
//             CURRENT verified backup, and a REHEARSAL on a restored copy of that backup
//             (no lost CHECK / ON UPDATE / JSON_VALID / index / foreign key / column /
//             table / ENUM value / rows unless --allow-removals; result must equal
//             schema.prisma and its annotations). Afterwards the target must equal the
//             rehearsal exactly.
//
// Temporary databases (<db>_expected_test, <db>_rehearsal_test) are created on the same
// server and always dropped. Every run is logged (no secrets) to logs/prisma-deploy.jsonl.
// migrate dev / migrate reset / db push are never run (prisma.deploy.config.js refuses them).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const mysql = require('mysql2/promise');
const { BASELINE_NAME, MAIN_DATABASE, DeployGuardError, parseDeployUrl, assertAllowedTarget, isTestDatabase, resolvePaths } = require('./lib/deployGuard');
const { parseBaselineFeatures, readDatabaseFeatures, diffFeatures } = require('./lib/baselineFeatures');
const { annotationFeatures } = require('./lib/schemaAnnotations');
const pm = require('./lib/prismaMigrations');
const rc = require('./lib/restoreCompare');
const { snapshot, diffSnapshots } = require('./lib/schemaSnapshot');
const { removals, blockingRemovals } = require('./lib/schemaRemovals');
const { MIGRATIONS_DIR: LEGACY_DIR, listMigrations } = require('./lib/sqlFiles');

const BACKEND = pm.BACKEND;
const PROJECT_ROOT = path.resolve(BACKEND, '..');
const CLI = require.resolve('prisma/build/index.js', { paths: [BACKEND] });
const COMMANDS = ['status', 'verify', 'baseline', 'deploy'];
// Single-database policy (Phase 6.2): verify, baseline and deploy create temporary
// *_test databases, which are no longer permitted. Only the read-only status runs.
const POLICY_ALLOWED = ['status'];
const DEFAULT_LOG = path.join(BACKEND, 'logs', 'prisma-deploy.jsonl');

// ------------------------------------------------------------------ arguments
const parseArgs = (argv) => {
  const [command, ...rest] = argv;
  const opts = { command, confirm: undefined, backup: undefined, useEnvFile: false, allowRemovals: false };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--confirm') opts.confirm = rest[++i];
    else if (a === '--backup') opts.backup = rest[++i];
    else if (a === '--use-env-file') opts.useEnvFile = true;
    else if (a === '--allow-removals') opts.allowRemovals = true;
    else if (a === '--backup-done') throw new DeployGuardError('--backup-done is no longer accepted. Pass the backup itself: --backup <file.sql>');
    else throw new DeployGuardError(`unknown option "${a}"`);
  }
  if (!COMMANDS.includes(command)) throw new DeployGuardError(`unknown command "${command || ''}". Use one of: ${COMMANDS.join(', ')}`);
  if (!POLICY_ALLOWED.includes(command)) {
    throw new DeployGuardError(
      `"${command}" is disabled by the single-database policy: it builds temporary databases (drift check, backup restore, rehearsal). ` +
        'Only "status" (read-only) is available. See PRISMA_MIGRATION_WORKFLOW.md.'
    );
  }
  return opts;
};

const targetUrl = (opts, env) => {
  if (opts.useEnvFile) {
    if (env.PRISMA_DEPLOY_DATABASE_URL) throw new DeployGuardError('use either --use-env-file or PRISMA_DEPLOY_DATABASE_URL, not both');
    const config = require('../src/config/env');
    const auth = `${encodeURIComponent(config.db.user)}${config.db.password ? `:${encodeURIComponent(config.db.password)}` : ''}`;
    return `mysql://${auth}@${config.db.host}:${config.db.port}/${config.db.database}`;
  }
  if (!env.PRISMA_DEPLOY_DATABASE_URL) throw new DeployGuardError('no target: pass --use-env-file or set PRISMA_DEPLOY_DATABASE_URL');
  return env.PRISMA_DEPLOY_DATABASE_URL;
};

const withDatabase = (url, name) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
};

// ------------------------------------------------------------------ runner
const createRunner = ({ opts, env, log }) => {
  const url = targetUrl(opts, env);
  const target = parseDeployUrl(url);
  assertAllowedTarget(target.database);
  if (opts.confirm !== target.database) {
    throw new DeployGuardError(`--confirm must repeat the target database name exactly ("${target.database}")`);
  }
  const paths = resolvePaths(env, target);
  const migrationsDir = path.resolve(BACKEND, paths.migrations);
  const schemaFile = path.resolve(BACKEND, paths.schema);
  const schemaArg = env.PRISMA_SCHEMA_PATH ? paths.schema : 'prisma/schema.prisma';
  const u = new URL(url);
  const password = decodeURIComponent(u.password || '');
  const secrets = [password, u.password].filter((s) => s && s.length >= 3);
  const sanitize = (text) => secrets.reduce((t, s) => t.split(s).join('***'), String(text));
  const say = (line) => log(sanitize(line));

  const prisma = (args, database = target.database, extraEnv = {}) => {
    const r = spawnSync(process.execPath, [CLI, ...args, '--config', 'prisma.deploy.config.js'], {
      cwd: BACKEND,
      encoding: 'utf8',
      env: {
        ...env,
        PRISMA_DEPLOY_DATABASE_URL: withDatabase(url, database),
        PRISMA_DEPLOY_CONFIRM: database,
        PRISMA_HIDE_UPDATE_MESSAGE: '1',
        NO_COLOR: '1',
        ...extraEnv,
      },
    });
    return { status: r.status, out: sanitize(`${r.stdout || ''}${r.stderr || ''}`.trim()) };
  };

  const serverConnection = () => mysql.createConnection({
    host: u.hostname,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password,
    multipleStatements: true, // only for restoring a trusted dump into a *_test database
    charset: 'utf8mb4',
  });

  const tempName = (kind) => `${target.database.replace(/_test$/, '')}_${kind}_test`;

  return { url, target, migrationsDir, schemaFile, schemaArg, prisma, serverConnection, tempName, say, sanitize };
};

// ------------------------------------------------------------------ checks
const inspect = async (conn, database, migrationsDir) => {
  const [tables] = await conn.query("SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [database]);
  const names = new Set(tables.map((r) => r.t));
  let prismaRows = [];
  if (names.has('_prisma_migrations')) {
    [prismaRows] = await conn.query(`SELECT migration_name, checksum, finished_at, rolled_back_at FROM \`${database}\`._prisma_migrations ORDER BY started_at`);
  }
  let legacy = new Map();
  if (names.has('schema_migrations')) {
    const [rows] = await conn.query(`SELECT name, checksum FROM \`${database}\`.schema_migrations`);
    legacy = new Map(rows.map((r) => [r.name, r.checksum]));
  }
  const appTables = [...names].filter((t) => t !== '_prisma_migrations');
  return {
    tableCount: appTables.length,
    hasPrismaTable: names.has('_prisma_migrations'),
    legacy,
    state: pm.migrationState(migrationsDir, prismaRows),
  };
};

const legacyProblems = (legacy) => {
  const crypto = require('crypto');
  const problems = [];
  for (const file of listMigrations()) {
    const sum = crypto.createHash('sha256').update(fs.readFileSync(path.join(LEGACY_DIR, file), 'utf8')).digest('hex');
    if (!legacy.has(file)) problems.push(`legacy SQL migration ${file} is not recorded in schema_migrations`);
    else if (legacy.get(file) !== sum) problems.push(`legacy SQL migration ${file}: checksum differs from the recorded one`);
  }
  return problems;
};

const reportState = (say, info) => {
  const s = info.state;
  say(`[prisma-deploy] application tables: ${info.tableCount}`);
  say(`[prisma-deploy] legacy SQL history: ${[...info.legacy.keys()].sort().join(', ') || '(none)'}`);
  say(`[prisma-deploy] applied: ${s.applied.join(', ') || '(none)'}`);
  say(`[prisma-deploy] pending: ${s.pending.join(', ') || '(none)'}`);
  if (s.failed.length) say(`[prisma-deploy] FAILED (needs manual repair): ${s.failed.join(', ')}`);
  if (s.modified.length) say(`[prisma-deploy] MODIFIED after being applied: ${s.modified.join(', ')}`);
  if (s.unknown.length) say(`[prisma-deploy] applied but missing from prisma/migrations: ${s.unknown.join(', ')}`);
};

// Builds a temporary database from the named migrations.
const buildFromMigrations = async (ctx, conn, name, names) => {
  await rc.createDatabase(conn, name);
  if (!names.length) return;
  const tmp = pm.copySubset(ctx.migrationsDir, names);
  try {
    const r = ctx.prisma(['migrate', 'deploy'], name, { PRISMA_MIGRATIONS_PATH: tmp });
    if (r.status !== 0) throw new Error(`building ${name} from migrations failed:\n${r.out}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};

// Target structure versus a temporary database built from the migrations it has applied.
const driftCheck = async (ctx, conn, applied) => {
  const expected = ctx.tempName('expected');
  try {
    await buildFromMigrations(ctx, conn, expected, applied);
    return diffSnapshots(await snapshot(conn, expected), await snapshot(conn, ctx.target.database), ['migrations', ctx.target.database]);
  } finally {
    await rc.dropDatabase(conn, expected);
  }
};

// schema.prisma (Prisma diff) and its annotations versus a database.
const schemaCheck = async (ctx, conn, database) => {
  const diff = ctx.prisma(['migrate', 'diff', '--from-config-datasource', '--to-schema', ctx.schemaArg, '--exit-code'], database);
  const features = diffFeatures(annotationFeatures(fs.readFileSync(ctx.schemaFile, 'utf8')), await readDatabaseFeatures(conn, database), ['schema.prisma', database]);
  return { prismaDiffOk: diff.status === 0, prismaDiffOutput: diff.out, features };
};

const assertBackupOutsideProject = (file) => {
  const rel = path.relative(PROJECT_ROOT, path.resolve(file));
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new DeployGuardError('the backup file must be stored outside the project folder');
  }
};

// Restores the backup into <db>_rehearsal_test and proves it equals the target NOW.
const restoreCurrentBackup = async (ctx, conn, file) => {
  if (!file) throw new DeployGuardError('a backup is required: --backup <file.sql> (mysqldump of the target, taken just before)');
  assertBackupOutsideProject(file);
  const sql = rc.readDump(file, { expectDatabase: ctx.target.database });
  const rehearsal = ctx.tempName('rehearsal');
  await rc.restoreInto(conn, rehearsal, sql);
  const cmp = await rc.compareDatabases(conn, ctx.target.database, rehearsal);
  if (!cmp.identical) {
    [...cmp.structure, ...cmp.rowDifferences].forEach((d) => ctx.say(`  backup differs: ${d}`));
    throw new DeployGuardError('the backup does not match the database as it is now. Stop the API, take a new backup and run again');
  }
  ctx.say(`[prisma-deploy] backup restored into ${rehearsal} and matches ${ctx.target.database} (structure and every row count)`);
  return rehearsal;
};

// ------------------------------------------------------------------ commands
const cmdStatus = async (ctx, conn) => {
  const info = await inspect(conn, ctx.target.database, ctx.migrationsDir);
  reportState(ctx.say, info);
  const problems = [...(info.tableCount ? legacyProblems(info.legacy) : []), ...(!info.state.consistent ? ['migration history is inconsistent'] : [])];
  if (info.tableCount && !info.state.applied.includes(BASELINE_NAME)) problems.push(`baseline ${BASELINE_NAME} is not registered`);
  problems.forEach((p) => ctx.say(`  - ${p}`));
  const st = ctx.prisma(['migrate', 'status']);
  ctx.say(st.out);
  const code = problems.length ? 1 : info.state.pending.length ? 3 : 0;
  ctx.say(`[prisma-deploy] status: ${code === 0 ? 'up to date' : code === 3 ? `${info.state.pending.length} pending migration(s)` : 'PROBLEMS FOUND'}`);
  return { code, details: { applied: info.state.applied, pending: info.state.pending, problems } };
};

const cmdVerify = async (ctx, conn) => {
  const { code: statusCode, details } = await cmdStatus(ctx, conn);
  if (statusCode === 1) return { code: 1, details };
  const info = await inspect(conn, ctx.target.database, ctx.migrationsDir);
  const drift = await driftCheck(ctx, conn, info.state.applied);
  drift.forEach((d) => ctx.say(`  drift: ${d}`));
  ctx.say(`[prisma-deploy] drift check (structure vs. the ${info.state.applied.length} applied migration(s)): ${drift.length ? 'DIFFERENCES FOUND' : 'none'}`);
  const f = await readDatabaseFeatures(conn, ctx.target.database);
  ctx.say(`[prisma-deploy] CHECK constraints ${f.checks.length}, ON UPDATE columns ${f.onUpdate.length}, JSON_VALID ${f.json.length}`);
  let schemaOk = true;
  if (!info.state.pending.length) {
    const s = await schemaCheck(ctx, conn, ctx.target.database);
    s.features.forEach((d) => ctx.say(`  schema.prisma annotations: ${d}`));
    ctx.say(`[prisma-deploy] schema.prisma: ${s.prismaDiffOk ? 'no difference' : `DIFFERENT\n${s.prismaDiffOutput}`}; annotations ${s.features.length ? 'DIFFERENT' : 'match'}`);
    schemaOk = s.prismaDiffOk && !s.features.length;
  } else {
    ctx.say('[prisma-deploy] schema.prisma comparison skipped: migrations are pending (schema.prisma describes the state after them)');
  }
  const ok = !drift.length && schemaOk;
  ctx.say(ok ? '[prisma-deploy] verify: OK' : '[prisma-deploy] verify: DIFFERENCES FOUND (see above)');
  return { code: ok ? 0 : 1, details: { ...details, drift: drift.length, schemaOk } };
};

const cmdBaseline = async (ctx, conn) => {
  const info = await inspect(conn, ctx.target.database, ctx.migrationsDir);
  if (info.state.applied.includes(BASELINE_NAME)) { ctx.say('[prisma-deploy] Already baselined; nothing to do.'); return { code: 0, details: { alreadyBaselined: true } }; }
  if (info.hasPrismaTable) throw new DeployGuardError('_prisma_migrations exists but 0_init is not applied; inspect it by hand (a failed deploy?)');
  if (!info.tableCount) throw new DeployGuardError('the database is empty; use "deploy" for a new database, not "baseline"');
  const legacy = legacyProblems(info.legacy);
  if (legacy.length) { legacy.forEach((p) => ctx.say(`  - ${p}`)); throw new DeployGuardError('the legacy SQL migrations are not complete on this database'); }
  const rehearsal = await restoreCurrentBackup(ctx, conn, ctx.opts.backup);
  try {
    const drift = await driftCheck(ctx, conn, [BASELINE_NAME]);
    const expected = parseBaselineFeatures(fs.readFileSync(path.join(ctx.migrationsDir, BASELINE_NAME, 'migration.sql'), 'utf8'));
    const live = await readDatabaseFeatures(conn, ctx.target.database);
    const featureDiffs = diffFeatures(expected, live, ['baseline', 'database']);
    ctx.say(`[prisma-deploy] CHECK constraints ${live.checks.length}/${expected.checks.length}, ON UPDATE columns ${live.onUpdate.length}/${expected.onUpdate.length}, JSON_VALID ${live.json.length}/${expected.json.length}`);
    [...drift, ...featureDiffs].forEach((d) => ctx.say(`  - ${d}`));
    if (drift.length || featureDiffs.length) throw new DeployGuardError('the database does not match the baseline; nothing was recorded');
    ctx.say('[prisma-deploy] structure equals 0_init exactly');
  } finally {
    await rc.dropDatabase(conn, rehearsal);
  }
  const r = ctx.prisma(['migrate', 'resolve', '--applied', BASELINE_NAME]);
  ctx.say(r.out);
  if (r.status !== 0) return { code: 1, details: { resolved: false } };
  const st = ctx.prisma(['migrate', 'status']);
  ctx.say(st.out);
  return { code: st.status === 0 ? 0 : 1, details: { resolved: true } };
};

const cmdDeploy = async (ctx, conn) => {
  const info = await inspect(conn, ctx.target.database, ctx.migrationsDir);
  reportState(ctx.say, info);

  // A brand-new, empty disposable database: apply everything (nothing to back up).
  if (!info.tableCount && !info.hasPrismaTable) {
    if (!isTestDatabase(ctx.target.database)) throw new DeployGuardError(`"${ctx.target.database}" is empty; deploying a new main database is not part of this workflow`);
    const r = ctx.prisma(['migrate', 'deploy']);
    ctx.say(r.out);
    return { code: r.status === 0 ? 0 : 1, details: { applied: r.status === 0 ? info.state.pending : [], newDatabase: true } };
  }

  if (!info.state.applied.includes(BASELINE_NAME)) throw new DeployGuardError('this database already has tables but is not baselined. Run "baseline" first (Prisma would also refuse with P3005)');
  const legacy = legacyProblems(info.legacy);
  if (legacy.length) { legacy.forEach((p) => ctx.say(`  - ${p}`)); throw new DeployGuardError('the legacy SQL migration history is not intact'); }
  if (!info.state.consistent) throw new DeployGuardError('the migration history has failed, modified or unknown migrations; resolve them by hand first');
  const pending = info.state.pending;
  if (!pending.length) { ctx.say('[prisma-deploy] No pending migrations: nothing to deploy.'); return { code: 0, details: { applied: [] } }; }
  const unreviewed = pending.filter((n) => pm.needsReview(ctx.migrationsDir, n));
  if (unreviewed.length) throw new DeployGuardError(`not reviewed yet (still contains "${pm.REVIEW_MARKER}"): ${unreviewed.join(', ')}`);

  const drift = await driftCheck(ctx, conn, info.state.applied);
  if (drift.length) { drift.forEach((d) => ctx.say(`  drift: ${d}`)); throw new DeployGuardError('the database has drifted from its applied migrations; nothing was deployed'); }
  ctx.say('[prisma-deploy] drift check: none');

  const rehearsal = await restoreCurrentBackup(ctx, conn, ctx.opts.backup);
  try {
    const before = await snapshot(conn, rehearsal);
    const rowsBefore = await rc.rowCounts(conn, rehearsal);
    const r = ctx.prisma(['migrate', 'deploy'], rehearsal, { PRISMA_MIGRATIONS_PATH: ctx.migrationsDir });
    ctx.say(`[prisma-deploy] rehearsal on ${rehearsal}:\n${r.out}`);
    if (r.status !== 0) throw new DeployGuardError('the migrations FAILED on the rehearsal copy; the real database was not touched');
    const after = await snapshot(conn, rehearsal);
    const removed = removals(before, after);
    const rowsAfter = await rc.rowCounts(conn, rehearsal);
    const lostRows = Object.keys(rowsBefore).filter((t) => (rowsAfter[t] || 0) < rowsBefore[t]).map((t) => `rows: ${t} ${rowsBefore[t]} -> ${rowsAfter[t] || 0}`);
    const blocking = [...blockingRemovals(removed), ...lostRows];
    removed.changedColumns.forEach((c) => ctx.say(`  changed column: ${c}`));
    blocking.forEach((b) => ctx.say(`  REMOVED: ${b}`));
    if (blocking.length && !ctx.opts.allowRemovals) {
      throw new DeployGuardError('the rehearsal removed structure or rows (see REMOVED above). Review the migration; if intended, re-run with --allow-removals');
    }
    const s = await schemaCheck(ctx, conn, rehearsal);
    s.features.forEach((d) => ctx.say(`  schema.prisma annotations vs rehearsal: ${d}`));
    if (!s.prismaDiffOk || s.features.length) {
      if (!s.prismaDiffOk) ctx.say(s.prismaDiffOutput);
      throw new DeployGuardError('after the migrations, the rehearsal does not match schema.prisma and its annotations; the real database was not touched');
    }
    ctx.say('[prisma-deploy] rehearsal OK: matches schema.prisma and its CHECK / ON UPDATE / JSON_VALID annotations');

    ctx.say(`[prisma-deploy] applying to ${ctx.target.database}: ${pending.join(', ')}`);
    const real = ctx.prisma(['migrate', 'deploy']);
    ctx.say(real.out);
    if (real.status !== 0) return { code: 1, details: { pending, applied: [], error: 'migrate deploy failed on the target; restore the backup if needed' } };
    const post = diffSnapshots(after, await snapshot(conn, ctx.target.database), ['rehearsal', ctx.target.database]);
    post.forEach((d) => ctx.say(`  post-deploy difference: ${d}`));
    const st = ctx.prisma(['migrate', 'status']);
    ctx.say(st.out);
    const ok = !post.length && st.status === 0;
    ctx.say(ok ? `[prisma-deploy] deployed: ${pending.join(', ')}; ${ctx.target.database} equals the rehearsal` : '[prisma-deploy] deployed, but the result DIFFERS from the rehearsal (see above)');
    return { code: ok ? 0 : 1, details: { applied: pending, removalsAccepted: blocking } };
  } finally {
    await rc.dropDatabase(conn, rehearsal);
  }
};

// ------------------------------------------------------------------ main
const appendLog = (file, entry) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
};

const run = async (argv, env, log = console.log) => {
  const opts = parseArgs(argv);
  const ctx = { ...createRunner({ opts, env, log }), opts };
  const logFile = env.PRISMA_DEPLOY_LOG || DEFAULT_LOG;
  const started = new Date().toISOString();
  ctx.say(`[prisma-deploy] ${opts.command} -> database "${ctx.target.database}" on ${ctx.target.host}:${ctx.target.port}${ctx.target.database === MAIN_DATABASE ? ' (MAIN DATABASE)' : ''}`);
  const conn = await ctx.serverConnection();
  let result;
  try {
    const handler = { status: cmdStatus, verify: cmdVerify, baseline: cmdBaseline, deploy: cmdDeploy }[opts.command];
    result = await handler(ctx, conn);
    return result.code;
  } catch (err) {
    result = { code: 1, details: { error: ctx.sanitize(err.message) } };
    throw err;
  } finally {
    await conn.end();
    appendLog(logFile, {
      time: started,
      command: opts.command,
      database: ctx.target.database,
      host: ctx.target.host,
      port: ctx.target.port,
      outcome: result && result.code === 0 ? 'ok' : result && result.code === 3 ? 'pending' : 'failed',
      ...(result ? result.details : {}),
    });
  }
};

if (require.main === module) {
  run(process.argv.slice(2), process.env)
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err instanceof DeployGuardError ? err.message : `[prisma-deploy] Failed: ${err.code || ''} ${err.message}`);
      process.exit(1);
    });
}

module.exports = { run, parseArgs };
