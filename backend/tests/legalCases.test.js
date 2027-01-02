// Legal Services Phase 7: cases, hearings, notes, documents, versions, access log, reminders,
// clean-up, permissions.
// NO DATABASE, no real storage, no real scanner: an in-memory model of rows, locks and
// transactions (helpers/lockingDb.js), in-memory storage and header-driven login stubs.
process.env.LEGAL_PUBLIC_ACCESS_ALLOWED = '';
require('./helpers/setup');
const { makeLockingDb } = require('./helpers/lockingDb');
const { makeStorage } = require('./helpers/legalDb');
const assert = require('node:assert/strict');
const { test, describe, before, after, beforeEach } = require('node:test');

let current;
let currentStorage;
const cleanScanner = () => ({ configured: true, scan: async () => ({ engine: 'ClamAV 1.4.1/27500', scannedAt: new Date() }), selfTest: async () => {} });
require('../src/config/prisma').getPrisma = () => current.prisma;
require('../src/config/storage').getStorage = () => currentStorage;
require('../src/services/legal/malwareScan').getScanner = cleanScanner;
require('../src/services/push.service').sendToUser = async () => {};
const auth = require('../src/middleware/auth');
const realUser = auth.authenticateUser;
const realAdmin = auth.authenticateAdmin;
auth.authenticateUser = (req, res, next) => {
  const who = req.get('X-Test-User'); // "<id>:<ROLE>"
  if (!who) return realUser(req, res, next);
  const [id, roles] = who.split(':');
  req.auth = { userId: Number(id), userPublicId: `u-${id}`, sessionType: 'APP' };
  req.activeRoles = roles.split(',');
  return next();
};
auth.authenticateAdmin = (req, res, next) => {
  if (!req.get('X-Test-Admin')) return realAdmin(req, res, next);
  req.auth = { userId: 9 };
  req.admin = { adminUserId: 3, isSuperAdmin: true, permissions: ['roles.review', 'advocates.manage'] };
  return next();
};

const config = require('../src/config/env');
const ApiError = require('../src/utils/ApiError');
const legalCrypto = require('../src/services/legal/legalCrypto');
const settings = require('../src/services/legal/legalSettings.store');
const cases = require('../src/services/legal/legalCase.service');
const hearings = require('../src/services/legal/caseHearing.service');
const notes = require('../src/services/legal/caseNote.service');
const documents = require('../src/services/legal/legalDocument.service');
const adminSide = require('../src/services/legal/adminAppointment.service');
const jobs = require('../src/services/legal/legalJobs.service');
const rules = require('../src/services/legal/caseStatus.rules');
const v = require('../src/validators/legal/case.validators');

const NOW = new Date('2027-01-12T06:00:00.000Z'); // Tuesday 11:30 in India
const pub = (n) => `00000000-0000-4000-8000-0000000000${n}`;
const [ADV, ADV2, ANA, BIMAL] = [10, 20, 31, 32]; // user ids
const KEY = `1:${Buffer.alloc(32, 7).toString('base64')}`;
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\nCONFIDENTIAL TEXT\n%%EOF\n');
const PDF2 = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\nSECOND VERSION\n%%EOF\n');
const OPINION = {
  lawyerName: 'C. Example', lawyerEnrolmentNo: 'WB/9/2001', opinionDate: '2027-01-02', documentReference: 'OP-1', outcome: 'ALLOWED',
  features: ['DIRECTORY', 'BOOKING'], topics: ['C1', 'C2', 'C3', 'C5'], conditions: 'None', approvedBy: 'Owner',
};
const OPEN_UPLOADS = {
  uploadsEnabled: true,
  documentKeyFingerprints: [{ version: 1, fingerprint: legalCrypto.fingerprintOf(Buffer.alloc(32, 7)) }],
  uploadConfirmations: { keyBackupsChecked: true, fileBackupWorking: true, retentionAndNoticeApproved: true },
};
const seed = (db, over = {}) => {
  db.data.platformSetting.clear();
  db.add('platformSetting', {
    settingKey: 'legal_services', updatedAt: NOW, updatedByAdminId: 3n, updatedByAdmin: null,
    settingValue: JSON.stringify({ ...settings.DEFAULTS, directoryEnabled: true, bookingEnabled: true, legalOpinion: OPINION, consentVersion: '2027-01', ...OPEN_UPLOADS, ...over }),
  });
};
const [DONE, DONE2, WAITING] = ['LAAAAAAAA2', 'LAAAAAAAA3', 'LAAAAAAAA4'];
const makeDb = (options) => {
  const db = makeLockingDb(options);
  seed(db);
  db.add('legalPracticeArea', { id: 3n, areaKey: 'FAMILY', name: 'Family', isActive: true });
  db.add('legalPracticeArea', { id: 5n, areaKey: 'CIVIL', name: 'Civil', isActive: true });
  for (const [id, fullName] of [[ADV, 'A. Advocate'], [ADV2, 'B. Advocate'], [ANA, 'Ana Client'], [BIMAL, 'Bimal Client']]) {
    db.add('user', { id: BigInt(id), publicId: pub(id), fullName, phone: `+9190000000${id}`, avatarUrl: null, status: 'ACTIVE', deletedAt: null });
  }
  for (const userId of [ADV, ADV2]) {
    db.add('advocateProfile', { id: BigInt(userId + 700), userId: BigInt(userId), verificationStatus: 'APPROVED' });
    db.add('advocatePracticeArea', { advocateId: BigInt(userId + 700), practiceAreaId: 3n });
  }
  const at = new Date('2027-01-11T04:30:00.000Z');
  for (const [appointmentCode, clientId, status] of [[DONE, ANA, 'COMPLETED'], [DONE2, BIMAL, 'CONFIRMED'], [WAITING, ANA, 'PENDING']]) {
    db.add('advocateAppointment', { appointmentCode, clientId: BigInt(clientId), advocateId: 710n, status, appointmentAt: at, endsAt: new Date(+at + 1800000), activeSlotAt: null, idempotencyKey: appointmentCode, completedAt: status === 'COMPLETED' ? at : null });
  }
  return db;
};
const setup = (options) => {
  const db = makeDb(options);
  const storage = makeStorage();
  const deps = { prisma: db.prisma, storage, scanner: cleanScanner(), documentKeys: KEY, publicAccessAllowed: true, now: () => NOW, pushToUser: () => {} };
  return { db, storage, deps, at: (time) => ({ ...deps, now: () => new Date(time) }) };
};
const offline = () => ({ ...makeStorage(), assertReady: () => { throw new Error('not configured'); } });
const refuses = (promise, statusCode, errorCode) =>
  assert.rejects(promise, (e) => (assert.ok(e instanceof ApiError, e.stack), assert.deepEqual([e.statusCode, e.errorCode], [statusCode, errorCode], e.stack), true));
