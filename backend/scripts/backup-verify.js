// Proves that a mysqldump backup of the application database can be restored.
//
//   npm run db:backup-verify -- "D:\Backups\parabandhu_seva\parabandhu_seva_YYYY-MM-DD.sql"
//
// Steps (the application database itself is only READ):
//   1. Refuses dumps that contain CREATE DATABASE / USE (they could overwrite the real
//      database when restored), DELIMITER blocks, incomplete dumps, and dumps taken
//      from a different database than DB_NAME.
//   2. Restores the dump into a TEMPORARY database <DB_NAME>_restorecheck_test.
//   3. Compares it with DB_NAME: full structure (every table, column, index, foreign
//      key, CHECK, ON UPDATE, JSON_VALID, SHOW CREATE TABLE) and every table's row count.
//   4. Always drops the temporary database again, also on failure.
// Run it right after taking the backup, before anything else changes the database.
const config = require('../src/config/env');
const { serverConnection } = require('./lib/throwawayDatabase');
const { readDump, restoreInto, dropDatabase, compareDatabases, rowCounts } = require('./lib/restoreCompare');

const verify = async (dumpFile, { source = config.db.database, log = console.log } = {}) => {
  const sql = readDump(dumpFile, { expectDatabase: source });
  const scratch = `${source.replace(/_test$/, '')}_restorecheck_test`;
  log(`[backup-verify] Restoring ${dumpFile} into temporary database ${scratch}`);
  const conn = await serverConnection();
  try {
    await restoreInto(conn, scratch, sql);
    await conn.query('START TRANSACTION READ ONLY');
    const result = await compareDatabases(conn, source, scratch);
    const counts = await rowCounts(conn, scratch);
    await conn.query('ROLLBACK');
    const tables = Object.keys(counts).length;
    const total = Object.values(counts).reduce((s, n) => s + n, 0);
    result.structure.forEach((d) => log(`  structure: ${d}`));
    result.rowDifferences.forEach((d) => log(`  rows: ${d}`));
    log(result.identical
      ? `[backup-verify] OK: the backup restores to an identical database (${tables} tables, ${total} rows)`
      : '[backup-verify] FAILED: the restored backup differs (see above). Do not rely on this backup.');
    return { ok: result.identical, tables, rows: total, structure: result.structure, rowDifferences: result.rowDifferences };
  } finally {
    try {
      await dropDatabase(conn, scratch);
      log(`[backup-verify] Temporary database ${scratch} dropped`);
    } finally {
      await conn.end();
    }
  }
};

if (require.main === module) {
  verify(process.argv[2])
    .then((r) => process.exit(r.ok ? 0 : 1))
    .catch((err) => {
      console.error(`[backup-verify] Failed: ${err.code || ''} ${err.message}`);
      process.exit(1);
    });
}

module.exports = { verify };
