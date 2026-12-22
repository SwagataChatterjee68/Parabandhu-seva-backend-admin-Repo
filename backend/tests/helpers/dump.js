// mysqldump of a disposable *_test database, for the migration tooling tests.
// Uses the XAMPP client by default (MYSQLDUMP_PATH overrides). The password is passed
// through the MYSQL_PWD environment variable only, never on the command line or in output.
const { spawnSync } = require('child_process');
const config = require('../../src/config/env');

const MYSQLDUMP = process.env.MYSQLDUMP_PATH || 'C:\\xampp\\mysql\\bin\\mysqldump.exe';

const dumpDatabase = (database, file) => {
  if (!/^[A-Za-z0-9_]+_test$/.test(database)) throw new Error(`dump helper is for *_test databases only, not ${database}`);
  const r = spawnSync(MYSQLDUMP, [
    `--host=${config.db.host}`, `--port=${config.db.port}`, `--user=${config.db.user}`,
    '--single-transaction', '--routines', '--triggers', '--events', '--hex-blob', '--default-character-set=utf8mb4',
    `--result-file=${file}`, database,
  ], { env: { ...process.env, MYSQL_PWD: config.db.password }, encoding: 'utf8' });
  if (r.error) throw new Error(`mysqldump not available at ${MYSQLDUMP} (set MYSQLDUMP_PATH): ${r.error.message}`);
  if (r.status !== 0) throw new Error(`mysqldump failed: ${(r.stderr || '').split('\n')[0]}`);
  return file;
};

module.exports = { dumpDatabase, MYSQLDUMP };