const codeOf = (r) => (r.status === 'fulfilled' ? 'OK' : r.reason.errorCode || r.reason.stack);
const together = async (...work) => (await Promise.allSettled(work)).map(codeOf).sort();
const client = (code, userId = ANA) => ({ side: 'CLIENT', userId, code });
const advocate = (code, userId = ADV) => ({ side: 'ADVOCATE', userId, code });
const proposal = (over = {}) => ({ appointmentCode: DONE, title: 'Family matter', practiceAreaId: 3, caseType: 'COURT_CASE', ...over });
const propose = async (deps, over, userId = ADV) => (await cases.propose({ userId, data: proposal(over) }, deps)).case.caseCode;
const accept = (code, deps, userId = ANA) => cases.act({ ...client(code, userId), action: 'ACCEPT', consentVersion: '2027-01' }, deps);
const active = async (deps, over, userId) => {
  const code = await propose(deps, over);
  await accept(code, deps, userId);
  return code;
};
const row = (db, code) => db.all('legalCase').find((c) => c.caseCode === code);
const eventsOf = (db) => db.all('legalCaseEvent').map((e) => e.eventType);
const told = (db) => db.all('notification').map((n) => [Number(n.userId), n.notificationType]);
const upload = async (deps, who, over = {}) => {
  const { code, ...rest } = who;
  return (await documents.upload({ ...rest, caseCode: code, category: 'EVIDENCE', title: 'Certificate', visibility: 'SHARED', body: PDF, req: null, ...over }, deps)).document;
};

describe('Creating a case', () => {
  test('proposed by the advocate from an own appointment, with a reference number; the client accepts', async () => {
    const { db, deps } = setup();
    const { case: c } = await cases.propose({ userId: ADV, data: proposal({ court: { name: 'District Court', caseNo: 'MS 12/2027', cnrNumber: 'WBBK010001232027' } }) }, deps);
    assert.match(c.caseCode, /^LC[A-Z2-9]{8}$/);
    assert.deepEqual([c.status, c.caseType, c.practiceArea, c.appointmentCode, c.client, c.readOnly, c.availableActions], ['PROPOSED', 'COURT_CASE', { id: 3, name: 'Family' }, DONE, { fullName: 'Ana Client' }, true, ['WITHDRAW']]);
    assert.deepEqual(c.court, { name: 'District Court', caseNo: 'MS 12/2027', cnrNumber: 'WBBK010001232027' });
    const { case: accepted } = await accept(c.caseCode, deps);
    assert.deepEqual([accepted.status, accepted.acceptedAt, accepted.availableActions, accepted.readOnly], ['ACTIVE', NOW.toISOString(), ['CLOSE'], false]);
    assert.equal(row(db, c.caseCode).consentVersion, '2027-01');
    assert.match(accepted.notice, /not a court filing/);
    assert.deepEqual(told(db), [[ANA, 'LEGAL_CASE_PROPOSED'], [ADV, 'LEGAL_CASE_UPDATED']]);
    assert.deepEqual((await cases.events(client(c.caseCode), deps)).items.map((e) => [e.event, e.status, e.by]), [['PROPOSED', 'PROPOSED', 'ADVOCATE'], ['ACCEPTED', 'ACTIVE', 'CLIENT']]);
  });

  test('not from another advocate\'s or a waiting appointment, and only in an own, active area', async () => {
    const { db, deps } = setup();
    await refuses(propose(deps, {}, ADV2), 404, 'APPOINTMENT_NOT_FOUND');
    await refuses(propose(deps, {}, ANA), 404, 'APPOINTMENT_NOT_FOUND');
    await refuses(propose(deps, { appointmentCode: WAITING }), 409, 'INVALID_TRANSITION');
    await refuses(propose(deps, { practiceAreaId: 5 }), 400, 'PRACTICE_AREA_UNAVAILABLE');
    db.data.legalPracticeArea.get(3n).isActive = false;
    await refuses(propose(deps), 400, 'PRACTICE_AREA_UNAVAILABLE');
    db.data.legalPracticeArea.get(3n).isActive = true;
    for (const gone of [{ status: 'DELETED' }, { deletedAt: NOW }]) {
      const user = db.data.user.get(31n);
      db.data.user.set(31n, { ...user, ...gone });
      await refuses(propose(deps), 409, 'CLIENT_NOT_AVAILABLE');
      db.data.user.set(31n, user);
    }
    db.data.advocateProfile.get(710n).verificationStatus = 'SUSPENDED';
    await refuses(propose(deps), 403, 'ROLE_SUSPENDED');
    assert.equal(db.all('legalCase').length, 0);
  });

  test('one open case per appointment, also with simultaneous requests; a new one after declining', async () => {
    for (const number of [1, 2, 3, 4, 5]) {
      const { db, deps } = setup({ seed: number });
      assert.deepEqual(await together(propose(deps), propose(deps), propose(deps)), ['CASE_ALREADY_OPEN', 'CASE_ALREADY_OPEN', 'OK']);
      const [{ caseCode }] = db.all('legalCase');
      await cases.act({ ...client(caseCode), action: 'DECLINE', note: 'Not now' }, deps);
      await propose(deps);
    }
    const { db, deps } = setup({ locks: false, seed: 3 });
    await together(propose(deps), propose(deps), propose(deps));
    assert.ok(db.all('legalCase').length > 1, 'the model notices missing locks');
  });

  test('proposing and accepting need the booking switch and the current terms; an accepted case works without', async () => {
    const { db, deps } = setup();
    const code = await propose(deps);
    await refuses(cases.act({ ...client(code), action: 'ACCEPT', consentVersion: 'old' }, deps), 409, 'CONSENT_OUTDATED');
    const locked = { ...deps, publicAccessAllowed: undefined }; // the real server setting
    await refuses(propose(locked, { appointmentCode: DONE2 }), 404, 'LEGAL_SERVICES_DISABLED');
    await refuses(accept(code, locked), 404, 'LEGAL_SERVICES_DISABLED');
    seed(db, { bookingEnabled: false });
    await refuses(accept(code, deps), 404, 'LEGAL_SERVICES_DISABLED');
    seed(db);
    await accept(code, deps);
    seed(db, { bookingEnabled: false });
    await hearings.add({ ...advocate(code), data: { hearingAt: new Date('2027-02-15T05:00:00Z') } }, locked);
    await cases.act({ ...client(code), action: 'CLOSE' }, locked);
  });
});

