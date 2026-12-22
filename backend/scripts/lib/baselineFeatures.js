// The database features Prisma's schema language cannot express (CHECK constraints,
// ON UPDATE CURRENT_TIMESTAMP columns, JSON_VALID checks), read either from the
// baseline migration SQL or from a live database. Used to prove they are identical.
const JSON_CHECK = /^json_valid\(`(\w+)`\)$/i;

// From prisma/migrations/0_init/migration.sql (SHOW CREATE TABLE format).
const parseBaselineFeatures = (sql) => {
  const checks = [];
  const onUpdate = [];
  const json = [];
  let table = null;
  for (const line of sql.split(/\r?\n/)) {
    const start = line.match(/^CREATE TABLE `(\w+)` \($/);
    if (start) { table = start[1]; continue; }
    if (!table) continue;
    if (line.startsWith(')')) { table = null; continue; }
    const check = line.match(/^\s+CONSTRAINT `(\w+)` CHECK \((.*)\),?$/);
    if (check) { checks.push(`${table}.${check[1]}: ${check[2]}`); continue; }
    const column = line.match(/^\s+`(\w+)` /);
    if (!column) continue;
    if (/ ON UPDATE current_timestamp/i.test(line)) onUpdate.push(`${table}.${column[1]}`);
    if (new RegExp(`CHECK \\(json_valid\\(\`${column[1]}\`\\)\\)`, 'i').test(line)) json.push(`${table}.${column[1]}`);
  }
  return { checks: checks.sort(), onUpdate: onUpdate.sort(), json: json.sort() };
};

// From information_schema of a live database (read-only).
const readDatabaseFeatures = async (conn, database) => {
  const [allChecks] = await conn.query(
    'SELECT TABLE_NAME AS t, CONSTRAINT_NAME AS n, CHECK_CLAUSE AS c FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = ?',
    [database]
  );
  const [onUpd] = await conn.query(
    "SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND EXTRA LIKE '%on update%'",
    [database]
  );
  const checks = [];
  const json = [];
  for (const r of allChecks) {
    const m = r.c.match(JSON_CHECK);
    if (m && m[1] === r.n) json.push(`${r.t}.${m[1]}`);
    else checks.push(`${r.t}.${r.n}: ${r.c}`);
  }
  return { checks: checks.sort(), onUpdate: onUpd.map((r) => `${r.t}.${r.c}`).sort(), json: json.sort() };
};

const diffFeatures = (a, b, labels = ['A', 'B']) => {
  const diffs = [];
  for (const kind of ['checks', 'onUpdate', 'json']) {
    const setA = new Set(a[kind]);
    const setB = new Set(b[kind]);
    for (const x of a[kind]) if (!setB.has(x)) diffs.push(`${kind}: only in ${labels[0]}: ${x}`);
    for (const x of b[kind]) if (!setA.has(x)) diffs.push(`${kind}: only in ${labels[1]}: ${x}`);
  }
  return diffs;
};

module.exports = { parseBaselineFeatures, readDatabaseFeatures, diffFeatures };
