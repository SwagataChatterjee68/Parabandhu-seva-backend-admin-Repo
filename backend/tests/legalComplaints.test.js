// Legal Services Phase 8: complaints of clients, the admin side, overview counts.
// NO DATABASE: an in-memory model of rows, locks and transactions (helpers/lockingDb.js) and
// header-driven login stubs. Real MySQL locking is NOT tested.
process.env.LEGAL_PUBLIC_ACCESS_ALLOWED = ''; // everything public is off: complaints must still work
require('./helpers/setup');
const { makeLockingDb } = require('./helpers/lockingDb');
const assert = require('node:assert/strict');
const { test, describe, before, after, beforeEach } = require('node:test');

let current;
require('../src/config/prisma').getPrisma = () => current.prisma;
require('../src/services/push.service').sendToUser = async () => {};
const auth = require('../src/middleware/auth');
const realUser = auth.authenticateUser;
const realAdmin = auth.authenticateAdmin;
auth.authenticateUser = (req, res, next) => {
  const id = req.get('X-Test-User');
  if (!id) return realUser(req, res, next);
  req.auth = { userId: Number(id), userPublicId: `u-${id}`, sessionType: 'APP' };
  req.activeRoles = ['CUSTOMER'];
  return next();
};
auth.authenticateAdmin = (req, res, next) => {
  const permissions = req.get('X-Test-Admin');
  if (!permissions) return realAdmin(req, res, next);
  req.auth = { userId: 9 };
  req.admin = { adminUserId: 3, isSuperAdmin: false, permissions: permissions.split(',') };
  return next();
};

const ApiError = require('../src/utils/ApiError');
const complaints = require('../src/services/legal/complaint.service');
const { overview } = require('../src/services/legal/adminAppointment.service');
const v = require('../src/validators/legal/complaint.validators');

const NOW = new Date('2027-01-12T06:00:00.000Z');
const LATER = new Date('2027-01-13T06:00:00.000Z');
const pub = (n) => `00000000-0000-4000-8000-0000000000${n}`;
const [ADMIN, ADV, ADV2, ANA, BIMAL] = [9, 10, 20, 31, 32]; // user ids
const [A1, A2, B1] = ['LAAAAAAAA2', 'LAAAAAAAA3', 'LAAAAAAAA4']; // Ana, Ana (other advocate), Bimal
const [CASE, CASE_B] = ['LCAAAAAAA2', 'LCAAAAAAA3'];

const makeDb = (options) => {
  const db = makeLockingDb(options);
  for (const [id, fullName] of [[ADMIN, 'Admin Person'], [ADV, 'A. Advocate'], [ADV2, 'B. Advocate'], [ANA, 'Ana Client'], [BIMAL, 'Bimal Client']]) {
    db.add('user', { id: BigInt(id), publicId: pub(id === 9 ? '09' : id), fullName, phone: `+9190000000${id}`, status: 'ACTIVE', deletedAt: null });
  }
  db.add('adminUser', { id: 3n, userId: 9n });
  for (const id of [ADV, ADV2]) db.add('advocateProfile', { id: BigInt(id + 700), userId: BigInt(id), verificationStatus: 'APPROVED' });
  const at = new Date('2027-01-11T04:30:00.000Z');
  for (const [appointmentCode, clientId, advocateId] of [[A1, ANA, 710n], [A2, ANA, 720n], [B1, BIMAL, 710n]]) {
    db.add('advocateAppointment', { appointmentCode, clientId: BigInt(clientId), advocateId, status: 'CONFIRMED', appointmentAt: at, endsAt: new Date(+at + 1800000), activeSlotAt: null, idempotencyKey: appointmentCode, clientNote: 'SECRET NOTE' });
  }
  for (const [caseCode, clientId] of [[CASE, ANA], [CASE_B, BIMAL]]) {
    db.add('legalCase', { caseCode, clientId: BigInt(clientId), advocateId: 710n, status: 'ACTIVE', title: 'SECRET TITLE', description: 'SECRET TEXT' });
  }
  return db;
};
const setup = (options) => {
  const db = makeDb(options);
  const pushed = [];
  const deps = { prisma: db.prisma, now: () => NOW, pushToUser: (m) => pushed.push(m) };
  return { db, deps, pushed, later: { ...deps, now: () => LATER } };
};
const refuses = (promise, statusCode, errorCode) =>
  assert.rejects(promise, (e) => (assert.ok(e instanceof ApiError, e.stack), assert.deepEqual([e.statusCode, e.errorCode], [statusCode, errorCode], e.stack), true));