describe('Status', () => {
  test('exactly the allowed changes, by the right side', async () => {
    const allowed = { 'PROPOSED CLIENT': ['ACCEPT', 'DECLINE'], 'PROPOSED ADVOCATE': ['WITHDRAW'], 'ACTIVE CLIENT': ['CLOSE'], 'ACTIVE ADVOCATE': ['HOLD', 'CLOSE'], 'ON_HOLD CLIENT': ['CLOSE'], 'ON_HOLD ADVOCATE': ['RESUME', 'CLOSE'] };
    for (const status of ['PROPOSED', 'ACTIVE', 'ON_HOLD', 'CLOSED', 'DECLINED', 'WITHDRAWN']) {
      for (const side of ['CLIENT', 'ADVOCATE']) assert.deepEqual(rules.availableActions(status, side), allowed[`${status} ${side}`] || [], `${status} ${side}`);
    }
    const { db, deps } = setup();
    const code = await propose(deps);
    await refuses(cases.act({ ...advocate(code), action: 'ACCEPT', consentVersion: '2027-01' }, deps), 409, 'INVALID_TRANSITION');
    await refuses(cases.act({ ...client(code), action: 'WITHDRAW' }, deps), 409, 'INVALID_TRANSITION');
    await accept(code, deps);
    await cases.act({ ...advocate(code), action: 'HOLD', note: 'Waiting for papers' }, deps);
    await cases.act({ ...advocate(code), action: 'RESUME' }, deps);
    assert.deepEqual([row(db, code).status, db.all('legalCaseEvent').at(-2).reason], ['ACTIVE', 'Waiting for papers']);
  });

  test('closing keeps the note and the retention date, and makes the case read-only', async () => {
    const { db, deps } = setup();
    seed(db, { closedCaseRetentionDays: 400 });
    const code = await active(deps);
    const doc = await upload(deps, client(code));
    const { note } = await notes.add({ ...client(code), visibility: 'SHARED', body: 'Hello' }, deps);
    await hearings.add({ ...advocate(code), data: { hearingAt: new Date('2027-02-15T05:00:00Z') } }, deps);
    const { case: closed } = await cases.act({ ...advocate(code), action: 'CLOSE', note: 'Order received.' }, deps);
    assert.deepEqual([closed.status, closed.closingNote, closed.closedAt, closed.nextHearing, closed.readOnly, closed.availableActions], ['CLOSED', 'Order received.', NOW.toISOString(), null, true, []]);
    assert.equal(row(db, code).purgeAfter.toISOString(), '2028-02-16T00:00:00.000Z');
    for (const change of [
      () => cases.edit({ userId: ADV, code, data: { title: 'Other' } }, deps),
      () => hearings.add({ ...advocate(code), data: { hearingAt: NOW } }, deps),
      () => notes.add({ ...client(code), visibility: 'SHARED', body: 'x' }, deps),
      () => notes.remove({ ...client(code), id: note.id }, deps),
      () => upload(deps, client(code)),
      () => documents.uploadVersion({ userId: ANA, publicId: doc.id, body: PDF2 }, deps),
      () => documents.remove({ userId: ANA, publicId: doc.id }, deps),
    ]) await refuses(change(), 409, 'CASE_CLOSED');
    await refuses(cases.act({ ...client(code), action: 'CLOSE' }, deps), 409, 'INVALID_TRANSITION');
    assert.ok((await documents.open({ userId: ANA, publicId: doc.id }, deps)).body.equals(PDF), 'still readable');
    const other = await active(deps);
    await cases.act({ ...client(other), action: 'CLOSE', note: 'Settled' }, deps);
    assert.deepEqual([row(db, other).closingNote, db.all('legalCaseEvent').at(-1).reason], [null, 'Settled']);
  });

  test('accepting and withdrawing at the same moment: one wins', async () => {
    for (const number of [1, 2, 3, 4, 5, 6]) {
      const { db, deps } = setup({ seed: number });
      const code = await propose(deps);
      assert.deepEqual(await together(accept(code, deps), cases.act({ ...advocate(code), action: 'WITHDRAW' }, deps)), ['INVALID_TRANSITION', 'OK']);
      assert.equal(eventsOf(db).length, 2);
    }
  });

  test('before acceptance nothing can be added', async () => {
    const { deps } = setup();
    const code = await propose(deps);
    await refuses(hearings.add({ ...advocate(code), data: { hearingAt: NOW } }, deps), 409, 'CASE_NOT_ACCEPTED');
    await refuses(notes.add({ ...advocate(code), visibility: 'PRIVATE', body: 'x' }, deps), 409, 'CASE_NOT_ACCEPTED');
    await refuses(upload(deps, advocate(code)), 409, 'CASE_NOT_ACCEPTED');
  });
});

describe('Access', () => {
  test('every function: someone else\'s case is not found, on either side', async () => {
    const { db, deps } = setup();
    const code = await active(deps);
    const doc = await upload(deps, client(code));
    const before = JSON.stringify([...db.all('legalCase'), ...db.all('legalCaseEvent')], (k, x) => (typeof x === 'bigint' ? String(x) : x));
    for (const who of [client(code, BIMAL), client(code, ADV), advocate(code, ADV2), advocate(code, ANA)]) {
      for (const call of [
        () => cases.get(who, deps),
        () => cases.events(who, deps),
        () => cases.act({ ...who, action: 'CLOSE', note: 'Closing' }, deps),
        () => hearings.list(who, deps),
        () => notes.list({ ...who, page: 1, pageSize: 20 }, deps),
        () => notes.add({ ...who, visibility: 'SHARED', body: 'x' }, deps),
        () => notes.remove({ ...who, id: 1 }, deps),
        () => documents.list({ side: who.side, userId: who.userId, caseCode: code }, deps),
        () => upload(deps, who),
      ]) await refuses(call(), 404, 'CASE_NOT_FOUND');
      assert.equal((await cases.list({ ...who, view: 'ALL', page: 1, pageSize: 20 }, deps)).pagination.total, 0);
    }
    for (const userId of [ADV2, ANA]) {
      await refuses(cases.edit({ userId, code, data: { title: 'Mine' } }, deps), 404, 'CASE_NOT_FOUND');
      await refuses(hearings.add({ userId, code, data: { hearingAt: NOW } }, deps), 404, 'CASE_NOT_FOUND');
      await refuses(hearings.update({ userId, code, id: 1, data: { purpose: 'x' } }, deps), 404, 'CASE_NOT_FOUND');
    }
    for (const userId of [BIMAL, ADV2, 9]) {
      for (const call of [documents.open, documents.versions, documents.accessLog, documents.remove, documents.uploadVersion]) await refuses(call({ userId, publicId: doc.id, body: PDF }, deps), 404, 'DOCUMENT_NOT_FOUND');
      await refuses(documents.list({ side: userId === ADV2 ? 'ADVOCATE' : 'CLIENT', userId, appointmentCode: DONE }, deps), 404, 'APPOINTMENT_NOT_FOUND');
    }
    assert.equal(JSON.stringify([...db.all('legalCase'), ...db.all('legalCaseEvent')], (k, x) => (typeof x === 'bigint' ? String(x) : x)), before);
    assert.equal(db.all('legalDocumentAccessLog').length, 1, 'only the upload');
  });

  test('a suspended advocate changes nothing and opens no document; the client keeps access', async () => {
    const { db, deps } = setup();
    const code = await active(deps);
    const doc = await upload(deps, client(code));
    db.data.advocateProfile.get(710n).verificationStatus = 'SUSPENDED';
    await refuses(notes.add({ ...advocate(code), visibility: 'PRIVATE', body: 'x' }, deps), 403, 'ROLE_SUSPENDED');
    await refuses(cases.act({ ...advocate(code), action: 'HOLD' }, deps), 403, 'ROLE_SUSPENDED');
    await refuses(upload(deps, advocate(code)), 403, 'ROLE_SUSPENDED');
    await refuses(documents.open({ userId: ADV, publicId: doc.id }, deps), 404, 'DOCUMENT_NOT_FOUND');
    await documents.open({ userId: ANA, publicId: doc.id }, deps);
    await cases.act({ ...client(code), action: 'CLOSE' }, deps);
  });

  test('admins get counts only, and nothing of a case is even read for them', async () => {
    const { db, deps } = setup();
    await active(deps, { title: 'SECRET TITLE' });
    await propose(deps, { appointmentCode: DONE2 });
    db.selects.length = 0;
    const overview = await adminSide.overview(deps);
    assert.deepEqual(overview.cases, { PROPOSED: 1, ACTIVE: 1, ON_HOLD: 0, CLOSED: 0, DECLINED: 0, WITHDRAWN: 0 });
    assert.doesNotMatch(JSON.stringify(overview), /SECRET/);
    assert.ok(!db.selects.some((s) => /^legal(Case|Document)/.test(s)));
  });

  test('lists: filters, pages and the newest change first', async () => {
    const { deps, at } = setup();
    const first = await active(deps, { caseType: 'ADVICE' });
    const second = await active(at('2027-01-12T07:00:00Z'), { appointmentCode: DONE2 }, BIMAL);
    const list = async (who, over = {}) => (await cases.list({ ...who, view: 'ALL', page: 1, pageSize: 20, ...over }, deps)).items.map((c) => c.caseCode);
    assert.deepEqual(await list(advocate()), [second, first]);
    assert.deepEqual(await list(client(undefined, ANA)), [first]);
    assert.deepEqual(await list(advocate(), { caseType: 'ADVICE' }), [first]);
    await cases.act({ ...client(first), action: 'CLOSE' }, deps);
    assert.deepEqual([await list(advocate(), { view: 'OPEN' }), await list(advocate(), { view: 'ENDED' }), await list(advocate(), { view: 'OPEN', status: 'CLOSED' })], [[second], [first], []]);
    assert.deepEqual(await list(advocate(), { page: 2, pageSize: 1 }), [first]);
  });
});

