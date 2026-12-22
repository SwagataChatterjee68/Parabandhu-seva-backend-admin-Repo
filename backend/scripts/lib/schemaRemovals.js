// What a migration REMOVED or redefined, by comparing schemaSnapshot() before and after.
// Used to stop a migration that silently loses MariaDB features Prisma cannot see
// (CHECK, ON UPDATE CURRENT_TIMESTAMP, JSON_VALID) or other structure.
const parse = (rows) => rows.map((r) => JSON.parse(r));

const removals = (before, after) => {
  const out = { tables: [], columns: [], indexes: [], foreignKeys: [], checks: [], onUpdate: [], json: [], enumValues: [], changedColumns: [] };
  const tablesAfter = new Set(parse(after.tables).map((t) => t.TABLE_NAME));
  out.tables = parse(before.tables).map((t) => t.TABLE_NAME).filter((t) => !tablesAfter.has(t));
  const gone = new Set(out.tables);

  const colsAfter = new Map(parse(after.columns).map((c) => [`${c.TABLE_NAME}.${c.COLUMN_NAME}`, c]));
  for (const c of parse(before.columns)) {
    if (gone.has(c.TABLE_NAME)) continue;
    const key = `${c.TABLE_NAME}.${c.COLUMN_NAME}`;
    const a = colsAfter.get(key);
    if (!a) { out.columns.push(key); continue; }
    if (/on update/i.test(c.EXTRA) && !/on update/i.test(a.EXTRA)) out.onUpdate.push(key);
    const enumOf = (t) => (t.match(/^enum\((.*)\)$/) || [])[1];
    if (enumOf(c.COLUMN_TYPE)) {
      const after = new Set((enumOf(a.COLUMN_TYPE) || '').split(','));
      for (const v of enumOf(c.COLUMN_TYPE).split(',')) if (!after.has(v)) out.enumValues.push(`${key} ${v}`);
    }
    for (const field of ['COLUMN_TYPE', 'IS_NULLABLE', 'COLUMN_DEFAULT', 'EXTRA', 'COLLATION_NAME']) {
      if (c[field] !== a[field]) { out.changedColumns.push(`${key} ${field}: ${c[field]} -> ${a[field]}`); }
    }
  }

  const idx = (rows) => new Set(parse(rows).filter((i) => !gone.has(i.TABLE_NAME)).map((i) => `${i.TABLE_NAME}.${i.INDEX_NAME}`));
  const idxAfter = idx(after.indexes);
  out.indexes = [...idx(before.indexes)].filter((k) => !idxAfter.has(k));

  const fk = (rows) => new Set(parse(rows).filter((f) => !gone.has(f.TABLE_NAME)).map((f) => `${f.TABLE_NAME}.${f.CONSTRAINT_NAME} ${f.UPDATE_RULE}/${f.DELETE_RULE}`));
  const fkAfter = fk(after.foreignKeys);
  out.foreignKeys = [...fk(before.foreignKeys)].filter((k) => !fkAfter.has(k));

  const isJson = (c) => /^json_valid\(`\w+`\)$/i.test(c.CHECK_CLAUSE);
  const ck = (rows) => parse(rows).filter((c) => !gone.has(c.TABLE_NAME));
  const checksAfter = new Set(ck(after.checks).map((c) => `${c.TABLE_NAME}.${c.CONSTRAINT_NAME}: ${c.CHECK_CLAUSE}`));
  for (const c of ck(before.checks)) {
    const key = `${c.TABLE_NAME}.${c.CONSTRAINT_NAME}: ${c.CHECK_CLAUSE}`;
    if (checksAfter.has(key)) continue;
    if (isJson(c)) out.json.push(`${c.TABLE_NAME}.${c.CONSTRAINT_NAME}`);
    else out.checks.push(key);
  }
  return out;
};

// Removals that must be explicitly accepted (everything except plain column changes).
const blockingRemovals = (r) =>
  ['tables', 'columns', 'indexes', 'foreignKeys', 'checks', 'onUpdate', 'json', 'enumValues'].flatMap((k) => r[k].map((x) => `${k}: ${x}`));

module.exports = { removals, blockingRemovals };
