// Restoring a mysqldump into a temporary *_test database and comparing databases.
// Shared by scripts/backup-verify.js and scripts/prisma-deploy.js.
// The functions take an open server connection (no default database, multipleStatements on).
//
// SINGLE-DATABASE POLICY (Phase 6.2): temporary databases are no longer permitted, so
// assertTempName() ALWAYS refuses. createDatabase, dropDatabase and restoreInto call it
// before sending any SQL, so a backup can no longer be restore-tested on this server.
const fs = require('fs');
const { snapshot, diffSnapshots } = require('./schemaSnapshot');
const { refuseOtherDatabase } = require('../../src/config/databasePolicy');

const assertTempName = (name) => refuseOtherDatabase(name, 'create, use or drop the temporary');

// Reads and checks a dump file. expectDatabase: the database it must have been taken from.
const readDump = (file, { expectDatabase } = {}) => {
  if (!file || !fs.existsSync(file)) throw new Error(`Backup file not found: ${file || '(none given)'}`);
  const sql = fs.readFileSync(file, 'utf8');
  if (/^\s*(CREATE\s+DATABASE|USE\s)/im.test(sql)) throw new Error('The dump contains CREATE DATABASE / USE. Take it WITHOUT --databases so it can be restored safely elsewhere.');
  if (/^\s*DELIMITER\s/im.test(sql)) throw new Error('The dump contains DELIMITER blocks; this tool cannot restore it.');
  if (!/-- Dump completed/.test(sql)) throw new Error('The dump does not end with "-- Dump completed": it is incomplete.');
  if (expectDatabase) {
    const header = sql.match(/^-- Host: .*Database: (\S+)/m);
    if (!header || header[1] !== expectDatabase) {
      throw new Error(`The dump was taken from database "${header ? header[1] : 'unknown'}", not "${expectDatabase}"`);
    }
  }
  return sql;
};

const createDatabase = async (conn, name) => {
  assertTempName(name);
  await conn.query(`DROP DATABASE IF EXISTS \`${name}\``);
  await conn.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
};

const dropDatabase = async (conn, name) => {
  assertTempName(name);
  await conn.query(`DROP DATABASE IF EXISTS \`${name}\``);
};

const restoreInto = async (conn, name, sql) => {
  await createDatabase(conn, name);
  await conn.query(`USE \`${name}\``);
  await conn.query(sql);
  await conn.query('USE information_schema');
};

const rowCounts = async (conn, database) => {
  const [tables] = await conn.query("SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME", [database]);
  const out = {};
  for (const { t } of tables) out[t] = Number((await conn.query(`SELECT COUNT(*) AS n FROM \`${database}\`.\`${t}\``))[0][0].n);
  return out;
};

// Structure (every table, column, index, FK, CHECK, SHOW CREATE TABLE) and row counts.
const compareDatabases = async (conn, a, b, { rows = true } = {}) => {
  const structure = diffSnapshots(await snapshot(conn, a), await snapshot(conn, b), [a, b]);
  let rowDifferences = [];
  if (rows) {
    const ra = await rowCounts(conn, a);
    const rb = await rowCounts(conn, b);
    rowDifferences = [...new Set([...Object.keys(ra), ...Object.keys(rb)])].filter((t) => ra[t] !== rb[t]).map((t) => `${t}: ${a}=${ra[t]} ${b}=${rb[t]}`);
  }
  return { identical: !structure.length && !rowDifferences.length, structure, rowDifferences };
};

const databaseExists = async (conn, name) =>
  Number((await conn.query('SELECT COUNT(*) AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [name]))[0][0].n) > 0;

module.exports = { assertTempName, readDump, createDatabase, dropDatabase, restoreInto, rowCounts, compareDatabases, databaseExists };