describe('Details, court information and hearings', () => {
  test('only the fields sent are changed; an unchanged save leaves no trace', async () => {
    const { db, deps } = setup();
    const code = await active(deps, { court: { name: 'District Court' } });
    const length = told(db).length;
    const { case: c } = await cases.edit({ userId: ADV, code, data: { court: { caseNo: 'MS 12/2027' }, caseType: 'SETTLEMENT' } }, deps);
    assert.deepEqual([c.court, c.caseType, c.title], [{ name: 'District Court', caseNo: 'MS 12/2027', cnrNumber: null }, 'SETTLEMENT', 'Family matter']);
    await cases.edit({ userId: ADV, code, data: { court: { caseNo: 'MS 12/2027' }, practiceAreaId: 3 } }, deps);
    assert.deepEqual([eventsOf(db).filter((e) => e === 'DETAILS_UPDATED').length, told(db).length], [1, length + 1]);
    await refuses(cases.edit({ userId: ADV, code, data: { practiceAreaId: 5 } }, deps), 400, 'PRACTICE_AREA_UNAVAILABLE');
    assert.equal((await cases.edit({ userId: ADV, code, data: { court: { name: null } } }, deps)).case.court.name, null);
  });

  test('next hearing, adjourning with a new date, and results', async () => {
    const { db, deps, at } = setup();
    const code = await active(deps);
    const add = (hearingAt, over = {}) => hearings.add({ userId: ADV, code, data: { hearingAt: new Date(hearingAt), ...over } }, deps);
    await add('2027-02-15T05:00:00Z', { purpose: 'First hearing', courtRoom: '3' });
    await add('2026-12-01T05:00:00Z', { purpose: 'Earlier one' });
    await refuses(add('2027-02-15T05:00:00Z'), 409, 'HEARING_EXISTS');
    const next = async () => (await cases.get(client(code), deps)).case.nextHearing;
    assert.deepEqual([(await next()).hearingAt, (await next()).courtRoom], ['2027-02-15T05:00:00.000Z', '3'], 'not the past one');
    const [, { id }] = (await hearings.list(client(code), deps)).items;
    const update = (data, when = '2027-02-15T09:00:00Z') => hearings.update({ userId: ADV, code, id, data }, at(when));
    await refuses(update({ status: 'COMPLETED' }, '2027-02-14T09:00:00Z'), 409, 'HEARING_NOT_HELD');
    await refuses(update({ result: 'Too early' }), 409, 'INVALID_TRANSITION');
    const { items } = await update({ status: 'ADJOURNED', result: 'More time', nextHearing: { hearingAt: new Date('2027-03-10T05:00:00Z'), purpose: 'Evidence' } });
    assert.deepEqual(items.map((h) => [h.status, h.result]), [['SCHEDULED', null], ['ADJOURNED', 'More time'], ['SCHEDULED', null]]);
    assert.equal((await next()).purpose, 'Evidence');
    await refuses(update({ hearingAt: new Date('2027-04-01T05:00:00Z') }), 409, 'INVALID_TRANSITION');
    await refuses(update({ status: 'COMPLETED' }), 409, 'INVALID_TRANSITION');
    assert.equal((await update({ result: 'Corrected' })).items[1].result, 'Corrected');
    await refuses(hearings.update({ userId: ADV, code, id: 999999, data: { purpose: 'x' } }, deps), 404, 'HEARING_NOT_FOUND');
    const other = await active(deps, { appointmentCode: DONE2 }, BIMAL);
    await refuses(hearings.update({ userId: ADV, code: other, id, data: { result: 'x' } }, deps), 404, 'HEARING_NOT_FOUND');
    assert.equal(eventsOf(db).filter((e) => e === 'HEARING_ADDED').length, 3);
    const again = { hearingAt: new Date('2027-05-01T05:00:00Z') };
    const added = (await add(again.hearingAt)).items.at(-1);
    await hearings.update({ userId: ADV, code, id: added.id, data: { status: 'CANCELLED' } }, deps);
    assert.deepEqual((await add(again.hearingAt)).items.slice(-2).map((h) => h.status), ['CANCELLED', 'SCHEDULED'], 'a cancelled hearing does not block its time');
  });

  test('an invalid next date undoes the whole step', async () => {
    const { db, deps, at } = setup();
    const code = await active(deps);
    for (const day of ['02-15', '03-10']) await hearings.add({ userId: ADV, code, data: { hearingAt: new Date(`2027-${day}T05:00:00Z`) } }, deps);
    const [{ id }] = db.all('legalCaseHearing');
    await refuses(hearings.update({ userId: ADV, code, id: Number(id), data: { status: 'COMPLETED', nextHearing: { hearingAt: new Date('2027-03-10T05:00:00Z') } } }, at('2027-02-15T09:00:00Z')), 409, 'HEARING_EXISTS');
    assert.equal(db.data.legalCaseHearing.get(id).status, 'SCHEDULED');
  });

  test('one reminder to both sides on the day before, in the daytime; a moved hearing gets a new one', async () => {
    const { db, deps, at } = setup();
    const code = await active(deps);
    await hearings.add({ userId: ADV, code, data: { hearingAt: new Date('2027-02-15T05:00:00Z') } }, deps);
    const reminders = () => db.all('notification').filter((n) => n.notificationType === 'LEGAL_HEARING_REMINDER');
    for (const time of ['2027-02-13T17:00:00Z', '2027-02-13T19:00:00Z', '2027-02-14T03:29:00Z', '2027-02-14T15:30:00Z']) assert.equal(await jobs.remindHearings(at(time)), 0, time);
    const runs = await Promise.all([1, 2, 3].map(() => jobs.remindHearings(at('2027-02-14T03:30:00Z'))));
    assert.equal(runs.reduce((a, b) => a + b), 1, 'three servers at once');
    assert.deepEqual(reminders().map((n) => [Number(n.userId), n.body, JSON.parse(n.data)]), [
      [ANA, 'You have a reminder for tomorrow', { type: 'LEGAL_HEARING_REMINDER', caseCode: code, side: 'CLIENT' }],
      [ADV, 'You have a reminder for tomorrow', { type: 'LEGAL_HEARING_REMINDER', caseCode: code, side: 'ADVOCATE' }],
    ]);
    const [{ id }] = db.all('legalCaseHearing');
    await hearings.update({ userId: ADV, code, id: Number(id), data: { purpose: 'Evidence' } }, deps);
    assert.equal(await jobs.remindHearings(at('2027-02-14T05:00:00Z')), 0, 'another purpose is no new date');
    await hearings.update({ userId: ADV, code, id: Number(id), data: { hearingAt: new Date('2027-02-15T07:00:00Z') } }, deps);
    assert.equal(await jobs.remindHearings(at('2027-02-15T04:00:00Z')), 1);
    assert.equal(reminders().at(-1).body, 'You have a reminder for today');
    await hearings.add({ userId: ADV, code, data: { hearingAt: new Date('2027-02-20T05:00:00Z') } }, deps);
    await cases.act({ ...client(code), action: 'CLOSE' }, deps);
    assert.equal(await jobs.remindHearings(at('2027-02-19T05:00:00Z')), 0, 'not for a closed case');
  });
});