const words = { category: 'NO_SHOW', description: 'The advocate did not join.' };
const raise = async (deps, over = {}, userId = ANA) => (await complaints.create({ userId, data: { appointmentCode: A1, ...words, ...over } }, deps)).complaint;
const by = (userId = ADMIN) => ({ admin: { adminUserId: 3 }, req: { auth: { userId } } });
const answer = (code, status, deps, { note = status === 'IN_REVIEW' ? undefined : 'We spoke to the advocate.', userId } = {}) => complaints.setStatus({ code, status, note, ...by(userId) }, deps);

describe('Client', () => {
  test('complains about an own appointment, an own case, or both', async () => {
    const { db, deps } = setup();
    const c = await raise(deps);
    assert.match(c.complaintCode, /^LP[A-HJ-NP-Z2-9]{8}$/);
    assert.deepEqual(c, { complaintCode: c.complaintCode, ...words, status: 'OPEN', appointmentCode: A1, caseCode: null, resolutionNote: null, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), closedAt: null });
    assert.equal((await raise(deps, { appointmentCode: undefined, caseCode: CASE })).caseCode, CASE);
    const both = await raise(deps, { caseCode: CASE, category: 'FEE' });
    assert.deepEqual([both.appointmentCode, both.caseCode], [A1, CASE]);
    assert.equal(db.all('notification').length, 0);
  });

  test('never about the appointment or case of someone else, also not for the advocate', async () => {
    const { db, deps } = setup();
    await refuses(raise(deps, { appointmentCode: B1 }), 404, 'APPOINTMENT_NOT_FOUND');
    await refuses(raise(deps, { appointmentCode: undefined, caseCode: CASE_B }), 404, 'CASE_NOT_FOUND');
    await refuses(raise(deps, { caseCode: CASE_B }), 404, 'CASE_NOT_FOUND');
    await refuses(raise(deps, {}, ADV), 404, 'APPOINTMENT_NOT_FOUND');
    await refuses(raise(deps, { appointmentCode: A2, caseCode: CASE }), 400, 'COMPLAINT_SUBJECT_MISMATCH');
    assert.equal(db.all('legalComplaint').length, 0);
  });

  test('the same complaint once while it is open, and at most five open ones', async () => {
    const { db, deps } = setup();
    const first = await raise(deps);
    await assert.rejects(raise(deps), (e) => (assert.deepEqual([e.errorCode, e.details], ['COMPLAINT_ALREADY_OPEN', { complaintCode: first.complaintCode }]), true));
    await answer(first.complaintCode, 'IN_REVIEW', deps);
    await refuses(raise(deps), 409, 'COMPLAINT_ALREADY_OPEN');
    for (const over of [{ category: 'FEE' }, { caseCode: CASE }, { appointmentCode: A2 }, { category: 'OTHER' }]) await raise(deps, over);
    await refuses(raise(deps, { category: 'PRIVACY' }), 409, 'COMPLAINT_LIMIT');
    await raise(deps, { appointmentCode: B1 }, BIMAL); // another client has an own limit
    await answer(first.complaintCode, 'RESOLVED', deps);
    await raise(deps); // closed: the same can be raised again
    assert.equal(db.all('legalComplaint').length, 7);
  });

  test('two requests at once make one complaint', async () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const { db, deps } = setup({ seed });
      const results = await Promise.allSettled([raise(deps), raise(deps), raise(deps)]);
      assert.deepEqual(results.map((r) => r.reason?.errorCode ?? 'OK').sort(), ['COMPLAINT_ALREADY_OPEN', 'COMPLAINT_ALREADY_OPEN', 'OK']);
      assert.equal(db.all('legalComplaint').length, 1);
    }
  });

  test('not from a deleted or stopped account', async () => {
    for (const change of [{ status: 'SUSPENDED' }, { deletedAt: NOW }]) {
      const { db, deps } = setup();
      Object.assign(db.data.user.get(31n), change);
      await refuses(raise(deps), 401, 'ACCOUNT_INACTIVE');
    }
  });

  test('reads only the own ones, newest first, in pages', async () => {
    const { deps, later } = setup();
    const a = await raise(deps);
    const b = await raise(later, { category: 'FEE' });
    await raise(deps, { appointmentCode: B1 }, BIMAL);
    const page = (n, pageSize = 1) => complaints.listOwn({ userId: ANA, page: n, pageSize }, deps);
    assert.deepEqual([(await page(1)).items[0].complaintCode, (await page(2)).items[0].complaintCode, (await page(1)).pagination], [b.complaintCode, a.complaintCode, { page: 1, pageSize: 1, total: 2 }]);
    assert.equal((await page(1, 20)).items.length, 2);
    assert.deepEqual((await complaints.getOwn({ userId: ANA, code: a.complaintCode }, deps)).complaint, a);
    for (const userId of [BIMAL, ADV]) await refuses(complaints.getOwn({ userId, code: a.complaintCode }, deps), 404, 'COMPLAINT_NOT_FOUND');
  });
});

