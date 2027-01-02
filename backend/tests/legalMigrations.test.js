// Legal Services migrations (Phases 3 and 7): static checks of the SQL files and schema.prisma.
// Reads files only; never connects to a database.
//
//   * Only additive statements, only on Legal tables (Local Services stays untouched).
//   * The known differences of the live database are not "repaired" here.
//   * The SQL and schema.prisma describe the same columns, keys and foreign keys.
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');
const { readSchemaAnnotations } = require('../scripts/lib/schemaAnnotations');

const PRISMA = path.resolve(__dirname, '..', 'prisma');
const NAMES = ['20270102100000_legal_advocate_onboarding', '20270102100100_legal_appointments', '20270102100200_legal_cases_documents', '20270102100300_legal_case_type_document_versions'];
const EXTENDED = ['advocate_profiles', 'advocate_availability', 'advocate_appointments'];
const CREATED = [
  'legal_practice_areas', 'advocate_practice_areas', 'advocate_documents', 'advocate_time_off',
  'advocate_appointment_events', 'advocate_consultations',
  'legal_cases', 'legal_case_hearings', 'legal_case_notes', 'legal_case_events',
  'legal_documents', 'legal_document_access_logs', 'legal_complaints',
];
// Created above and extended by migration 4 (Phase 7).
const EXTENDED_LATER = ['legal_cases', 'legal_documents'];
const MISSING_ON_LIVE = ['chk_advocate_fee', 'chk_advocate_slot', 'chk_advocate_time', 'chk_advocate_weekday', 'chk_advocate_appointment_fee'];

const readSql = (name) => fs.readFileSync(path.join(PRISMA, 'migrations', name, 'migration.sql'), 'utf8');
const statementsOf = (sql) => sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
const names = (list) => [...list.matchAll(/`(\w+)`/g)].map((m) => m[1]);

// Every line of our SQL holds one definition; an unknown line fails the parse.
const parse = (statement) => {
  const head = statement.match(/^(CREATE TABLE|ALTER TABLE) `(\w+)`/);
  assert.ok(head, `statement not allowed: ${statement.slice(0, 80)}`);
  const t = { kind: head[1], table: head[2], columns: {}, uniques: {}, indexes: {}, checks: {}, fks: {}, primary: null, tail: '' };
  for (const raw of statement.split('\n').slice(1)) {
    let line = raw.trim().replace(/,$/, '');
    if (!line) continue;
    if (line.startsWith(') ENGINE')) { t.tail = line; continue; }
    if (t.kind === 'ALTER TABLE') {
      assert.match(line, /^ADD (COLUMN|UNIQUE INDEX|INDEX|CONSTRAINT) /, `only ADD is allowed: ${line}`);
      line = line.replace(/^ADD (COLUMN )?/, '');
    }
    let m;
    if ((m = line.match(/^UNIQUE INDEX `(\w+)`\((.+)\)$/))) t.uniques[m[1]] = names(m[2]);
    else if ((m = line.match(/^INDEX `(\w+)`\((.+)\)$/))) t.indexes[m[1]] = names(m[2]);
    else if ((m = line.match(/^PRIMARY KEY \((.+)\)$/))) t.primary = names(m[1]);
    else if ((m = line.match(/^CONSTRAINT `(\w+)` CHECK \((.+)\)$/))) t.checks[m[1]] = m[2];
    else if ((m = line.match(/^CONSTRAINT `(\w+)` FOREIGN KEY \(`(\w+)`\) REFERENCES `(\w+)`\(`id`\) ON DELETE (RESTRICT|CASCADE|SET NULL) ON UPDATE RESTRICT$/))) {
      t.fks[m[1]] = { column: m[2], target: m[3], onDelete: m[4] };
    } else if ((m = line.match(/^`(\w+)` (.+)$/))) t.columns[m[1]] = m[2];
    else assert.fail(`unknown line: ${line}`);
  }
  return t;
};

const all = NAMES.flatMap((n) => statementsOf(readSql(n)).map(parse));
const schema = fs.readFileSync(path.join(PRISMA, 'schema.prisma'), 'utf8').replace(/\r\n/g, '\n');
const modelText = new Map([...schema.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)].map((m) => [m[1], m[2]]));
const tableOf = (model) => modelText.get(model).match(/@@map\("(\w+)"\)/)[1];
const enums = new Map([...schema.matchAll(/^enum (\w+) \{\n([\s\S]*?)^\}/gm)].map((m) => [m[1], m[2].trim().split(/\s+/)]));