describe('Notes', () => {
  test('a private note is read only by its author and leaves no trace for the other side', async () => {
    const { db, deps, at } = setup();
    const code = await active(deps);
    const before = [JSON.stringify(await cases.get(client(code), deps)), JSON.stringify(await cases.events(client(code), deps)), told(db).length];
    const { note } = await notes.add({ ...advocate(code), visibility: 'PRIVATE', body: 'SECRET STRATEGY' }, at('2027-01-12T09:00:00Z'));
    await upload(at('2027-01-12T09:00:00Z'), advocate(code), { visibility: 'PRIVATE', title: 'SECRET FILE' });
    assert.deepEqual([JSON.stringify(await cases.get(client(code), deps)), JSON.stringify(await cases.events(client(code), deps)), told(db).length], before);
    const list = async (who, over) => (await notes.list({ ...who, page: 1, pageSize: 20, ...over }, deps));
    assert.deepEqual([(await list(client(code))).pagination.total, (await list(client(code), { visibility: 'PRIVATE' })).items], [0, []]);
    assert.deepEqual((await list(advocate(code))).items.map((n) => [n.body, n.mine, n.by]), [['SECRET STRATEGY', true, 'ADVOCATE']]);
    await refuses(notes.remove({ ...client(code), id: note.id }, deps), 404, 'NOTE_NOT_FOUND');
    await notes.add({ ...client(code), visibility: 'PRIVATE', body: 'My own list' }, deps);
    assert.equal((await list(advocate(code))).pagination.total, 1, 'works in both directions');
  });

  test('a shared note is an update for the other side; its author can delete it, and the text is erased', async () => {
    const { db, deps } = setup();
    const code = await active(deps);
    const { note } = await notes.add({ ...advocate(code), visibility: 'SHARED', body: 'Bring the original' }, deps);
    assert.deepEqual(told(db).at(-1), [ANA, 'LEGAL_CASE_UPDATED']);
    const read = async () => (await notes.list({ ...client(code), page: 1, pageSize: 20 }, deps)).items.map((n) => [n.body, n.mine, n.by]);
    assert.deepEqual(await read(), [['Bring the original', false, 'ADVOCATE']]);
    await refuses(notes.remove({ ...client(code), id: note.id }, deps), 404, 'NOTE_NOT_FOUND');
    await notes.remove({ ...advocate(code), id: note.id }, deps);
    assert.deepEqual([await read(), db.all('legalCaseNote')[0].body], [[], null]);
    await refuses(notes.remove({ ...advocate(code), id: note.id }, deps), 404, 'NOTE_NOT_FOUND');
  });
});