describe('Admin', () => {
  test('sees what the client wrote, the two people and codes, and nothing of the case', async () => {
    const { db, deps } = setup();
    const { complaintCode: code } = await raise(deps, { caseCode: CASE });
    db.selects.length = 0;
    const { items: [listed], pagination } = await complaints.listForAdmin({ page: 1, pageSize: 20 }, deps);
    assert.ok(!db.selects.includes('legalComplaint.description'), 'the list does not even read the text');
    const { complaint } = await complaints.getForAdmin({ code }, deps);
    const shared = {
      complaintCode: code, category: 'NO_SHOW', status: 'OPEN', createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), closedAt: null,
      complainant: { publicId: pub(ANA), fullName: 'Ana Client' }, advocate: { publicId: pub(ADV), fullName: 'A. Advocate' },
      appointment: { appointmentCode: A1, status: 'CONFIRMED', startsAt: '2027-01-11T04:30:00.000Z' }, case: { caseCode: CASE, status: 'ACTIVE' },
    };
    assert.deepEqual(listed, shared, 'the list has no text');
    assert.deepEqual(complaint, { ...shared, description: words.description, resolutionNote: null, handledBy: null, nextStatuses: ['IN_REVIEW', 'RESOLVED', 'REJECTED'] });
    assert.equal(pagination.total, 1);
    const read = new Set(db.selects);
    for (const column of ['legalCase.title', 'legalCase.description', 'legalCase.closingNote', 'advocateAppointment.clientNote', 'advocateAppointment.statusReason', 'user.phone']) assert.ok(!read.has(column), column);
  });

  test('works for a complaint about a case only', async () => {
    const { deps } = setup();
    const { complaintCode: code } = await raise(deps, { appointmentCode: undefined, caseCode: CASE });
    const { complaint } = await answer(code, 'IN_REVIEW', deps);
    assert.deepEqual([complaint.appointment, complaint.case.caseCode, complaint.advocate.fullName], [null, CASE, 'A. Advocate']);
  });

  test('filters', async () => {
    const { deps } = setup();
    const a = await raise(deps);
    const b = await raise(deps, { category: 'FEE' });
    await answer(a.complaintCode, 'REJECTED', deps);
    const codes = async (filter) => (await complaints.listForAdmin({ page: 1, pageSize: 20, ...filter }, deps)).items.map((c) => c.complaintCode);
    assert.deepEqual(await codes({ status: 'OPEN' }), [b.complaintCode]);
    assert.deepEqual(await codes({ category: 'NO_SHOW' }), [a.complaintCode]);
    assert.deepEqual(await codes({ code: a.complaintCode }), [a.complaintCode]);
    assert.equal((await codes({})).length, 2);
  });

  test('review, then an answer: stored, audit-logged without the answer, and the client is told', async () => {
    const { db, deps, later, pushed } = setup();
    const { complaintCode: code } = await raise(deps);
    const first = (await answer(code, 'IN_REVIEW', deps)).complaint;
    assert.deepEqual([first.status, first.closedAt, first.resolutionNote, first.handledBy, first.nextStatuses], ['IN_REVIEW', null, null, { fullName: 'Admin Person' }, ['RESOLVED', 'REJECTED']]);
    const last = (await answer(code, 'RESOLVED', later)).complaint;
    assert.deepEqual([last.status, last.closedAt, last.updatedAt, last.resolutionNote, last.nextStatuses], ['RESOLVED', LATER.toISOString(), LATER.toISOString(), 'We spoke to the advocate.', []]);
    assert.deepEqual((({ status, resolutionNote }) => [status, resolutionNote])((await complaints.getOwn({ userId: ANA, code }, deps)).complaint), ['RESOLVED', 'We spoke to the advocate.']);

    const audit = db.all('adminAuditLog');
    assert.deepEqual(audit.map((e) => [e.action, e.targetType, e.targetId, JSON.parse(e.metadata)]), [['OPEN', 'IN_REVIEW'], ['IN_REVIEW', 'RESOLVED']].map(([from, to]) => ['LEGAL_COMPLAINT_STATUS_CHANGED', 'legal_complaint', db.all('legalComplaint')[0].id, { complaintCode: code, from, to }]));
    assert.deepEqual(db.all('notification').map((n) => [n.userId, n.body, JSON.parse(n.data)]), Array(2).fill([31n, 'Your complaint has an update', { type: 'LEGAL_COMPLAINT_UPDATED', complaintCode: code }]));
    assert.equal(pushed.length, 2);
  });

  test('a closed complaint stays closed, and nothing goes back to OPEN', async () => {
    const { deps } = setup();
    for (const end of ['RESOLVED', 'REJECTED']) {
      const { complaintCode: code } = await raise(deps);
      await answer(code, end, deps);
      for (const status of ['IN_REVIEW', 'RESOLVED', 'REJECTED']) await refuses(answer(code, status, deps), 409, 'INVALID_TRANSITION');
    }
    const { complaintCode: code } = await raise(deps);
    await answer(code, 'IN_REVIEW', deps);
    for (const status of ['IN_REVIEW', 'OPEN']) await refuses(answer(code, status, deps), 409, 'INVALID_TRANSITION');
    await refuses(answer('LPAAAAAAAA', 'RESOLVED', deps), 404, 'COMPLAINT_NOT_FOUND');
  });

  test('an admin who is the client or the advocate cannot decide', async () => {
    const { db, deps } = setup();
    const { complaintCode: code } = await raise(deps);
    for (const userId of [ANA, ADV]) await refuses(answer(code, 'REJECTED', deps, { userId }), 403, 'OWN_COMPLAINT');
    assert.deepEqual([db.all('legalComplaint')[0].status, db.all('adminAuditLog').length], ['OPEN', 0]);
  });

  test('two admins at once: one answer, one audit entry, one message', async () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const { db, deps } = setup({ seed });
      const { complaintCode: code } = await raise(deps);
      const results = await Promise.allSettled([answer(code, 'RESOLVED', deps), answer(code, 'REJECTED', deps)]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      const refused = results.find((r) => r.status === 'rejected').reason;
      assert.ok(['COMPLAINT_CHANGED', 'INVALID_TRANSITION'].includes(refused.errorCode), refused.stack);
      assert.deepEqual([db.all('adminAuditLog').length, db.all('notification').length], [1, 1]);
    }
  });

  test('no change without its audit entry; a failing message does not undo the answer', async () => {
    const { db, deps } = setup();
    const { complaintCode: code } = await raise(deps);
    db.failNext = { model: 'adminAuditLog', error: new Error('down') };
    await assert.rejects(answer(code, 'RESOLVED', deps), /down/);
    assert.deepEqual([db.all('legalComplaint')[0].status, db.all('notification').length], ['OPEN', 0]);
    db.failNext = { model: 'notification', error: new Error('down') };
    assert.equal((await answer(code, 'RESOLVED', deps)).complaint.status, 'RESOLVED');
  });

  test('the overview counts complaints by status', async () => {
    const { deps } = setup();
    const { complaintCode } = await raise(deps);
    await raise(deps, { category: 'FEE' });
    await answer(complaintCode, 'REJECTED', deps);
    assert.deepEqual((await overview(deps)).complaints, { OPEN: 1, IN_REVIEW: 0, RESOLVED: 0, REJECTED: 1 });
  });
});