// One model of schema.prisma in the same form as parse().
const readModel = (table) => {
  const model = [...modelText.keys()].find((k) => tableOf(k) === table);
  assert.ok(model, `no model for ${table}`);
  const out = { columns: {}, uniques: {}, indexes: {}, fks: {}, primary: ['id'] };
  const columnOf = {};
  const lines = modelText.get(model).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
  for (const line of lines.filter((l) => !l.startsWith('@@'))) {
    const [, field, type, optional, list] = line.match(/^(\w+)\s+(\w+)(\?)?(\[\])?/);
    if (list || modelText.has(type)) continue;
    const column = (line.match(/ @map\("(\w+)"\)/) || [])[1] || field;
    columnOf[field] = column;
    const unique = line.match(/@unique\(map: "(\w+)"\)/);
    if (unique) out.uniques[unique[1]] = [column];
    const native = (line.match(/@db\.(\w+(?:\([\d, ]+\))?)/) || [])[1];
    const def = (line.match(/@default\((.*?)\)(?: |$)/) || [])[1];
    out.columns[column] = { type, native, nullable: Boolean(optional), def };
  }
  const cols = (text) => text.split(',').map((f) => columnOf[f.trim()]);
  for (const line of lines) {
    let m;
    if ((m = line.match(/^@@(unique|index)\(\[(.+?)\], map: "(\w+)"\)/))) out[m[1] === 'unique' ? 'uniques' : 'indexes'][m[3]] = cols(m[2]);
    else if ((m = line.match(/^@@id\(\[(.+?)\]\)/))) out.primary = cols(m[1]);
    else if ((m = line.match(/^\w+\s+(\w+)\??\s+@relation\(fields: \[(\w+)\], references: \[id\], (?:onDelete: (\w+), )?onUpdate: Restrict, map: "(\w+)"\)/))) {
      const onDelete = { Cascade: 'CASCADE', SetNull: 'SET NULL', Restrict: 'RESTRICT' }[m[3]];
      out.fks[m[4]] = { column: columnOf[m[2]], target: tableOf(m[1]), onDelete };
    }
  }
  return out;
};

