// Phase 3 regression suite (the original 46 checks), now part of `npm test`.
// Runs the real server.js on port 5055 against the isolated test database.
require('./helpers/setup');

const path = require('path');
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { spawn } = require('child_process');

const BACKEND = path.resolve(__dirname, '..');
const ROOT = path.dirname(BACKEND);
// SHA-256 of the original database/schema.sql uploaded in Phase 1. It must never change.
const ORIGINAL_SCHEMA_SHA256 = '95b84a3887a652db50b1926ae475dc9919dd14de8a672ee863ea99ebb83c5af5';
const PORT = 5055;
process.env.PORT = String(PORT);

const results = [];
const logs = [];
const bodies = [];
const origLog = console.log;
const origError = console.error;
const capture = (...a) => logs.push(a.map((x) => (x instanceof Error ? x.stack : typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' '));

const record = (group, name, pass, detail = '') => results.push({ group, name, pass, detail });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function request(port, method, p, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers, agent: false }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        let json;
        try {
          json = JSON.parse(d);
        } catch (e) {
          /* not json */
        }
        if (port === PORT) bodies.push(d);
        resolve({ status: res.statusCode, headers: res.headers, text: d, json });
      });
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

function runChild(args, env, waitMs, during) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: BACKEND, env: { ...process.env, ...env } });
    let output = '';
    child.stdout.on('data', (c) => (output += c));
    child.stderr.on('data', (c) => (output += c));
    const started = Date.now();
    let exitInfo = null;
    child.on('exit', (code) => (exitInfo = { code, ms: Date.now() - started }));
    (async () => {
      await sleep(waitMs);
      const extra = during ? await during() : undefined;
      for (let i = 0; i < 150 && !exitInfo; i += 1) await sleep(100);
      if (!exitInfo) child.kill();
      await sleep(200);
      resolve({ output, exitInfo, extra });
    })();
  });
}

let db;
after(async () => {
  console.log = origLog;
  console.error = origError;
  if (db) await db.closePool().catch(() => {});
});

