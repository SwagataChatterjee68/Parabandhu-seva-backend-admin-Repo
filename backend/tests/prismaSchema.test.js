// Prisma schema, configuration, and client validation (non-destructive, no *_test DB).
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const assert = require('node:assert/strict');
const { test, describe, before } = require('node:test');

const BACKEND = path.resolve(__dirname, '..');
const SCHEMA_FILE = path.join(BACKEND, 'prisma', 'schema.prisma');
const PRISMA_VERSION = '7.10.1';
const CLI = require.resolve('prisma/build/index.js', { paths: [BACKEND] });

const prismaCli = (args, extraEnv = {}) => {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: BACKEND,
    encoding: 'utf8',
    env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1', NO_COLOR: '1', ...extraEnv },
  });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, stdout: r.stdout || '' };
};

const readSchemaAnnotations = (text) => {
  const checks = [];
  const onUpdate = new Set();
  const json = new Set();
  const updatedAt = [];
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
      model = { checks: doc.filter((d) => d.startsWith('@check ')), fields: [], table: null };
      doc = [];
      continue;
    }
    if (model && line === '}') {
      const table = model.table;
      for (const c of model.checks) {
        const cm = c.match(/^@check (\w+): (.+)$/);
        assert.ok(cm, `Invalid @check annotation in ${table}: ${c}`);
        checks.push({ table, name: cm[1], clause: cm[2] });
      }
      for (const f of model.fields) {
        if (f.doc.includes('@onUpdate CURRENT_TIMESTAMP')) onUpdate.add(`${table}.${f.column}`);
        if (f.doc.includes('@json')) json.add(`${table}.${f.column}`);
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
  return { checks, onUpdate, json, updatedAt };
};

let schemaText;
before(() => {
  schemaText = fs.readFileSync(SCHEMA_FILE, 'utf8');
});

describe('Prisma setup & configuration safety', () => {
  test(`packages are pinned to exactly ${PRISMA_VERSION}`, () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(BACKEND, 'package.json'), 'utf8'));
    // A normal dependency: hosts that remove devDependencies after the build still need it for `migrate deploy`.
    assert.equal(pkg.dependencies.prisma, PRISMA_VERSION);
    assert.equal(pkg.dependencies['@prisma/client'], PRISMA_VERSION);
    assert.equal(pkg.dependencies['@prisma/adapter-mariadb'], PRISMA_VERSION);
    for (const name of ['prisma', '@prisma/client', '@prisma/adapter-mariadb']) {
      const installed = JSON.parse(fs.readFileSync(path.join(BACKEND, 'node_modules', name, 'package.json'), 'utf8'));
      assert.equal(installed.version, PRISMA_VERSION, `${name} installed version`);
    }
    assert.ok(pkg.dependencies.mysql2, 'mysql2 is still a dependency');
  });

  test('DB_SSL_CA: empty = no TLS, invalid = refused, valid = certificate always verified', () => {
    const { parseCa, sslOption, prismaSslQuery } = require('../src/config/databaseSsl');
    assert.equal(parseCa(''), null);
    assert.equal(sslOption(null), undefined);
    assert.equal(prismaSslQuery(null), '');
    assert.throws(() => parseCa('not a certificate'), /DB_SSL_CA/);
    const pem = require('node:tls').rootCertificates[0];
    const ca = parseCa(pem.replace(/\n/g, '\\n'));
    assert.equal(ca.trim(), pem.trim());
    assert.deepEqual(sslOption(ca), { ca, rejectUnauthorized: true });
    const q = new URLSearchParams(prismaSslQuery(ca));
    assert.equal(q.get('sslaccept'), 'strict');
    assert.equal(fs.readFileSync(q.get('sslcert'), 'utf8'), ca);
  });

  test('JavaScript generator (prisma-client-js) writing to backend/generated/prisma', () => {
    assert.match(schemaText, /generator client \{\s*provider\s*=\s*"prisma-client-js"\s*output\s*=\s*"\.\.\/generated\/prisma"/);
    assert.match(schemaText, /datasource db \{\s*provider\s*=\s*"mysql"\s*\}/);
    assert.doesNotMatch(schemaText, /url\s*=/, 'no connection URL in the schema file');
  });

  test('prisma.config.js targets ONLY parabandhu_seva and refuses any other database', () => {
    const cfg = require('../prisma.config');
    const u = new URL(cfg.datasource.url);
    assert.equal(u.pathname.slice(1), 'parabandhu_seva');

    for (const badDb of ['parabandhu_seva_test', 'other_db', 'mysql']) {
      const r = spawnSync(process.execPath, ['-e', "require('./prisma.config')"], {
        cwd: BACKEND,
        encoding: 'utf8',
        env: { ...process.env, DB_NAME: badDb },
      });
      assert.notEqual(r.status, 0, `prisma.config.js must refuse ${badDb}`);
    }
  });

  test('prisma validate passes', () => {
    const r = prismaCli(['validate']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /is valid/);
  });

  test('the Prisma Client is generated (JavaScript) for this exact version', () => {
    const generated = path.join(BACKEND, 'generated', 'prisma', 'index.js');
    assert.ok(fs.existsSync(generated), 'run `npm run prisma:generate` first');
    const { Prisma } = require('../generated/prisma');
    assert.equal(Prisma.prismaVersion.client, PRISMA_VERSION);
  });

  test('schema annotations are valid and never use @updatedAt', () => {
    const ann = readSchemaAnnotations(schemaText);
    assert.deepEqual(ann.updatedAt, [], 'timestamps are database-managed');
    assert.ok(ann.checks.some((c) => c.table === 'service_catalog' && c.name === 'chk_service_catalog_price'));
    assert.ok(ann.onUpdate.has('service_catalog.updated_at'));
  });

  test('shared Prisma client helper exports getPrisma and disconnectPrisma', () => {
    const prismaHelper = require('../src/config/prisma');
    assert.equal(typeof prismaHelper.getPrisma, 'function');
    assert.equal(typeof prismaHelper.disconnectPrisma, 'function');
  });
});