const SQL_TYPE = {
  UnsignedBigInt: 'BIGINT UNSIGNED', UnsignedInt: 'INT UNSIGNED', UnsignedSmallInt: 'SMALLINT UNSIGNED',
  Text: 'TEXT', LongText: 'LONGTEXT', Date: 'DATE',
};
const expectedType = ({ type, native }) => {
  if (native) return SQL_TYPE[native] || native.toUpperCase();
  if (enums.has(type)) return `ENUM(${enums.get(type).map((v) => `'${v}'`).join(', ')})`;
  return { DateTime: 'DATETIME(3)', Boolean: 'BOOLEAN', Int: 'INT' }[type];
};
const expectedDefault = (def) => {
  if (def === undefined) return undefined;
  if (def === 'autoincrement(' || def === 'autoincrement()') return 'AUTO_INCREMENT';
  if (def === 'now(' || def === 'now()') return 'CURRENT_TIMESTAMP(3)';
  if (def === 'true' || def === 'false' || /^\d+$/.test(def)) return def.toUpperCase();
  return `'${def.replace(/"/g, '')}'`;
};
const readColumn = (sql) => ({
  type: sql.match(/^(ENUM\(.+?\)|\w+(?:\(\d+\))?(?: UNSIGNED)?)/)[1],
  nullable: !/ NOT NULL/.test(sql),
  def: /AUTO_INCREMENT/.test(sql) ? 'AUTO_INCREMENT' : (sql.match(/ DEFAULT ('[^']*'|\w+(?:\(\d\))?)/) || [])[1],
});

describe('Legal Services migration files', () => {
  test('create exactly the 13 approved tables and extend exactly the approved ones', () => {
    assert.deepEqual(all.filter((t) => t.kind === 'CREATE TABLE').map((t) => t.table).sort(), [...CREATED].sort());
    assert.deepEqual(all.filter((t) => t.kind === 'ALTER TABLE').map((t) => t.table).sort(), [...EXTENDED, ...EXTENDED_LATER].sort());
  });

  test('contain no statement that removes, rewrites or inserts anything', () => {
    for (const n of NAMES) {
      const sql = statementsOf(readSql(n)).join(';\n');
      assert.doesNotMatch(sql, /\b(DROP|MODIFY|CHANGE|RENAME|CONVERT|INSERT|REPLACE|TRUNCATE)\b|\bUPDATE\s+`|\bDELETE\s+FROM\b|IF NOT EXISTS/i);
    }
  });

  test('leave the known differences of the live database alone', () => {
    const checks = all.flatMap((t) => Object.keys(t.checks));
    assert.deepEqual(checks.sort(), ['chk_advocate_appointment_time', 'chk_advocate_time_off_period']);
    for (const name of MISSING_ON_LIVE) assert.ok(!checks.includes(name));
    const older = fs.readdirSync(path.join(PRISMA, 'migrations'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !NAMES.includes(d.name)).map((d) => readSql(d.name)).join('\n');
    const added = all.flatMap((t) => [...Object.keys(t.checks), ...Object.keys(t.fks)]);
    assert.equal(new Set(added).size, added.length);
    for (const name of added) {
      assert.ok(!older.includes(`\`${name}\``), `${name} already exists`);
      assert.ok(name.length <= 64, `${name} is too long`);
    }
  });

  test('run after every existing migration, in the intended order', () => {
    const dirs = fs.readdirSync(path.join(PRISMA, 'migrations'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    const first = dirs.indexOf(NAMES[0]);
    assert.ok(first > dirs.indexOf('20261228070355_service_booking_locations'));
    assert.deepEqual(dirs.slice(first, first + NAMES.length), NAMES);
  });

  test('every foreign key points to a table that exists by then and has its own index', () => {
    const known = new Set(['users', 'admin_users', ...EXTENDED]);
    for (const t of all) {
      if (t.kind === 'CREATE TABLE') known.add(t.table);
      for (const [name, fk] of Object.entries(t.fks)) {
        assert.ok(known.has(fk.target), `${name}: ${fk.target} does not exist yet`);
        const keys = [t.primary, ...Object.values(t.uniques), ...Object.values(t.indexes)].filter(Boolean);
        assert.ok(keys.some((k) => k[0] === fk.column), `${name} has no index`);
        if (fk.onDelete === 'SET NULL') assert.doesNotMatch(t.columns[fk.column], /NOT NULL/);
        // MySQL 8 restricts CHECK rules on foreign key columns.
        for (const clause of Object.values(t.checks)) assert.ok(!clause.includes(`\`${fk.column}\``), `${name} is used in a CHECK`);
      }
    }
  });

  test('state collations explicitly, and keep new columns of existing tables optional or defaulted', () => {
    for (const t of all) {
      if (t.kind === 'CREATE TABLE') assert.equal(t.tail, ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
      else {
        for (const [name, sql] of Object.entries(t.columns)) {
          assert.ok(!/ NOT NULL/.test(sql) || / DEFAULT /.test(sql), `${t.table}.${name} needs a default`);
          if (/^(VARCHAR|CHAR|ENUM|TEXT|LONGTEXT)/.test(sql)) assert.match(sql, /CHARACTER SET utf8mb4 COLLATE utf8mb4_(unicode_ci|bin)/, `${t.table}.${name}`);
        }
      }
    }
  });

  test('protect a slot with a unique key inside the database', () => {
    const t = all.find((x) => x.table === 'advocate_appointments');
    assert.deepEqual(t.uniques.uq_advocate_appointments_slot, ['advocate_id', 'active_slot_at']);
    assert.match(t.columns.active_slot_at, /^DATETIME\(3\) NULL$/);
  });

  test('match schema.prisma: columns, types, defaults, keys and foreign keys', () => {
    const notes = readSchemaAnnotations(schema);
    for (const t of all) {
      const model = readModel(t.table);
      const created = t.kind === 'CREATE TABLE';
      if (created) {
        const later = all.find((x) => x.kind === 'ALTER TABLE' && x.table === t.table) || { columns: {}, uniques: {}, indexes: {}, fks: {} };
        assert.deepEqual([...Object.keys(t.columns), ...Object.keys(later.columns)].sort(), Object.keys(model.columns).sort(), t.table);
        assert.deepEqual(t.primary, model.primary, t.table);
        for (const k of ['uniques', 'indexes', 'fks']) assert.deepEqual({ ...t[k], ...later[k] }, model[k], `${t.table} ${k}`);
      } else {
        for (const k of ['uniques', 'indexes', 'fks']) for (const [name, v] of Object.entries(t[k])) assert.deepEqual(v, model[k][name], name);
      }
      for (const [name, sql] of Object.entries(t.columns)) {
        const want = model.columns[name];
        assert.ok(want, `${t.table}.${name} is not in schema.prisma`);
        assert.deepEqual(readColumn(sql), { type: expectedType(want), nullable: want.nullable, def: expectedDefault(want.def) }, `${t.table}.${name}`);
        const key = `${t.table}.${name}`;
        assert.equal(/ON UPDATE CURRENT_TIMESTAMP/.test(sql), notes.onUpdate.has(key), `${key} @onUpdate`);
        assert.equal(/json_valid/.test(sql), notes.json.has(key), `${key} @json`);
      }
      for (const [name, clause] of Object.entries(t.checks)) {
        assert.equal(notes.checks.find((c) => c.name === name && c.table === t.table)?.clause, clause, name);
      }
    }
  });

  test('schema.prisma adds nothing to the existing tables that the migrations do not create', () => {
    const original = {
      advocate_profiles: ['id', 'user_id', 'practice_area', 'qualification', 'bar_registration_no', 'court_name', 'consultation_fee', 'verification_status', 'created_at'],
      advocate_availability: ['id', 'advocate_id', 'weekday', 'start_time', 'end_time', 'slot_minutes', 'is_active'],
      advocate_appointments: ['id', 'appointment_code', 'advocate_id', 'client_id', 'appointment_at', 'consultation_type', 'fee', 'status', 'client_note', 'created_at'],
    };
    for (const table of EXTENDED) {
      const t = all.find((x) => x.table === table);
      assert.deepEqual(Object.keys(readModel(table).columns).sort(), [...original[table], ...Object.keys(t.columns)].sort());
    }
  });
});