describe('Documents', () => {
  test('scanned, encrypted, stored privately, logged; opened unchanged by both sides', async () => {
    const { db, deps, storage } = setup();
    const code = await active(deps);
    const doc = await upload(deps, client(code));
    assert.deepEqual([doc.version, doc.mimeType, doc.sizeBytes, doc.uploadedByMe], [1, 'application/pdf', PDF.length, true]);
    const [saved] = db.all('legalDocument');
    assert.match(saved.storageKey, /^legal\/files\/[0-9a-f-]{36}$/);
    const stored = storage.files.get(saved.storageKey);
    assert.ok(stored && !Buffer.from(stored.body || stored).includes('CONFIDENTIAL'));
    assert.deepEqual([saved.scanEngine, saved.caseId, saved.appointmentId], ['ClamAV 1.4.1/27500', row(db, code).id, null]);
    for (const userId of [ANA, ADV]) assert.ok((await documents.open({ userId, publicId: doc.id }, deps)).body.equals(PDF));
    assert.deepEqual((await documents.accessLog({ userId: ANA, publicId: doc.id }, deps)).items.map((l) => [l.action, l.by, l.me]), [['VIEW', 'ADVOCATE', false], ['VIEW', 'CLIENT', true], ['UPLOAD', 'CLIENT', true]]);
    assert.deepEqual(told(db).at(-1), [ADV, 'LEGAL_DOCUMENT_ADDED']);
    assert.ok(eventsOf(db).includes('DOCUMENT_ADDED'));
    const answers = JSON.stringify([doc, await documents.list({ ...client(), caseCode: code }, deps), await documents.accessLog({ userId: ADV, publicId: doc.id }, deps)]);
    assert.doesNotMatch(answers, /legal\/files|storageKey|authTag|keyVersion|ipAddress/);
  });

  test('without its log entry a document is not sent; a file changed in storage is never sent', async (t) => {
    t.mock.method(console, 'error', () => {});
    const { db, deps, storage } = setup();
    const doc = await upload(deps, client(await active(deps)));
    db.failNext = { model: 'legalDocumentAccessLog', error: new Error('log down') };
    await assert.rejects(documents.open({ userId: ADV, publicId: doc.id }, deps), /log down/);
    db.all('legalDocument')[0].sha256 = '0'.repeat(64);
    await refuses(documents.open({ userId: ADV, publicId: doc.id }, deps), 502, 'DOCUMENT_UNREADABLE');
    db.failNext = { model: 'legalDocumentAccessLog', error: new Error('log down') };
    const { size } = storage.files;
    await assert.rejects(upload(deps, client(db.all('legalCase')[0].caseCode)), /log down/);
    assert.deepEqual([storage.files.size, db.all('legalDocument').length], [size, 1], 'no row and no file without the log entry');
  });

  test('deleted while it was being opened: not sent', async () => {
    const { deps, storage } = setup();
    const doc = await upload(deps, client(await active(deps)));
    const slow = { ...storage, open: async (key) => (await documents.remove({ userId: ANA, publicId: doc.id }, deps), storage.open(key)) };
    await refuses(documents.open({ userId: ADV, publicId: doc.id }, { ...deps, storage: slow }), 404, 'DOCUMENT_NOT_FOUND');
  });

  test('uploads stay closed until every condition is met, and nothing is stored before', async () => {
    const { db, deps, storage } = setup();
    const code = await active(deps);
    const appointment = { side: 'CLIENT', userId: ANA, appointmentCode: DONE, category: 'OTHER', title: 'Paper', visibility: 'SHARED', body: PDF };
    const doc = await upload(deps, client(code));
    const closed = async (d, reason = 'UPLOADS_DISABLED') => {
      for (const work of [() => upload(d, client(code)), () => documents.upload(appointment, d), () => documents.uploadVersion({ userId: ANA, publicId: doc.id, body: PDF2 }, d)]) await refuses(work(), 503, reason);
    };
    await closed({ ...deps, scanner: { ...cleanScanner(), configured: false } }, 'SCAN_UNAVAILABLE');
    await closed({ ...deps, documentKeys: '' }, 'UPLOADS_NOT_CONFIGURED');
    await closed({ ...deps, storage: offline() }, 'UPLOADS_NOT_CONFIGURED');
    for (const over of [{ uploadsEnabled: false }, { documentKeyFingerprints: [] }, ...['keyBackupsChecked', 'fileBackupWorking', 'retentionAndNoticeApproved'].map((k) => ({ uploadConfirmations: { ...OPEN_UPLOADS.uploadConfirmations, [k]: false } }))]) {
      seed(db, over);
      await closed(deps, over.documentKeyFingerprints ? 'UPLOADS_NOT_CONFIGURED' : 'UPLOADS_DISABLED');
    }
    assert.equal(storage.files.size, 1);
    assert.ok((await documents.open({ userId: ANA, publicId: doc.id }, deps)).body.equals(PDF), 'existing files stay readable');
  });

  test('a refused scan, a wrong type and a large file are not stored', async () => {
    const { db, deps, storage } = setup();
    const code = await active(deps);
    const infected = { ...cleanScanner(), scan: async () => { throw new ApiError(422, 'refused', undefined, 'FILE_REJECTED'); } };
    await refuses(upload({ ...deps, scanner: infected }, client(code)), 422, 'FILE_REJECTED');
    await refuses(upload(deps, client(code), { body: Buffer.from('<html>not a document</html>') }), 400, 'INVALID_FILE');
    await refuses(upload(deps, client(code), { body: undefined }), 400, 'INVALID_FILE');
    await refuses(upload(deps, client(code), { body: Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024, 32), PDF]) }), 413, 'PAYLOAD_TOO_LARGE');
    assert.deepEqual([storage.files.size, db.all('legalDocument').length], [0, 0]);
  });

  test('a case that is closed during the scan gets no document, and the file is removed', async () => {
    const { db, deps, storage } = setup();
    const code = await active(deps);
    const slow = { ...cleanScanner(), scan: async (...a) => (await cases.act({ ...client(code), action: 'CLOSE' }, deps), cleanScanner().scan(...a)) };
    await refuses(upload({ ...deps, scanner: slow }, client(code)), 409, 'CASE_CLOSED');
    assert.deepEqual([storage.files.size, db.all('legalDocument').length], [0, 0]);
  });

  test('a private document exists only for the advocate who uploaded it', async () => {
    const { db, deps } = setup();
    const code = await active(deps);
    const doc = await upload(deps, advocate(code), { visibility: 'PRIVATE' });
    assert.deepEqual((await documents.list({ ...client(), caseCode: code }, deps)).items, []);
    for (const call of [documents.open, documents.versions, documents.accessLog, documents.remove]) await refuses(call({ userId: ANA, publicId: doc.id }, deps), 404, 'DOCUMENT_NOT_FOUND');
    assert.equal((await documents.list({ ...advocate(), caseCode: code }, deps)).items.length, 1);
    await documents.open({ userId: ADV, publicId: doc.id }, deps);
    // The same for an appointment, and for a private row of the other side (the API never makes one).
    const { document: paper } = await documents.upload({ side: 'ADVOCATE', userId: ADV, appointmentCode: DONE, category: 'OTHER', title: 'Draft', visibility: 'PRIVATE', body: PDF }, deps);
    await refuses(documents.open({ userId: ANA, publicId: paper.id }, deps), 404, 'DOCUMENT_NOT_FOUND');
    for (const saved of db.all('legalDocument')) {
      const publicId = `other-${saved.id}`;
      db.add('legalDocument', { ...saved, id: saved.id + 5000n, publicId, storageKey: publicId, documentGroup: publicId, uploadedBy: 31n });
      await refuses(documents.open({ userId: ADV, publicId }, deps), 404, 'DOCUMENT_NOT_FOUND');
    }
  });

  test('versions: numbered, the old ones stay readable, only from the newest and by the uploader', async () => {
    const { db, deps, storage } = setup();
    const code = await active(deps);
    const one = await upload(deps, client(code), { title: 'Petition', category: 'PETITION' });
    const next = (publicId, userId = ANA) => documents.uploadVersion({ userId, publicId, body: PDF2 }, deps);
    await refuses(next(one.id, ADV), 403, 'NOT_DOCUMENT_OWNER');
    const { document: two } = await next(one.id);
    assert.deepEqual([two.version, two.title, two.category, two.visibility], [2, 'Petition', 'PETITION', 'SHARED']);
    await refuses(next(one.id), 409, 'NOT_LATEST_VERSION');
    assert.deepEqual(await together(next(two.id), next(two.id), next(two.id)), ['NOT_LATEST_VERSION', 'NOT_LATEST_VERSION', 'OK']);
    assert.equal(storage.files.size, db.all('legalDocument').length, 'refused versions leave no file');
    assert.deepEqual((await documents.versions({ userId: ADV, publicId: one.id }, deps)).items.map((d) => d.version), [3, 2, 1]);
    assert.ok((await documents.open({ userId: ADV, publicId: one.id }, deps)).body.equals(PDF));
    assert.ok((await documents.open({ userId: ADV, publicId: two.id }, deps)).body.equals(PDF2));
    const other = await upload(deps, client(code));
    const { items } = await documents.list({ ...advocate(), caseCode: code }, deps);
    assert.deepEqual(items.map((d) => [d.id === other.id, d.version, d.versionCount]), [[true, 1, 1], [false, 3, 3]]);
  });

  test('a version that another server saved first is refused by the unique key', async () => {
    const { db, deps, storage } = setup();
    const one = await upload(deps, client(await active(deps)));
    db.failNext = { model: 'legalDocument', error: Object.assign(new Error('unique'), { code: 'P2002' }) };
    await refuses(documents.uploadVersion({ userId: ANA, publicId: one.id, body: PDF2 }, deps), 409, 'NOT_LATEST_VERSION');
    assert.equal(storage.files.size, 1);
  });

  test('deleting hides all versions, is logged, and the job removes the files, again after a failure', async (t) => {
    t.mock.method(console, 'error', () => {});
    const { db, deps, storage } = setup();
    const code = await active(deps);
    const one = await upload(deps, client(code));
    const { document: two } = await documents.uploadVersion({ userId: ANA, publicId: one.id, body: PDF2 }, deps);
    const kept = await upload(deps, advocate(code));
    await refuses(documents.remove({ userId: ADV, publicId: one.id }, deps), 403, 'NOT_DOCUMENT_OWNER');
    await documents.remove({ userId: ANA, publicId: one.id }, deps);
    for (const { id } of [one, two]) await refuses(documents.open({ userId: ANA, publicId: id }, deps), 404, 'DOCUMENT_NOT_FOUND');
    assert.deepEqual((await documents.list({ ...client(), caseCode: code }, deps)).items.map((d) => d.id), [kept.id]);
    assert.equal(db.all('legalDocumentAccessLog').filter((l) => l.action === 'DELETE').length, 2);
    const [broken] = [...storage.files.keys()];
    const failing = { ...storage, remove: async (key) => (key === broken ? Promise.reject(new Error('down')) : storage.remove(key)) };
    assert.equal(await documents.removeDeletedFiles({ ...deps, storage: failing }), 1);
    assert.equal(await documents.removeDeletedFiles(deps), 1, 'tried again');
    assert.equal(await documents.removeDeletedFiles(deps), 0);
    assert.deepEqual([storage.files.size, db.all('legalDocument').filter((d) => d.fileRemovedAt).length], [1, 2]);
    assert.equal(await documents.removeDeletedFiles({ ...deps, storage: offline() }), 0);
  });

  test('documents of an appointment: while it is confirmed and for 7 days after it', async () => {
    const { db, deps, at } = setup();
    const add = (d, appointmentCode = DONE, over = {}) => documents.upload({ side: 'CLIENT', userId: ANA, appointmentCode, category: 'OTHER', title: 'Paper', visibility: 'SHARED', body: PDF, ...over }, d);
    const { document } = await add(deps);
    assert.equal(db.all('legalDocument')[0].caseId, null);
    await add(deps, DONE2, { userId: BIMAL });
    await refuses(add(deps, WAITING), 409, 'INVALID_TRANSITION');
    await refuses(add(at('2027-01-18T04:31:00Z')), 409, 'INVALID_TRANSITION');
    assert.ok((await documents.open({ userId: ADV, publicId: document.id }, deps)).body.equals(PDF));
    await refuses(documents.open({ userId: BIMAL, publicId: document.id }, deps), 404, 'DOCUMENT_NOT_FOUND');
    assert.deepEqual((await documents.list({ side: 'ADVOCATE', userId: ADV, appointmentCode: DONE }, deps)).items.map((d) => d.id), [document.id]);
    assert.deepEqual(JSON.parse(db.all('notification')[0].data), { type: 'LEGAL_DOCUMENT_ADDED', appointmentCode: DONE, side: 'ADVOCATE' });
    await documents.remove({ userId: ANA, publicId: document.id }, deps);
  });

  test('the limit counts private documents separately, so the client cannot notice them', async () => {
    const { db, deps } = setup();
    const code = await active(deps);
    await upload(deps, advocate(code), { visibility: 'PRIVATE' });
    const [first] = db.all('legalDocument');
    for (let i = 1; i < documents.MAX_DOCUMENTS; i += 1) db.add('legalDocument', { ...first, id: BigInt(5000 + i), publicId: `p${i}`, storageKey: `k${i}`, documentGroup: `g${i}` });
    await refuses(upload(deps, advocate(code), { visibility: 'PRIVATE' }), 409, 'DOCUMENT_LIMIT');
    await upload(deps, client(code));
    await upload(deps, advocate(code));
  });
});

