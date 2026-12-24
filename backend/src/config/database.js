// MariaDB connection pool (using the mysql2 driver's promise API).
//
// A "pool" keeps a few open connections and reuses them, which is much
// faster than opening a new connection for every query.
//
// Usage elsewhere in the app:
//   const { query } = require('../config/database');
//   const rows = await query('SELECT id, full_name FROM users WHERE id = ?', [userId]);
//
// Always use "?" placeholders for values - never build SQL by joining
// strings - so user input cannot inject SQL.
const mysql = require('mysql2/promise');
const config = require('./env');
const { sslOption } = require('./databaseSsl');

const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  ssl: sslOption(config.db.sslCa),
  connectionLimit: config.db.connectionLimit,
  waitForConnections: true,
  queueLimit: 0,
  connectTimeout: 10000,
  charset: 'utf8mb4', // matches the schema (emoji and all Indian scripts)
  // Our ids are BIGINT UNSIGNED: return them as numbers while they are small
  // enough for JavaScript, and as strings if they ever get too large.
  supportBigNumbers: true,
  // DECIMAL money columns stay as strings (e.g. "199.00") so no precision is lost.
  decimalNumbers: false,
  // JavaScript Dates are sent to / read from MariaDB as UTC (see SESSION_SETUP_SQL).
  timezone: 'Z',
});

// Single-database policy: during automated tests (NODE_ENV=test) the pool may not
// open any connection. Every query, execute, getConnection and transaction goes
// through the core pool's getConnection, so blocking it there covers every caller
// (including services that use `pool` directly). Nothing is sent to the server.
const { assertDatabaseAccessAllowed, isTestRun } = require('./databasePolicy');

if (isTestRun()) {
  pool.pool.getConnection = (cb) => {
    let refusal;
    try {
      assertDatabaseAccessAllowed();
    } catch (err) {
      refusal = err;
    }
    // Always refuses in a test run; the callback is never left pending.
    process.nextTick(() => cb(refusal || new Error('[database-policy] database access refused during tests')));
  };
}

// Settings applied to every new pooled connection (approved decision D5): strict
// SQL mode and UTC. Defined once in ./dbSession.js and shared with the Prisma pool.
const { SESSION_SETUP_SQL } = require('./dbSession');

pool.pool.on('connection', (conn) => {
  // Runs before any other query on this connection (queries are queued in order).
  conn.query(SESSION_SETUP_SQL, (err) => {
    if (err) console.error(`[db] Failed to apply session settings: ${err.code || ''}`);
  });
});

// Turns low-level driver errors into a short, safe explanation.
// It never includes the host, user name or password.
const describeDbError = (err) => {
  switch (err && err.code) {
    case 'ECONNREFUSED':
      return 'Database server refused the connection. Is MySQL started in XAMPP?';
    case 'ETIMEDOUT':
      return 'Timed out connecting to the database server.';
    case 'ENOTFOUND':
      return 'Database host could not be found. Check DB_HOST in .env.';
    case 'ER_ACCESS_DENIED_ERROR':
      return 'Database login was rejected. Check DB_USER / DB_PASSWORD in .env.';
    case 'ER_BAD_DB_ERROR':
      return 'The database does not exist. Check DB_NAME in .env or import database/schema.sql.';
    default:
      return 'Could not connect to the database.';
  }
};

// True if an error came from the database driver / MariaDB.
const isDbError = (err) =>
  Boolean(err && (err.sqlState || err.sqlMessage || /^(ER_|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|PROTOCOL_)/.test(err.code || '')));

// Builds a log line for a database error. MariaDB's "access denied"
// messages include the DB user name and host, so for those we log only
// the safe explanation. Other errors keep their message for debugging.
const dbErrorLogLine = (err) => {
  const code = (err && err.code) || 'UNKNOWN';
  if (/DENIED/.test(code)) return `${code}: ${describeDbError(err)}`;
  return `${code}: ${err && err.message}`;
};

// Runs a parameterized query and returns the rows.
const query = async (sql, params = []) => {
  const [rows] = await pool.execute(sql, params);
  return rows;
};

// Same as query() but uses client-side escaping instead of a prepared statement.
// Still fully parameterized ("?" values are escaped by the driver). Used for
// list queries with LIMIT ? OFFSET ?, which some server versions reject as
// prepared-statement parameters.
const queryText = async (sql, params = []) => {
  const [rows] = await pool.query(sql, params);
  return rows;
};

// Gets a single connection, for work that needs a transaction:
//   const conn = await getConnection();
//   try { await conn.beginTransaction(); ...; await conn.commit(); }
//   catch (e) { await conn.rollback(); throw e; }
//   finally { conn.release(); }
const getConnection = () => pool.getConnection();

// Runs fn(conn) inside a transaction: commits if fn succeeds, rolls back if it throws.
//   const result = await withTransaction(async (conn) => { await conn.execute(...); return x; });
const withTransaction = async (fn) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch (e) {
      // connection may already be broken; the original error matters more
    }
    throw err;
  } finally {
    conn.release();
  }
};

// Used by the health check and at server startup.
const checkConnection = async () => {
  const startedAt = Date.now();
  const [rows] = await pool.query('SELECT VERSION() AS version');
  return { version: rows[0].version, responseTimeMs: Date.now() - startedAt };
};

// Closes all pooled connections (used on server shutdown).
const closePool = () => pool.end();

module.exports = {
  pool,
  query,
  queryText,
  getConnection,
  withTransaction,
  checkConnection,
  closePool,
  describeDbError,
  isDbError,
  dbErrorLogLine,
};