test('Phase 3 regression suite (46 checks)', async (t) => {
  console.log = capture;
  console.error = capture;
  try {
    // ---------- start the real server in-process ----------
    require(path.join(BACKEND, 'server.js'));
    const config = require(path.join(BACKEND, 'src/config/env'));
    db = require(path.join(BACKEND, 'src/config/database'));
    for (let i = 0; i < 50 && !logs.some((l) => l.startsWith('[db]')); i += 1) await sleep(100);
    record('Startup', 'Server starts and logs DB status', logs.some((l) => l.includes('[db] Connected')), logs.filter((l) => l.startsWith('[')).join(' | '));

    // ---------- GET /api/health ----------
    let r = await request(PORT, 'GET', '/api/health');
    record('Health', 'GET /api/health -> 200 ok', r.status === 200 && r.json?.success === true && r.json?.data?.status === 'ok', `${r.status} ${r.text}`);
    r = await request(PORT, 'GET', '/');
    record('Health', 'GET / -> 200', r.status === 200 && r.json?.success === true, `${r.status}`);

    // ---------- GET /api/health/db ----------
    r = await request(PORT, 'GET', '/api/health/db');
    record('DB health', 'GET /api/health/db -> 200 connected', r.status === 200 && r.json?.data?.status === 'connected' && /MariaDB/.test(r.json?.data?.version), `${r.status} ${r.text}`);

    // ---------- 404 ----------
    for (const [m, p] of [['GET', '/api/unknown'], ['POST', '/api/unknown'], ['GET', '/api/health/nope'], ['DELETE', '/api/health'], ['GET', '/random/path']]) {
      r = await request(PORT, m, p);
      record('404', `${m} ${p} -> 404 JSON`, r.status === 404 && r.json?.success === false && /Route not found/.test(r.json?.message), `${r.status} ${r.text}`);
    }

    // ---------- invalid JSON / oversize ----------
    r = await request(PORT, 'POST', '/api/health', { headers: { 'Content-Type': 'application/json' }, body: '{bad json' });
    record('Bad input', 'Malformed JSON -> 400', r.status === 400 && r.json?.message === 'Invalid JSON in request body', `${r.status} ${r.text}`);
    const big = JSON.stringify({ a: 'x'.repeat(1.2 * 1024 * 1024) });
    r = await request(PORT, 'POST', '/api/health', { headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(big) }, body: big });
    record('Bad input', 'Body over 1 MB -> 413', r.status === 413 && r.json?.success === false, `${r.status} ${r.text.slice(0, 120)}`);
    r = await request(PORT, 'POST', '/api/health', { headers: { 'Content-Type': 'application/json' }, body: '{"ok":true}' });
    record('Bad input', 'Valid JSON to route without POST -> 404 (not 500)', r.status === 404, `${r.status}`);

    // ---------- CORS ----------
    const good = 'http://localhost:3000';
    const evil = 'http://evil.example.com';
    r = await request(PORT, 'GET', '/api/health', { headers: { Origin: good } });
    record('CORS', 'Allowed origin gets Access-Control-Allow-Origin', r.headers['access-control-allow-origin'] === good && r.headers['access-control-allow-credentials'] === 'true', `ACAO=${r.headers['access-control-allow-origin']}`);
    r = await request(PORT, 'GET', '/api/health', { headers: { Origin: evil } });
    record('CORS', 'Unknown origin gets NO allow-origin header', r.headers['access-control-allow-origin'] === undefined, `ACAO=${r.headers['access-control-allow-origin']}`);
    r = await request(PORT, 'OPTIONS', '/api/health', { headers: { Origin: good, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,authorization' } });
    record('CORS', 'Preflight from allowed origin -> 204 + methods/headers', r.status === 204 && r.headers['access-control-allow-origin'] === good && /POST/.test(r.headers['access-control-allow-methods'] || '') && /authorization/i.test(r.headers['access-control-allow-headers'] || ''), `${r.status}`);
    r = await request(PORT, 'OPTIONS', '/api/health', { headers: { Origin: evil, 'Access-Control-Request-Method': 'POST' } });
    record('CORS', 'Preflight from unknown origin -> no allow-origin', r.headers['access-control-allow-origin'] === undefined, `${r.status}`);
    r = await request(PORT, 'GET', '/api/health');
    record('CORS', 'No Origin (curl/Postman) still works', r.status === 200, `${r.status}`);
    record('Security', 'X-Powered-By header hidden', r.headers['x-powered-by'] === undefined, `x-powered-by=${r.headers['x-powered-by']}`);

    // ---------- connection pool ----------
    const core = db.pool.pool;
    const rs = await Promise.all(Array.from({ length: 30 }, () => request(PORT, 'GET', '/api/health/db')));
    const okCount = rs.filter((x) => x.status === 200).length;
    record('Pool', '30 parallel DB health checks all succeed', okCount === 30, `${okCount}/30 OK`);
    record('Pool', `Pool never exceeds limit (${config.db.connectionLimit})`, core._allConnections.length <= config.db.connectionLimit, `open connections=${core._allConnections.length}`);
    const charset = await db.query('SELECT @@character_set_client AS cs, @@collation_connection AS coll');
    record('Pool', 'Connection uses utf8mb4', /utf8mb4/.test(charset[0].cs), `${charset[0].cs}`);
    const params = await db.query('SELECT ? AS echo', ["O'Brien; DROP TABLE users;--"]);
    record('Pool', 'Placeholders treat input as data (no SQL injection)', params[0].echo === "O'Brien; DROP TABLE users;--", `echo=${params[0].echo}`);

    // ---------- recovery after connections are cut ----------
    const mysql = require(path.join(BACKEND, 'node_modules/mysql2/promise'));
    const adminConn = await mysql.createConnection({ host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password, database: config.db.database });
    const killed = core._allConnections.toArray().map((c) => c.threadId);
    for (const id of killed) {
      try {
        await adminConn.query('KILL CONNECTION ?', [id]);
      } catch (e) {
        /* already gone */
      }
    }
    await sleep(300);
    const afterKill = [];
    for (let i = 0; i < 5; i += 1) afterKill.push((await request(PORT, 'GET', '/api/health/db')).status);
    record('Recovery', `Server-side kill of all ${killed.length} pooled connections -> next requests succeed`, afterKill.every((s) => s === 200), `statuses=${afterKill.join(',')}`);
    await adminConn.end();

    // ---------- centralized error handler (unit test) ----------
    const express = require(path.join(BACKEND, 'node_modules/express'));
    const errorHandler = require(path.join(BACKEND, 'src/middleware/errorHandler'));
    const ApiError = require(path.join(BACKEND, 'src/utils/ApiError'));
    const asyncHandler = require(path.join(BACKEND, 'src/utils/asyncHandler'));
    const te = express();
    te.get('/sync', () => {
      throw new Error('sync boom');
    });
    te.get('/async', async () => {
      throw new Error('async boom');
    });
    te.get('/wrapped', asyncHandler(async () => {
      throw new Error('wrapped boom');
    }));
    te.get('/api-error', () => {
      throw new ApiError(422, 'Validation failed', [{ field: 'phone' }]);
    });
    te.get('/db-table', async () => {
      await db.query('SELECT id FROM pbs_table_that_does_not_exist');
    });
    te.get('/db-denied', () => {
      const e = new Error("Access denied for user 'pbs_probe_user'@'localhost' (using password: YES)");
      Object.assign(e, { code: 'ER_ACCESS_DENIED_ERROR', errno: 1045, sqlState: '28000', sqlMessage: e.message });
      throw e;
    });
    te.use(errorHandler);
    const ts = await new Promise((res) => {
      const s = te.listen(5058, () => res(s));
    });
    for (const p of ['/sync', '/async', '/wrapped']) {
      r = await request(5058, 'GET', p);
      record('Error handler', `${p} throw -> 500 JSON (dev shows message+stack)`, r.status === 500 && r.json?.success === false && !!r.json?.stack, `${r.status} message=${r.json?.message}`);
    }
    r = await request(5058, 'GET', '/api-error');
    record('Error handler', 'ApiError(422) -> 422 with details', r.status === 422 && r.json?.message === 'Validation failed' && Array.isArray(r.json?.details), `${r.status} ${r.text}`);
    const logStart = logs.length;
    r = await request(5058, 'GET', '/db-table');
    record('Error handler', 'Real SQL error -> 500 generic message, no SQL text sent', r.status === 500 && r.json?.message === 'A database error occurred' && !r.text.includes('pbs_table_that_does_not_exist'), `${r.status} ${r.text}`);
    r = await request(5058, 'GET', '/db-denied');
    const newLogs = logs.slice(logStart).join('\n');
    record('Error handler', 'Access-denied DB error: no username in response or log', r.status === 500 && !r.text.includes('pbs_probe_user') && !newLogs.includes('pbs_probe_user'), `${r.status} ${r.text}`);
    config.isProduction = true;
    r = await request(5058, 'GET', '/sync');
    record('Error handler', 'Production: 500 hides message and stack', r.status === 500 && r.json?.message === 'Internal server error' && !r.json?.stack, `${r.status} ${r.text}`);
    r = await request(5058, 'GET', '/api-error');
    record('Error handler', 'Production: 4xx message still shown', r.status === 422 && r.json?.message === 'Validation failed', `${r.status}`);
    config.isProduction = false;
    ts.close();

    // ---------- credentials: wrong login + fake secret ----------
    const SECRET = 'Pr0be-S3cret-Value-91';
    const FAKEUSER = 'pbs_probe_user';
    const cred = await runChild(['server.js'], { PORT: '5056', DB_USER: FAKEUSER, DB_PASSWORD: SECRET }, 2500, () => request(5056, 'GET', '/api/health/db'));
    const cx = cred.extra;
    record('Credentials', 'Wrong DB login -> 503 with safe reason', cx.status === 503 && cx.json?.data?.errorCode === 'ER_ACCESS_DENIED_ERROR', `${cx.status} ${cx.text}`);
    record('Credentials', 'Response contains no password / username / host', !cx.text.includes(SECRET) && !cx.text.includes(FAKEUSER) && !cx.text.includes('localhost'), '');
    record('Credentials', 'Server logs contain no password', !cred.output.includes(SECRET), '');
    record('Credentials', 'Server logs contain no DB username', !cred.output.includes(FAKEUSER), cred.output.split('\n').filter((l) => l.includes(FAKEUSER)).join(' | ').trim() || 'none');

    const down = await runChild(['server.js'], { PORT: '5060', DB_PORT: '3399' }, 2500, () => request(5060, 'GET', '/api/health/db'));
    record('Recovery', 'MariaDB unreachable -> API stays up, /api/health/db returns 503 ECONNREFUSED', down.extra.status === 503 && down.extra.json?.data?.errorCode === 'ECONNREFUSED', `${down.extra.status} ${down.extra.json?.data?.reason}`);

    const pw = config.db.password;
    const allBodies = bodies.join('\n');
    record('Credentials', 'Real run: no response body contains DB user/password', (!pw || !allBodies.includes(pw)) && !allBodies.includes(`"${config.db.user}"`), `checked ${bodies.length} responses`);
    record('Credentials', 'Real run: logs contain no DB password', !pw || !logs.join('\n').includes(pw), pw ? 'password set' : 'DB_PASSWORD is empty locally');

    // ---------- graceful shutdown ----------
    const sd = await runChild(['-e', "process.env.PORT='5057';require('./server.js');setTimeout(()=>process.emit('SIGINT'),1500);"], {}, 100);
    let portClosed = false;
    try {
      await request(5057, 'GET', '/api/health');
    } catch (e) {
      portClosed = e.code === 'ECONNREFUSED';
    }
    record('Shutdown', 'SIGINT -> logs shutdown and exits with code 0', sd.exitInfo?.code === 0 && /SIGINT received/.test(sd.output), `exit=${sd.exitInfo?.code} after ${sd.exitInfo?.ms}ms`);
    record('Shutdown', 'Exits quickly (not by the 10 s force timer)', sd.exitInfo && sd.exitInfo.ms < 8000, `${sd.exitInfo?.ms}ms`);
    record('Shutdown', 'Port released after shutdown', portClosed, '');
    const dbl = await runChild(['-e', "process.env.PORT='5059';require('./server.js');setTimeout(()=>{process.emit('SIGINT');process.emit('SIGINT');},1500);"], {}, 100);
    const shutdownMessages = (dbl.output.match(/received, shutting down/g) || []).length;
    record('Shutdown', 'Double Ctrl+C handled cleanly (single shutdown, exit 0)', dbl.exitInfo?.code === 0 && shutdownMessages === 1, `exit=${dbl.exitInfo?.code}; messages=${shutdownMessages}`);

    // ---------- schema untouched (schema.sql + approved migrations) ----------
    const schemaPath = path.join(ROOT, 'database/schema.sql');
    const sha = crypto.createHash('sha256').update(fs.readFileSync(schemaPath)).digest('hex');
    record('Schema', 'database/schema.sql identical to your original upload', sha === ORIGINAL_SCHEMA_SHA256, sha.slice(0, 16));
    const migrationsDir = path.join(ROOT, 'database/migrations');
    // The migration runner's own tracking table (scripts/migrate.js) is part of the expected schema too.
    const { TRACKING_TABLE_SQL } = require('../scripts/migrate');
    // Reviewed Prisma feature migrations after the 0_init baseline (0_init itself equals
    // schema.sql + 001 + 002). They are written in the same plain SQL style.
    const prismaMigrationsDir = path.join(ROOT, 'backend/prisma/migrations');
    const featureMigrations = fs
      .readdirSync(prismaMigrationsDir)
      .filter((d) => /^\d{14}_/.test(d))
      .sort()
      .map((d) => fs.readFileSync(path.join(prismaMigrationsDir, d, 'migration.sql'), 'utf8'));
    const sqlTexts = [
      fs.readFileSync(schemaPath, 'utf8'),
      ...fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort().map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8')),
      TRACKING_TABLE_SQL,
      ...featureMigrations,
    ];
    const expected = {};
    let expectedFks = 0;
    for (const sql of sqlTexts) {
      expectedFks += (sql.match(/FOREIGN KEY/g) || []).length;
      let current = null;
      let altering = null;
      for (const line of sql.split(/\r?\n/)) {
        const m = line.match(/^CREATE TABLE (?:IF NOT EXISTS )?(\w+)/);
        if (m) {
          current = m[1];
          expected[current] = [];
          continue;
        }
        // Migrations may add columns: "ALTER TABLE t" followed by "  ADD COLUMN [IF NOT EXISTS] c ... [AFTER other]".
        const alter = line.match(/^ALTER TABLE (\w+)/);
        if (alter) altering = alter[1];
        const add = altering && line.match(/ADD COLUMN (?:IF NOT EXISTS )?([a-z_][a-z0-9_]*) .*?(?: AFTER ([a-z_][a-z0-9_]*))?[,;]\s*$/);
        if (add) {
          const list = expected[altering];
          list.splice(add[2] ? list.indexOf(add[2]) + 1 : list.length, 0, add[1]);
        }
        if (altering && /;\s*$/.test(line)) altering = null;
        if (current && /^\) ENGINE/.test(line)) {
          current = null;
          continue;
        }
        const c = current && line.match(/^ {2}([a-z_][a-z0-9_]*) [A-Z]/);
        if (c) expected[current].push(c[1]);
      }
    }
    // _prisma_migrations is Prisma Migrate's own history table (the test database is built
    // with `prisma migrate deploy`); it is bookkeeping, not part of the application schema.
    const cols = await db.query("SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> '_prisma_migrations' ORDER BY TABLE_NAME, ORDINAL_POSITION");
    const actual = {};
    for (const row of cols) (actual[row.t] = actual[row.t] || []).push(row.c);
    const missing = Object.keys(expected).filter((tb) => !actual[tb]);
    const extra = Object.keys(actual).filter((tb) => !expected[tb]);
    const colDiff = Object.keys(expected).filter((tb) => actual[tb] && expected[tb].join(',') !== actual[tb].join(','));
    record('Schema', `All ${Object.keys(expected).length} tables exist (schema.sql + migrations), none extra`, !missing.length && !extra.length, `missing=[${missing}] extra=[${extra}]`);
    record('Schema', 'Every table has exactly the expected columns (same order)', !colDiff.length, colDiff.length ? `differs: ${colDiff.join(', ')}` : `${cols.length} columns checked`);
    const fks = await db.query('SELECT COUNT(*) AS n FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()');
    record('Schema', 'Foreign key count matches schema.sql + migrations', Number(fks[0].n) === expectedFks, `db=${fks[0].n} expected=${expectedFks}`);
  } finally {
    console.log = origLog;
    console.error = origError;
  }

  assert.equal(results.length, 46, `expected 46 Phase 3 checks, got ${results.length}`);
  for (const x of results) {
    await t.test(`[${x.group}] ${x.name}`, () => assert.ok(x.pass, x.detail));
  }
});