describe('Notifications', () => {
  test('texts and data contain no name, title, note or court', async () => {
    const { db, deps } = setup();
    const code = await active(deps, { title: 'SECRET TITLE', court: { name: 'SECRET COURT' } });
    await notes.add({ ...client(code), visibility: 'SHARED', body: 'SECRET NOTE' }, deps);
    await upload(deps, client(code), { title: 'SECRET DOCUMENT' });
    await hearings.add({ userId: ADV, code, data: { hearingAt: new Date('2027-02-15T05:00:00Z'), purpose: 'SECRET PURPOSE' } }, deps);
    await cases.act({ ...advocate(code), action: 'CLOSE', note: 'SECRET END' }, deps);
    const sent = JSON.stringify(db.all('notification').map((n) => [n.title, n.body, n.data]));
    assert.doesNotMatch(sent, /SECRET|Ana|A\. Advocate|Family|court|hearing/);
    assert.deepEqual(JSON.parse(db.all('notification')[0].data), { type: 'LEGAL_CASE_PROPOSED', caseCode: code, side: 'CLIENT' });
  });
});

describe('Input', () => {
  const ok = (schema, value) => schema.safeParse(value).success;
  test('accepted and refused values', () => {
    const propose1 = { appointmentCode: DONE, title: 'Family matter', practiceAreaId: 3, caseType: 'ADVICE' };
    const at = '2027-02-15T05:00:00Z';
    for (const [name, good, bad] of [
      ['proposeBody', [propose1, { ...propose1, court: { cnrNumber: 'wbbk01-000123-2027' } }], [{ ...propose1, clientId: 1 }, { ...propose1, status: 'ACTIVE' }, { ...propose1, caseType: 'CRIME' }, { ...propose1, court: {} }, { ...propose1, court: { cnrNumber: 'WB12' } }, { ...propose1, title: 'x' }]],
      ['editBody', [{ description: null }, { court: { name: null } }], [{}, { court: {} }, { status: 'CLOSED' }, { title: null }]],
      ['decisionBody', [{ decision: 'ACCEPT', consentVersion: '1' }, { decision: 'DECLINE' }, { decision: 'DECLINE', reason: 'No' }], [{ decision: 'ACCEPT' }, { decision: 'ACCEPT', consentVersion: '1', reason: 'x' }, {}]],
      ['statusBody', [{ action: 'CLOSE', note: 'Order received.' }, { action: 'HOLD' }], [{ action: 'CLOSE' }, { action: 'CLOSE', note: '  x ' }, { action: 'ACCEPT' }, { action: 'HOLD', note: 'x'.repeat(501) }]],
      ['closeBody', [undefined, {}, { reason: 'Settled' }], [{ note: 'x' }, { reason: 'x'.repeat(501) }]],
      ['hearingBody', [{ hearingAt: at }], [{}, { hearingAt: '2027-02-15' }, { hearingAt: '0027-02-15T05:00:00Z' }, { hearingAt: at, status: 'COMPLETED' }]],
      ['hearingUpdateBody', [{ status: 'ADJOURNED', nextHearing: { hearingAt: at } }, { hearingAt: at }, { result: null }], [{}, { nextHearing: { hearingAt: at } }, { status: 'CANCELLED', nextHearing: { hearingAt: at } }, { status: 'SCHEDULED' }, { status: 'COMPLETED', hearingAt: at }]],
      ['noteBody', [{ visibility: 'PRIVATE', body: 'x' }], [{ body: 'x' }, { visibility: 'PRIVATE', body: ' ' }, { visibility: 'ADMIN', body: 'x' }]],
      ['clientUploadQuery', [{ category: 'EVIDENCE', title: 'Photo' }], [{ category: 'EVIDENCE', title: 'Photo', visibility: 'PRIVATE' }, { title: 'Photo' }]],
      ['advocateUploadQuery', [{ category: 'NOTICE', title: 'Draft', visibility: 'PRIVATE' }], [{ category: 'NOTICE', title: 'Draft' }, { category: 'VIDEO', title: 'Draft', visibility: 'SHARED' }]],
      ['codeParams', [{ code: 'LCAAAAAAA2' }, { code: 'lcaaaaaaa2' }], [{ code: DONE }, { code: '1' }]],
    ]) {
      for (const x of good) assert.equal(ok(v[name], x), true, `${name} ${JSON.stringify(x)}`);
      for (const x of bad) assert.equal(ok(v[name], x), false, `${name} ${JSON.stringify(x)}`);
    }
    assert.equal(v.proposeBody.parse({ ...propose1, court: { cnrNumber: 'wbbk01-000123-2027' } }).court.cnrNumber, 'WBBK010001232027');
  });
});

