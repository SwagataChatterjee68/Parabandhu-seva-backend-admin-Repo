// Delete account (/api/users/me/deletion-check, /delete-account) and the privacy policy
// (/api/privacy-policy, /api/admin/settings/privacy-policy).
// NO DATABASE: runs under NODE_ENV=test (single-database policy). mysql2 is a recording
// stub and Prisma an in-memory row; the HTTP tests use the real routers and validators
// with header-driven login stubs (X-Test-User / X-Test-Admin).
//
//   node --test tests/accountPrivacy.test.js      (part of `npm run test:safe`)
const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');

// --- Login stubs BEFORE the routers are loaded (they capture the middleware) ---------
const auth = require('../src/middleware/auth');
const realUser = auth.authenticateUser;
const realAdmin = auth.authenticateAdmin;
auth.authenticateUser = async (req, res, next) => {
  if (!req.get('X-Test-User')) return realUser(req, res, next);
  req.auth = { userId: 7, userPublicId: 'u-7', sessionId: 1 };
  req.activeRoles = ['CUSTOMER'];
  return next();
};
auth.authenticateAdmin = async (req, res, next) => {
  const who = req.get('X-Test-Admin');
  if (!who) return realAdmin(req, res, next);
  req.admin = { adminUserId: 3, isSuperAdmin: who === 'super', permissions: [] };
  return next();
};
let currentPrisma = {};
require('../src/config/prisma').getPrisma = () => currentPrisma;
require('../src/services/audit.service').tryWriteAuditLog = async () => {};

const { hashPassword } = require('../src/utils/password');
const accountDeletion = require('../src/services/accountDeletion.service');
const privacyPolicy = require('../src/services/privacyPolicy.service');
const { deleteAccountBody } = require('../src/validators/user.validators');
const { privacyPolicyBody } = require('../src/validators/privacyPolicy.validators');
const errorHandler = require('../src/middleware/errorHandler');

const rejectsWith = (promise, statusCode, errorCode) =>
  assert.rejects(promise, (err) => {
    assert.equal(err.statusCode, statusCode, err.stack);
    assert.equal(err.errorCode, errorCode);
    return true;
  });

const PASSWORD = 'Secret123';
let passwordHash;
before(async () => {
  passwordHash = await hashPassword(PASSWORD);
});