describe('Input and routes (the real app, stubbed logins, real permission checks)', () => {
  let server;
  let base;
  before(async () => {
    server = require('../src/app').listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api`;
  });
  after(() => new Promise((r) => server.close(r)));
  beforeEach(() => void (current = makeDb()));
  const call = async (method, url, headers = {}, body) => {
    const res = await fetch(base + url, { method, headers: { connection: 'close', ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    const { code, data } = await res.json();
    return { status: res.status, code, data };
  };
  const CLIENT = { 'x-test-user': String(ANA) };
  const MANAGER = { 'x-test-admin': 'advocates.manage' };

  test('input', () => {
    const ok = (schema, value) => schema.safeParse(value).success;
    const good = { appointmentCode: A1, ...words };
    assert.deepEqual(v.createBody.parse({ ...good, appointmentCode: 'laaaaaaaa2', description: `  ${words.description} ` }), good);
    for (const over of [{ appointmentCode: undefined }, { appointmentCode: CASE }, { caseCode: A1 }, { category: 'RUDE' }, { description: 'short' }, { description: 'x'.repeat(3001) }, { status: 'RESOLVED' }, { complainantId: 1 }]) assert.equal(ok(v.createBody, { ...good, ...over }), false, JSON.stringify(over));
    assert.equal(ok(v.statusBody, { status: 'IN_REVIEW' }), true);
    for (const bad of [{ status: 'OPEN' }, { status: 'OPEN', note: 'An answer' }, { status: 'RESOLVED' }, { status: 'REJECTED', note: '    ' }, { status: 'IN_REVIEW', note: 'An answer' }, { status: 'RESOLVED', note: 'x'.repeat(2001) }]) assert.equal(ok(v.statusBody, bad), false, JSON.stringify(bad));
  });

  test('a client and an admin handle a complaint while every public switch is off', async () => {
    const sent = await call('POST', '/legal-complaints', CLIENT, { appointmentCode: A1, ...words });
    assert.equal(sent.status, 201);
    const code = sent.data.complaint.complaintCode;
    assert.equal((await call('GET', '/legal-complaints', CLIENT)).data.items.length, 1);
    assert.equal((await call('GET', '/admin/legal/complaints?status=OPEN', MANAGER)).data.items[0].complaintCode, code);
    assert.equal((await call('POST', `/admin/legal/complaints/${code}/status`, MANAGER, { status: 'RESOLVED', note: 'We spoke to the advocate.' })).data.complaint.status, 'RESOLVED');
    assert.equal((await call('GET', `/legal-complaints/${code}`, CLIENT)).data.complaint.resolutionNote, 'We spoke to the advocate.');
  });

  test('the right login and permission', async () => {
    const code = (await call('POST', '/legal-complaints', CLIENT, { appointmentCode: A1, ...words })).data.complaint.complaintCode;
    for (const [method, url, body] of [['GET', ''], ['GET', `/${code}`], ['POST', '', { appointmentCode: A1, ...words }]]) assert.equal((await call(method, `/legal-complaints${url}`, {}, body)).status, 401);
    for (const [method, url, body] of [['GET', ''], ['GET', `/${code}`], ['POST', `/${code}/status`, { status: 'IN_REVIEW' }]]) {
      for (const headers of [{}, CLIENT]) assert.equal((await call(method, `/admin/legal/complaints${url}`, headers, body)).status, 401);
      assert.equal((await call(method, `/admin/legal/complaints${url}`, { 'x-test-admin': 'roles.review,jobs.manage' }, body)).status, 403);
      assert.equal((await call(method, `/admin/legal/complaints${url}`, MANAGER, body)).status, 200);
    }
    for (const url of ['/legal-complaints?status=OPEN', '/legal-complaints/1']) assert.deepEqual(await call('GET', url, CLIENT).then((r) => [r.status, r.code]), [400, 'VALIDATION_ERROR']);
  });
});