describe('Routes (the real app, stubbed logins, real role checks)', () => {
  let server;
  let base;
  const { documentKeys } = config.legal;
  before(async () => {
    server = require('../src/app').listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api`;
  });
  after(() => {
    config.legal.documentKeys = documentKeys;
    return new Promise((r) => server.close(r));
  });
  beforeEach(() => {
    current = makeDb(); // the switches are on in the "database": the server lock must still hold
    currentStorage = makeStorage();
    config.legal.documentKeys = KEY;
  });
  const call = async (method, url, headers = {}, body, raw) => {
    const res = await fetch(base + url, { method, headers: { connection: 'close', ...headers, ...(raw ? { 'content-type': 'application/pdf' } : body ? { 'content-type': 'application/json' } : {}) }, body: raw || (body && JSON.stringify(body)) });
    const bytes = Buffer.from(await res.arrayBuffer());
    const answer = /json/.test(res.headers.get('content-type')) ? JSON.parse(bytes) : {};
    return { status: res.status, code: answer.code, data: answer.data, bytes, headers: res.headers };
  };
  const C = 'LCAAAAAAA2';
  const CLIENT = { 'x-test-user': `${ANA}:CUSTOMER` };
  const ADVOCATE = { 'x-test-user': `${ADV}:ADVOCATE` };
  const ADMIN = { 'x-test-admin': 'yes' };
  const FILE = '?category=EVIDENCE&title=Paper';
  const shared = (b, v2) => [
    ['GET', b], ['GET', `${b}/${C}`], ['GET', `${b}/${C}/events`], ['GET', `${b}/${C}/hearings`], ['GET', `${b}/${C}/notes`], ['POST', `${b}/${C}/notes`, { visibility: 'SHARED', body: 'x' }],
    ['DELETE', `${b}/${C}/notes/1`], ['GET', `${b}/${C}/documents`], ['POST', `${b}/${C}/documents${FILE}${v2}`, null, PDF],
  ];
  const DOC = `/legal-documents/${pub(77)}`;
  const DOCUMENT_ROUTES = [['GET', `${DOC}/content`], ['GET', `${DOC}/versions`], ['POST', `${DOC}/versions`, null, PDF], ['GET', `${DOC}/access-log`], ['DELETE', DOC]];
  const CLIENT_ROUTES = [...shared('/legal-cases', ''), ['POST', `/legal-cases/${C}/decision`, { decision: 'DECLINE' }], ['POST', `/legal-cases/${C}/close`], ...DOCUMENT_ROUTES];
  const ADVOCATE_ROUTES = [
    ...shared('/advocate/cases', '&visibility=PRIVATE'), ['PATCH', `/advocate/cases/${C}`, { title: 'Other' }], ['POST', `/advocate/cases/${C}/status`, { action: 'HOLD' }],
    ['POST', `/advocate/cases/${C}/hearings`, { hearingAt: '2027-02-15T05:00:00Z' }], ['PATCH', `/advocate/cases/${C}/hearings/1`, { result: 'Done' }],
  ];

  test('every route needs a login, the advocate routes the role, and an admin login opens none of them', async () => {
    for (const [method, url, body, raw] of [...CLIENT_ROUTES, ...ADVOCATE_ROUTES]) {
      assert.equal((await call(method, url, {}, body, raw)).status, 401, url);
      assert.equal((await call(method, url, ADMIN, body, raw)).status, 401, `admin on ${url}`);
      if (url.startsWith('/advocate/')) assert.deepEqual(await call(method, url, CLIENT, body, raw).then((r) => [r.status, r.code]), [403, 'ROLE_REQUIRED'], url);
      const r = await call(method, url, url.startsWith('/advocate/') ? ADVOCATE : CLIENT, body, raw);
      const isList = url.endsWith('cases');
      assert.deepEqual([r.status, r.code], isList ? [200, undefined] : [404, url.startsWith(DOC) ? 'DOCUMENT_NOT_FOUND' : 'CASE_NOT_FOUND'], `${method} ${url}`);
    }
  });

  test('proposing and accepting are closed through the real server setting', async () => {
    const body = { appointmentCode: DONE, title: 'Family matter', practiceAreaId: 3, caseType: 'ADVICE' };
    assert.deepEqual(await call('POST', '/advocate/cases', ADVOCATE, body).then((r) => [r.status, r.code]), [404, 'LEGAL_SERVICES_DISABLED']);
    assert.deepEqual(await call('POST', `/legal-cases/${C}/decision`, CLIENT, { decision: 'ACCEPT', consentVersion: '2027-01' }).then((r) => [r.status, r.code]), [404, 'LEGAL_SERVICES_DISABLED']);
  });

  test('with the default settings every upload answers 503 before the file is read', async () => {
    current.data.platformSetting.clear();
    for (const [method, url, headers] of [
      ['POST', `/legal-cases/${C}/documents${FILE}`, CLIENT], ['POST', `/advocate/cases/${C}/documents${FILE}&visibility=SHARED`, ADVOCATE], ['POST', `/advocate-appointments/${DONE}/documents${FILE}`, CLIENT],
      ['POST', `/advocate/appointments/${DONE}/documents${FILE}&visibility=SHARED`, ADVOCATE], ['POST', `${DOC}/versions`, CLIENT],
    ]) assert.deepEqual(await call(method, url, headers, null, PDF).then((r) => [r.status, r.code]), [503, 'UPLOADS_DISABLED'], url);
    assert.equal(currentStorage.files.size, 0);
  });

  test('the whole way over HTTP: note, document, version, download, log', async () => {
    const caseId = current.add('legalCase', { caseCode: C, clientId: 31n, advocateId: 710n, sourceAppointmentId: current.all('advocateAppointment')[0].id, practiceAreaId: 3n, caseType: 'ADVICE', title: 'Family matter', status: 'ACTIVE', createdAt: NOW, updatedAt: NOW }).id;
    assert.equal((await call('GET', `/legal-cases/${C.toLowerCase()}`, CLIENT)).data.case.advocate.fullName, 'A. Advocate');
    assert.equal((await call('POST', `/advocate/cases/${C}/hearings`, ADVOCATE, { hearingAt: '2027-02-15T10:30:00+05:30', purpose: 'First' })).status, 201);
    assert.equal((await call('POST', `/advocate/cases/${C}/notes`, ADVOCATE, { visibility: 'PRIVATE', body: 'SECRET' })).status, 201);
    assert.deepEqual((await call('GET', `/legal-cases/${C}/notes`, CLIENT)).data.items, []);
    assert.equal((await call('POST', `/legal-cases/${C}/documents${FILE}&visibility=PRIVATE`, CLIENT, null, PDF)).status, 400);
    const added = await call('POST', `/legal-cases/${C}/documents${FILE}`, CLIENT, null, PDF);
    assert.equal(added.status, 201);
    const { id } = added.data.document;
    assert.equal((await call('POST', `/legal-documents/${id}/versions`, CLIENT, null, PDF2)).data.document.version, 2);
    const file = await call('GET', `/legal-documents/${id}/content`, ADVOCATE);
    assert.ok(file.bytes.equals(PDF));
    assert.deepEqual(
      ['content-type', 'content-disposition', 'cache-control', 'x-content-type-options'].map((h) => file.headers.get(h)),
      ['application/pdf', `attachment; filename="legal-document-${id.slice(0, 8)}-v1.pdf"`, 'private, no-store', 'nosniff']
    );
    assert.deepEqual((await call('GET', `/legal-documents/${id}/access-log`, CLIENT)).data.items.map((l) => [l.action, l.by]), [['VIEW', 'ADVOCATE'], ['UPLOAD', 'CLIENT']]);
    assert.ok(current.all('legalDocumentAccessLog').every((l) => l.ipAddress), 'the address is kept in the table');
    assert.equal(current.data.legalCase.get(caseId).status, 'ACTIVE');
  });
});