// Answers the few reads, records every statement.
const fakeDb = ({ hash = passwordHash, googleUid = null, admin = 0, status = 'ACTIVE', bookings = 0, wallet = 0, legal = 0, advocate = 0, cases = 0 } = {}) => {
  const log = [];
  const state = { committed: false };
  const removed = [];
  const run = async (sql, params) => {
    log.push({ sql, params });
    if (/password_hash, \(SELECT/.test(sql)) return [{ password_hash: hash, admin_rows: admin }];
    if (/SELECT provider_uid/.test(sql)) return googleUid ? [{ provider_uid: googleUid }] : [];
    if (/SELECT public_id, avatar_url/.test(sql)) return [{ public_id: 'u-7', avatar_url: 'https://files.test/avatars/u-7/a.jpg' }];
    if (/SELECT d\.document_url/.test(sql)) return [{ document_url: 'provider-documents/x.jpg' }];
    if (/SELECT d\.storage_key/.test(sql)) return [{ storage_key: 'legal/advocates/x' }];
    if (/FOR UPDATE/.test(sql)) return [{ public_id: 'u-7', status }];
    if (/COUNT\(\*\) AS total FROM service_bookings b WHERE/.test(sql)) return [{ total: bookings }];
    if (/COUNT\(\*\) AS total FROM advocate_appointments a WHERE a\.client_id/.test(sql)) return [{ total: legal }];
    if (/COUNT\(\*\) AS total FROM advocate_appointments a JOIN/.test(sql)) return [{ total: advocate }];
    if (/COUNT\(\*\) AS total FROM legal_cases/.test(sql)) return [{ total: cases }];
    if (/COUNT\(\*\) AS total FROM wallets/.test(sql)) return [{ total: wallet }];
    if (/COUNT\(\*\)/.test(sql)) return [{ total: 0 }];
    return { affectedRows: 1 };
  };
  return {
    log,
    state,
    removed,
    writes: () => log.filter((e) => !/^\s*SELECT/.test(e.sql)),
    deps: {
      query: run,
      storage: { keyOf: (u) => u.replace('https://files.test/', ''), remove: async (key) => removed.push([key, state.committed]) },
      withTransaction: async (fn) => {
        const result = await fn({ execute: async (sql, params) => [await run(sql, params)] });
        state.committed = true;
        return result;
      },
      googleProvider: { verify: async (token) => ({ uid: token }) },
    },
  };
};
const remove = (db, confirmation) => accountDeletion.deleteAccount({ userId: 7, confirmation, req: null }, db.deps);

describe('Delete account', () => {
  test('needs exactly one confirmation', () => {
    assert.equal(deleteAccountBody.safeParse({ password: 'x' }).success, true);
    assert.equal(deleteAccountBody.safeParse({ idToken: 'a.b.c' }).success, true);
    for (const bad of [{}, { password: 'x', idToken: 'a.b.c' }, { password: '' }, { idToken: 'nope' }, { password: 'x', userId: 9 }]) {
      assert.equal(deleteAccountBody.safeParse(bad).success, false, JSON.stringify(bad));
    }
  });

  test('check reports how to confirm and what blocks, and writes nothing', async () => {
    const db = fakeDb({ googleUid: 'g-1', bookings: 2 });
    const result = await accountDeletion.check(7, db.deps);
    assert.equal(result.canDelete, false);
    assert.deepEqual(result.confirmWith, ['password', 'google']);
    assert.deepEqual(result.blockers.map((b) => [b.code, b.count]), [['ACTIVE_BOOKINGS', 2]]);
    assert.equal(db.writes().length, 0);
    assert.deepEqual(await accountDeletion.check(7, fakeDb({ hash: null, googleUid: 'g-1' }).deps), { canDelete: true, confirmWith: ['google'], blockers: [] });
  });

  test('empties the account, ends every session and audits without personal data', async () => {
    const db = fakeDb();
    assert.deepEqual(await remove(db, { password: PASSWORD }), { deleted: true });
    assert.equal(db.state.committed, true);
    assert.deepEqual(db.removed, [['avatars/u-7/a.jpg', true], ['provider-documents/x.jpg', true], ['legal/advocates/x', true]], 'files go after the commit');
    const find = (re) => db.log.find((e) => re.test(e.sql));
    const user = find(/^\s*UPDATE users/);
    for (const part of ['phone = NULL', 'email = NULL', 'password_hash = NULL', "status = 'DELETED'", 'deleted_at = CURRENT_TIMESTAMP(3)']) {
      assert.ok(user.sql.includes(part), part);
    }
    assert.deepEqual(user.params, ['Deleted user', 7]);
    for (const table of ['user_auth_identities', 'user_addresses', 'user_devices', 'user_roles']) assert.ok(find(new RegExp(`DELETE FROM ${table} `)), table);
    assert.ok(find(/DELETE FROM service_booking_locations/));
    assert.match(find(/UPDATE messages/).sql, /body = NULL/);
    const sessions = find(/UPDATE auth_sessions/);
    assert.deepEqual(sessions.params, ['ACCOUNT_DELETED', 7, null, null, null, null]);
    // The status that role policy uses for "suspended" (employers have REJECTED).
    assert.equal(find(/UPDATE employer_profiles/).params[0], 'REJECTED');
    assert.equal(find(/UPDATE provider_profiles/).params[0], 'SUSPENDED');
    const audit = find(/INSERT INTO admin_audit_logs/);
    assert.equal(audit.params[1], 'USER_ACCOUNT_DELETED');
    assert.equal(JSON.parse(audit.params[6]).jobsClosed, 1);
    // Every write is limited to this user.
    for (const e of db.writes()) assert.ok(e.params.includes(7), e.sql);
    // Placeholders and values always match.
    for (const e of db.log) assert.equal((e.sql.match(/\?/g) || []).length, e.params.length, e.sql);
  });

  test('legal appointments: open requests of both sides are closed, their slots freed, and texts removed', async () => {
    const db = fakeDb();
    await remove(db, { password: PASSWORD });
    const closing = db.writes().filter((e) => /UPDATE advocate_appointments a SET a\.status = 'CANCELLED'/.test(e.sql));
    assert.deepEqual(closing.map((e) => e.params[0]), ['CLIENT', 'ADVOCATE']);
    for (const { sql } of closing) assert.match(sql, /a\.active_slot_at = NULL[\s\S]*WHERE a\.status = 'PENDING'/);
    const events = db.writes().filter((e) => /INSERT INTO advocate_appointment_events/.test(e.sql));
    assert.deepEqual(events.map((e) => e.params.slice(0, 3)), [['CANCELLED', 7, 'CLIENT'], ['REJECTED', 7, 'ADVOCATE']]);
    const all = db.writes().map((e) => e.sql).join('\n');
    for (const part of [/SET client_note = NULL WHERE client_id/, /c\.private_note = NULL/, /advocate_appointment_events SET reason = NULL WHERE actor_user_id/]) assert.match(all, part);
  });

  test('legal cases: proposals are closed, own texts and files go, and shared advocate files stay', async () => {
    const db = fakeDb();
    await remove(db, { password: PASSWORD });
    const find = (re) => db.writes().filter((e) => re.test(e.sql));
    const closing = find(/UPDATE legal_cases c SET c\.status/);
    assert.deepEqual(closing.map((e) => e.params), [['DECLINED', 7], ['WITHDRAWN', 7]]);
    for (const { sql } of closing) assert.match(sql, /c\.closed_at = CURRENT_TIMESTAMP\(3\) WHERE c\.status = 'PROPOSED'/);
    assert.deepEqual(find(/INSERT INTO legal_case_events/).map((e) => [e.params[0], e.params[3]]), [['DECLINED', 'CLIENT'], ['WITHDRAWN', 'ADVOCATE']]);
    const [notes] = find(/UPDATE legal_case_notes/);
    assert.match(notes.sql, /body = NULL[\s\S]*author_user_id = \?[\s\S]*visibility = 'PRIVATE' OR case_id IN \(SELECT c\.id FROM legal_cases c WHERE c\.client_id = \?\)/);
    const [log, documents] = [find(/INSERT INTO legal_document_access_logs/)[0], find(/UPDATE legal_documents/)[0]];
    assert.ok(db.log.indexOf(log) < db.log.indexOf(documents), 'logged while the rows can still be found');
    for (const { sql } of [log, documents]) assert.match(sql, /d\.uploaded_by = \? AND d\.deleted_at IS NULL AND \(d\.visibility = 'PRIVATE'[\s\S]*c\.client_id = \?[\s\S]*a\.client_id = \?/);
    assert.equal(find(/legal_document_access_logs SET ip_address = NULL/).length, 1);
  });

  test('legal complaints: the text goes, the complaint itself stays', async () => {
    const db = fakeDb();
    await remove(db, { password: PASSWORD });
    const changes = db.writes().filter((e) => /legal_complaints/.test(e.sql));
    assert.deepEqual(changes.map((e) => [e.sql, e.params]), [["UPDATE legal_complaints SET description = 'Deleted with the account' WHERE complainant_id = ?", [7]]]);
  });

  test('a wrong confirmation changes nothing', async () => {
    const cases = [
      [fakeDb(), { password: 'wrong' }, 'INVALID_CURRENT_PASSWORD'],
      [fakeDb({ hash: null, googleUid: 'g-1' }), { password: PASSWORD }, 'PASSWORD_NOT_SET'],
      [fakeDb(), { idToken: 'g-1' }, 'GOOGLE_NOT_LINKED'],
      [fakeDb({ googleUid: 'g-1' }), { idToken: 'g-2' }, 'GOOGLE_ACCOUNT_MISMATCH'],
    ];
    for (const [db, confirmation, code] of cases) {
      await rejectsWith(remove(db, confirmation), 400, code);
      assert.equal(db.writes().length, 0, code);
    }
  });

  test('a Google account is confirmed with its own Google login', async () => {
    assert.deepEqual(await remove(fakeDb({ hash: null, googleUid: 'g-1' }), { idToken: 'g-1' }), { deleted: true });
  });

  test('refused for admins, open bookings, a wallet balance and inactive accounts', async () => {
    for (const [options, status, code] of [
      [{ admin: 1 }, 403, 'ADMIN_ACCOUNT'],
      [{ bookings: 1 }, 409, 'ACCOUNT_DELETION_BLOCKED'],
      [{ wallet: 1 }, 409, 'ACCOUNT_DELETION_BLOCKED'],
      [{ legal: 1 }, 409, 'ACCOUNT_DELETION_BLOCKED'],
      [{ advocate: 1 }, 409, 'ACCOUNT_DELETION_BLOCKED'],
      [{ cases: 1 }, 409, 'ACCOUNT_DELETION_BLOCKED'],
      [{ status: 'DELETED' }, 401, 'ACCOUNT_INACTIVE'],
    ]) {
      const db = fakeDb(options);
      await rejectsWith(remove(db, { password: PASSWORD }), status, code);
      assert.equal(db.writes().length, 0, code);
      assert.equal(db.state.committed, false);
    }
  });
});

// One platform_settings row in memory.
const settingsPrisma = (row = null) => {
  const db = { row };
  const table = {
    findUnique: async () => db.row,
    create: async ({ data }) => (db.row = { ...data, updatedAt: new Date('2026-12-21T09:00:00Z'), updatedByAdmin: { user: { fullName: 'Asha' } } }),
    update: async ({ data }) => (db.row = { ...db.row, ...data, updatedAt: new Date('2026-12-21T10:00:00Z') }),
  };
  const prisma = { platformSetting: table, $queryRaw: async () => [], $transaction: (fn) => fn(prisma) };
  return Object.assign(prisma, { db });
};
const CONTENT = `This policy explains how we use your information.\n\n## What we collect\nYour name and phone.\nYour address.\n\n## Contact\nWrite to us.`;
const body = (over = {}) => ({ title: 'Privacy Policy', content: CONTENT, effectiveDate: '2027-01-01', expectedVersion: 'default', ...over });

describe('Privacy policy', () => {
  test('validator', () => {
    assert.equal(privacyPolicyBody.parse(body({ content: CONTENT.replace(/\n/g, '\r\n') })).content, CONTENT);
    for (const over of [{ title: ' ' }, { content: 'short' }, { effectiveDate: '2027-02-30' }, { effectiveDate: '1/1/2027' }, { expectedVersion: undefined }, { extra: 1 }]) {
      assert.equal(privacyPolicyBody.safeParse(body(over)).success, false, JSON.stringify(over));
    }
  });

  test('splits the text into sections', () => {
    assert.deepEqual(privacyPolicy.toSections(CONTENT), [
      { heading: null, body: 'This policy explains how we use your information.' },
      { heading: 'What we collect', body: 'Your name and phone.\nYour address.' },
      { heading: 'Contact', body: 'Write to us.' },
    ]);
  });

  test('save, stale save, unchanged save', async () => {
    const prisma = settingsPrisma();
    const audits = [];
    const deps = { prisma, audit: async (e) => audits.push(e) };
    const admin = { adminUserId: 3, isSuperAdmin: true };
    const saved = await privacyPolicy.update({ admin, data: body() }, deps);
    assert.deepEqual(saved.changed, ['title', 'content', 'effectiveDate']);
    assert.equal(prisma.db.row.updatedByAdminId, 3n);
    await rejectsWith(privacyPolicy.update({ admin, data: body({ title: 'Other' }) }, deps), 409, 'SETTINGS_CHANGED');
    const same = await privacyPolicy.update({ admin, data: body({ expectedVersion: saved.version }) }, deps);
    assert.deepEqual(same.changed, []);
    assert.equal(audits.length, 1);
    assert.ok(!JSON.stringify(audits[0].metadata).includes('explains'), 'the policy text is not copied to the audit log');
  });
});

describe('HTTP', () => {
  let server;
  before(async () => {
    const app = express();
    app.use(express.json());
    app.use(require('../src/routes/publicPages.routes'));
    app.use('/api', require('../src/routes'));
    app.use(errorHandler);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  after(() => new Promise((resolve) => server.close(resolve)));
  // agent: false -> no keep-alive sockets left open when the test process exits.
  const call = (method, path, options) => request(method, `/api${path}`, options);
  const request = (method, path, { headers = {}, json } = {}) =>
    new Promise((resolve, reject) => {
      const payload = json ? JSON.stringify(json) : '';
      const options = {
        host: '127.0.0.1',
        port: server.address().port,
        method,
        path,
        headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
        agent: false,
      };
      const req = http.request(options, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        const isJson = /json/.test(res.headers['content-type']);
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: isJson ? JSON.parse(text) : text }));
      });
      req.on('error', reject);
      req.end(payload);
    });

  test('the app reads what the admin saved, without a login', async () => {
    currentPrisma = settingsPrisma();
    const path = '/admin/settings/privacy-policy';
    const missing = await call('GET', '/privacy-policy');
    assert.deepEqual([missing.status, missing.body.code], [404, 'PRIVACY_POLICY_NOT_PUBLISHED']);

    const other = { 'X-Test-Admin': 'other' };
    assert.equal((await call('PUT', path, { headers: other, json: body() })).body.code, 'SUPER_ADMIN_REQUIRED');
    const view = await call('GET', path, { headers: other });
    assert.deepEqual([view.status, view.body.data.policy, view.body.data.canEdit], [200, null, false]);

    const saved = await call('PUT', path, { headers: { 'X-Test-Admin': 'super' }, json: body({ expectedVersion: view.body.data.version }) });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const shown = await call('GET', '/privacy-policy');
    assert.equal(shown.status, 200);
    assert.equal(shown.body.data.content, CONTENT);
    assert.equal(shown.body.data.sections.length, 3);
    assert.deepEqual(Object.keys(shown.body.data).sort(), ['content', 'effectiveDate', 'sections', 'title', 'updatedAt']);
  });

  test('web pages: escaped policy text, 404 before the first save, deletion steps', async () => {
    currentPrisma = settingsPrisma();
    const missing = await request('GET', '/privacy-policy');
    assert.equal(missing.status, 404);
    assert.match(missing.headers['content-type'], /html/);

    const content = `${CONTENT}\n<script>alert(1)</script>`;
    await privacyPolicy.update({ admin: { adminUserId: 3 }, data: body({ title: 'A & B', content }) }, { prisma: currentPrisma, audit: async () => {} });
    const page = await request('GET', '/privacy-policy');
    assert.equal(page.status, 200);
    assert.ok(page.body.includes('<h1>A &amp; B</h1>') && page.body.includes('<h2>Contact</h2>'));
    assert.ok(page.body.includes('&lt;script&gt;') && !page.body.includes('<script'));
    // The stylesheet is allowed by its exact hash.
    const style = /<style>([\s\S]*)<\/style>/.exec(page.body)[1];
    const hash = require('crypto').createHash('sha256').update(style).digest('base64');
    assert.ok(page.headers['content-security-policy'].includes(`'sha256-${hash}'`));

    const deletion = await request('GET', '/delete-account');
    assert.equal(deletion.status, 200);
    assert.match(deletion.body, /What is deleted[\s\S]*What is kept/);
  });

  test('login is required everywhere else', async () => {
    for (const [method, path] of [
      ['GET', '/users/me/deletion-check'],
      ['POST', '/users/me/delete-account'],
      ['GET', '/admin/settings/privacy-policy'],
      ['PUT', '/admin/settings/privacy-policy'],
    ]) {
      assert.equal((await call(method, path, { json: method === 'GET' ? undefined : {} })).status, 401, `${method} ${path}`);
    }
  });

  test('delete-account validates the confirmation', async () => {
    const res = await call('POST', '/users/me/delete-account', { headers: { 'X-Test-User': '7' }, json: {} });
    assert.deepEqual([res.status, res.body.code], [400, 'VALIDATION_ERROR']);
  });
});
