// Read-only snapshot of a database's complete structure, used to prove that two
// databases are identical (Prisma phase P2: baseline vs. the SQL migration history).
//
// It reads information_schema and SHOW CREATE TABLE only; it never changes anything.
// Prisma's own bookkeeping table (_prisma_migrations) is ignored, because it exists
// only in databases managed by `prisma migrate`.
const IGNORED_TABLES = new Set(['_prisma_migrations']);

const sortRows = (rows) => rows.map((r) => JSON.stringify(r)).sort();

// SHOW CREATE TABLE with the AUTO_INCREMENT counter removed (that is data, not structure).
const normalizeCreate = (sql) => sql.replace(/ AUTO_INCREMENT=\d+/, '');

const snapshot = async (conn, database) => {
  const q = async (sql, params = [database]) => (await conn.query(sql, params))[0];
  const keep = (rows) => rows.filter((r) => !IGNORED_TABLES.has(r.TABLE_NAME));

  const tables = keep(await q(
    `SELECT TABLE_NAME, TABLE_TYPE, ENGINE, ROW_FORMAT, TABLE_COLLATION, CREATE_OPTIONS, TABLE_COMMENT
       FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`
  ));
  const columns = keep(await q(
    `SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_DEFAULT, IS_NULLABLE, DATA_TYPE,
            CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE, DATETIME_PRECISION,
            CHARACTER_SET_NAME, COLLATION_NAME, COLUMN_TYPE, COLUMN_KEY, EXTRA, COLUMN_COMMENT,
            IS_GENERATED, GENERATION_EXPRESSION
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?`
  ));
  const indexes = keep(await q(
    `SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, SUB_PART, COLLATION,
            NULLABLE, INDEX_TYPE, INDEX_COMMENT
       FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ?`
  ));
  const constraints = keep(await q(
    `SELECT TABLE_NAME, CONSTRAINT_NAME, CONSTRAINT_TYPE
       FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ?`
  ));
  const foreignKeys = keep(await q(
    `SELECT rc.TABLE_NAME, rc.CONSTRAINT_NAME, rc.REFERENCED_TABLE_NAME, rc.UPDATE_RULE, rc.DELETE_RULE,
            rc.MATCH_OPTION, k.COLUMN_NAME, k.ORDINAL_POSITION, k.REFERENCED_COLUMN_NAME
       FROM information_schema.REFERENTIAL_CONSTRAINTS rc
       JOIN information_schema.KEY_COLUMN_USAGE k
         ON k.CONSTRAINT_SCHEMA = rc.CONSTRAINT_SCHEMA AND k.TABLE_NAME = rc.TABLE_NAME
        AND k.CONSTRAINT_NAME = rc.CONSTRAINT_NAME
      WHERE rc.CONSTRAINT_SCHEMA = ?`
  ));
  const checks = keep(await q(
    `SELECT TABLE_NAME, CONSTRAINT_NAME, CHECK_CLAUSE
       FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ?`
  ));
  const otherObjects = {
    views: (await q('SELECT TABLE_NAME FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?')).map((r) => r.TABLE_NAME),
    triggers: (await q('SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?')).map((r) => r.TRIGGER_NAME),
    routines: (await q('SELECT ROUTINE_NAME FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ?')).map((r) => r.ROUTINE_NAME),
    events: (await q('SELECT EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ?')).map((r) => r.EVENT_NAME),
  };

  const createTable = {};
  for (const { TABLE_NAME: t } of tables) {
    const [[row]] = await conn.query(`SHOW CREATE TABLE \`${database}\`.\`${t}\``);
    createTable[t] = normalizeCreate(row['Create Table']);
  }

  return {
    tables: sortRows(tables),
    columns: sortRows(columns),
    indexes: sortRows(indexes),
    constraints: sortRows(constraints),
    foreignKeys: sortRows(foreignKeys),
    checks: sortRows(checks),
    otherObjects,
    createTable,
  };
};

// Every difference between two snapshots, as readable lines (empty = identical).
const diffSnapshots = (a, b, labels = ['A', 'B']) => {
  const diffs = [];
  for (const part of ['tables', 'columns', 'indexes', 'constraints', 'foreignKeys', 'checks']) {
    const setA = new Set(a[part]);
    const setB = new Set(b[part]);
    for (const r of a[part]) if (!setB.has(r)) diffs.push(`${part}: only in ${labels[0]}: ${r}`);
    for (const r of b[part]) if (!setA.has(r)) diffs.push(`${part}: only in ${labels[1]}: ${r}`);
  }
  for (const kind of Object.keys(a.otherObjects)) {
    if (JSON.stringify(a.otherObjects[kind]) !== JSON.stringify(b.otherObjects[kind])) {
      diffs.push(`${kind}: ${labels[0]}=${JSON.stringify(a.otherObjects[kind])} ${labels[1]}=${JSON.stringify(b.otherObjects[kind])}`);
    }
  }
  const names = new Set([...Object.keys(a.createTable), ...Object.keys(b.createTable)]);
  for (const t of [...names].sort()) {
    if (a.createTable[t] !== b.createTable[t]) diffs.push(`SHOW CREATE TABLE differs: ${t}`);
  }
  return diffs;
};

module.exports = { snapshot, diffSnapshots, normalizeCreate, IGNORED_TABLES };
