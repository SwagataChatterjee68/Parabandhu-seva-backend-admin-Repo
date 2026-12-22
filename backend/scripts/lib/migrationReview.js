// Automated warnings for a generated migration draft (MariaDB-specific review aid).
// Prisma cannot see CHECK constraints, ON UPDATE CURRENT_TIMESTAMP or JSON_VALID checks,
// so SQL it generates can silently remove them. This flags every risky statement.
const { readSchemaAnnotations } = require('./schemaAnnotations');

const reviewWarnings = (sql, schemaText) => {
  const a = readSchemaAnnotations(schemaText);
  const checkColumns = new Map(); // table -> [clauses]
  for (const c of a.checks) checkColumns.set(c.table, [...(checkColumns.get(c.table) || []), `${c.name}: ${c.clause}`]);
  const warnings = [];
  for (const raw of sql.split(/;\s*(?:\r?\n|$)/)) {
    const st = raw.replace(/^--.*$/gm, '').trim();
    if (!st) continue;
    const table = (st.match(/^(?:ALTER|CREATE|DROP) TABLE (?:IF (?:NOT )?EXISTS )?`(\w+)`/i) || [])[1];
    if (/^DROP TABLE/i.test(st)) warnings.push(`DROP TABLE ${table}: all its rows are lost`);
    for (const m of st.matchAll(/DROP COLUMN `(\w+)`/gi)) warnings.push(`DROP COLUMN ${table}.${m[1]}: its data is lost`);
    for (const m of st.matchAll(/DROP (?:INDEX|KEY) `(\w+)`/gi)) warnings.push(`DROP INDEX ${table}.${m[1]}: check that no foreign key or query depends on it`);
    for (const m of st.matchAll(/DROP FOREIGN KEY `(\w+)`/gi)) warnings.push(`DROP FOREIGN KEY ${table}.${m[1]}: referential integrity rule removed`);
    if (/DROP PRIMARY KEY/i.test(st)) warnings.push(`DROP PRIMARY KEY on ${table}`);
    for (const m of st.matchAll(/DROP (?:CHECK|CONSTRAINT) `(\w+)`/gi)) warnings.push(`DROP CONSTRAINT ${table}.${m[1]}: a database rule is removed`);
    for (const m of st.matchAll(/RENAME (?:COLUMN|INDEX|KEY|TO)\s+`?(\w+)`?/gi)) warnings.push(`RENAME on ${table} (${m[1]}): check application queries (mysql2) still use the right names`);
    for (const m of st.matchAll(/(?:MODIFY|CHANGE)(?: COLUMN)? `(\w+)`(?: `\w+`)? ([^,]+)/gi)) {
      const col = `${table}.${m[1]}`;
      warnings.push(`MODIFY ${col}: redefines the whole column. Verify type, UNSIGNED, length, NULL, DEFAULT and collation are unchanged`);
      if (a.onUpdate.has(col) && !/ON UPDATE/i.test(m[2])) warnings.push(`MODIFY ${col}: this column has ON UPDATE CURRENT_TIMESTAMP, which this statement REMOVES. Add "ON UPDATE CURRENT_TIMESTAMP(3)"`);
      if (a.json.has(col) && !/json_valid/i.test(m[2])) warnings.push(`MODIFY ${col}: this column has a JSON_VALID check, which this statement REMOVES. Add "CHECK (json_valid(\`${m[1]}\`))"`);
      if (/ENUM\(/i.test(m[2])) warnings.push(`MODIFY ${col}: ENUM list changed. Removing a value fails or changes rows that use it`);
      if (checkColumns.has(table)) warnings.push(`MODIFY ${col}: table ${table} has CHECK constraints (${checkColumns.get(table).length}); confirm they still hold`);
    }
    if (/^CREATE TABLE/i.test(st) && !/COLLATE utf8mb4_unicode_ci/i.test(st)) warnings.push(`CREATE TABLE ${table}: not utf8mb4_unicode_ci (every existing table uses it)`);
    if (/^CREATE TABLE/i.test(st) && !/ENGINE\s*=\s*InnoDB/i.test(st)) warnings.push(`CREATE TABLE ${table}: no ENGINE=InnoDB clause (every existing table is InnoDB)`);
    for (const m of st.matchAll(/`(\w+)` JSON\b/gi)) warnings.push(`${table}.${m[1]} uses the JSON type: the project convention is LONGTEXT + CHECK (json_valid(...)) and a /// @json annotation`);
    for (const m of st.matchAll(/`(\w+)` LONGTEXT/gi)) {
      if (!a.json.has(`${table}.${m[1]}`)) warnings.push(`${table}.${m[1]} is LONGTEXT: if it stores JSON, add CHECK (json_valid(\`${m[1]}\`)) and a /// @json annotation`);
    }
    if (/CONVERT TO CHARACTER SET|DEFAULT CHARACTER SET|CHARSET\s*=/i.test(st) && !/^CREATE TABLE/i.test(st)) warnings.push(`${table}: character set / collation change`);
  }
  return [...new Set(warnings)];
};

module.exports = { reviewWarnings };
