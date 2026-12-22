// Reads the /// annotations of prisma/schema.prisma, which record the MariaDB features
// Prisma cannot express:
//   /// @check <name>: <clause>      (before a model)   -> CHECK constraint
//   /// @onUpdate CURRENT_TIMESTAMP  (before a field)   -> ON UPDATE CURRENT_TIMESTAMP
//   /// @json                        (before a field)   -> JSON_VALID check
// Keys use the REAL table/column names (from @@map / @map).
const readSchemaAnnotations = (text) => {
  const checks = [];
  const onUpdate = new Set();
  const json = new Set();
  const updatedAt = [];
  const jsonFieldLines = {};
  let doc = [];
  let model = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('///')) {
      doc.push(line.slice(3).trim());
      continue;
    }
    const m = line.match(/^model (\w+) \{$/);
    if (m) {
      model = { checks: doc.filter((d) => d.startsWith('@check ')), fields: [], table: m[1] };
      doc = [];
      continue;
    }
    if (model && line === '}') {
      const table = model.table;
      for (const c of model.checks) {
        const cm = c.match(/^@check (\w+): (.+)$/);
        if (cm) checks.push({ table, name: cm[1], clause: cm[2] });
      }
      for (const f of model.fields) {
        if (f.doc.includes('@onUpdate CURRENT_TIMESTAMP')) onUpdate.add(`${table}.${f.column}`);
        if (f.doc.includes('@json')) {
          json.add(`${table}.${f.column}`);
          jsonFieldLines[`${table}.${f.column}`] = f.line;
        }
        if (/@updatedAt\b/.test(f.line)) updatedAt.push(`${table}.${f.column}`);
      }
      model = null;
      continue;
    }
    if (!model) continue;
    const mapTable = line.match(/^@@map\("(\w+)"\)/);
    if (mapTable) model.table = mapTable[1];
    const field = line.match(/^(\w+)\s+\w+/);
    if (field && !line.startsWith('@@')) {
      const col = (line.match(/@map\("(\w+)"\)/) || [])[1] || field[1];
      model.fields.push({ column: col, doc, line });
    }
    doc = [];
  }
  return { checks, onUpdate, json, updatedAt, jsonFieldLines };
};

// The same information in the format of baselineFeatures.readDatabaseFeatures().
const annotationFeatures = (text) => {
  const a = readSchemaAnnotations(text);
  return {
    checks: a.checks.map((c) => `${c.table}.${c.name}: ${c.clause}`).sort(),
    onUpdate: [...a.onUpdate].sort(),
    json: [...a.json].sort(),
  };
};

module.exports = { readSchemaAnnotations, annotationFeatures };
