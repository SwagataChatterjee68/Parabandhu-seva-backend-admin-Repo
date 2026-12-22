// Compares a live database with the Prisma baseline file WITHOUT any extra database.
//
// The baseline (prisma/migrations/0_init/migration.sql) is SHOW CREATE TABLE output
// with the foreign keys moved into ALTER TABLE statements. So the same text, read
// from a live database with SHOW CREATE TABLE, must be identical line for line:
// every column (type, unsigned, length, default, ON UPDATE, collation, JSON_VALID),
// every key/index, every CHECK constraint, engine and table collation, and every
// foreign key with its ON DELETE / ON UPDATE rule. Read-only.
const { normalizeCreate } = require('./schemaSnapshot');

const FK_LINE = /^\s*CONSTRAINT `\w+` FOREIGN KEY /;

const splitCreate = (createSql) => {
  const lines = createSql.split(/\r?\n/);
  const body = lines.slice(1, -1).map((l) => l.replace(/,$/, ''));
  return {
    head: lines[0],
    tail: lines[lines.length - 1].replace(/;$/, ''),
    body: body.filter((l) => !FK_LINE.test(l)),
    fks: body.filter((l) => FK_LINE.test(l)).map((l) => l.trim()),
  };
};

// { tableName: { head, body[], tail, fks[] } } from the baseline file.
const parseBaselineTables = (sql) => {
  const tables = {};
  const lines = sql.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const start = lines[i].match(/^CREATE TABLE `(\w+)` \($/);
    if (start) {
      const block = [lines[i]];
      while (!lines[i].startsWith(')')) { i += 1; block.push(lines[i]); }
      tables[start[1]] = { ...splitCreate(block.join('\n')), fks: [] };
      continue;
    }
    const alter = lines[i].match(/^ALTER TABLE `(\w+)`$/);
    if (alter) {
      for (i += 1; i < lines.length; i += 1) {
        const add = lines[i].match(/^\s+ADD (CONSTRAINT `\w+` FOREIGN KEY .*?)[,;]$/);
        if (!add) break;
        tables[alter[1]].fks.push(add[1]);
        if (lines[i].endsWith(';')) break;
      }
    }
  }
  return tables;
};

const readLiveTables = async (conn, database) => {
  const [rows] = await conn.query(
    "SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME <> '_prisma_migrations' ORDER BY TABLE_NAME",
    [database]
  );
  const tables = {};
  for (const { t } of rows) {
    const [[row]] = await conn.query(`SHOW CREATE TABLE \`${database}\`.\`${t}\``);
    tables[t] = splitCreate(normalizeCreate(row['Create Table']));
  }
  return tables;
};

// Structured differences: what the live database lacks or has in addition.
const compareTables = (expected, live) => {
  const result = { missingTables: [], extraTables: [], tables: {} };
  for (const t of Object.keys(expected).sort()) {
    if (!live[t]) { result.missingTables.push(t); continue; }
    const e = expected[t];
    const l = live[t];
    const d = { missingLines: [], extraLines: [], missingForeignKeys: [], extraForeignKeys: [], orderDiffers: false, tableOptions: null };
    const lSet = new Set(l.body);
    const eSet = new Set(e.body);
    d.missingLines = e.body.filter((x) => !lSet.has(x)).map((x) => x.trim());
    d.extraLines = l.body.filter((x) => !eSet.has(x)).map((x) => x.trim());
    const lf = new Set(l.fks);
    const ef = new Set(e.fks);
    d.missingForeignKeys = e.fks.filter((x) => !lf.has(x));
    d.extraForeignKeys = l.fks.filter((x) => !ef.has(x));
    if (!d.missingLines.length && !d.extraLines.length && e.body.join('\n') !== l.body.join('\n')) d.orderDiffers = true;
    if (e.tail !== l.tail) d.tableOptions = { expected: e.tail, live: l.tail };
    if (d.missingLines.length || d.extraLines.length || d.missingForeignKeys.length || d.extraForeignKeys.length || d.orderDiffers || d.tableOptions) {
      result.tables[t] = d;
    }
  }
  result.extraTables = Object.keys(live).filter((t) => !expected[t]).sort();
  return result;
};

const isIdentical = (r) => !r.missingTables.length && !r.extraTables.length && !Object.keys(r.tables).length;

module.exports = { splitCreate, parseBaselineTables, readLiveTables, compareTables, isIdentical };
