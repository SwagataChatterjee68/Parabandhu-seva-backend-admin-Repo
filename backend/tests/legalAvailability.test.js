// Legal Services Phase 5: advocate search, public profile, workspace profile, weekly hours,
// leave and free slots.
// NO DATABASE: in-memory Prisma (helpers/legalDb.js) and header-driven login stubs. The open
// state is tested with stubbed settings; the real locks stay closed.
process.env.LEGAL_PUBLIC_ACCESS_ALLOWED = '';
require('./helpers/setup');
const { PUB, makeDb } = require('./helpers/legalDb');
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { test, describe, before, after, beforeEach } = require('node:test');

let current = makeDb();
require('../src/config/prisma').getPrisma = () => current.prisma;
const auth = require('../src/middleware/auth');
const realUser = auth.authenticateUser;
auth.authenticateUser = (req, res, next) => {
  if (!req.get('X-Test-User')) return realUser(req, res, next);
  req.auth = { userId: 1, userPublicId: PUB, sessionType: 'APP' };
  req.activeRoles = req.get('X-Test-User').split(','); // requireRole is the real one
  return next();
};

const config = require('../src/config/env');
const rules = require('../src/services/legal/appointment.rules');
const availability = require('../src/services/legal/advocateAvailability.service');
const directory = require('../src/services/legal/advocateDirectory.service');
const profiles = require('../src/services/legal/advocateProfile.service');
const settings = require('../src/services/legal/legalSettings.store');
const v = require('../src/validators/legal/legal.validators');

const NOW = new Date('2027-01-08T04:30:00.000Z'); // Friday 10:00 in India
const MONDAY = '2027-01-11';
const OPINION = {
  lawyerName: 'C. Example', lawyerEnrolmentNo: 'WB/9/2001', opinionDate: '2027-01-02', documentReference: 'OP-1', outcome: 'ALLOWED',
  features: ['DIRECTORY', 'BOOKING'], topics: ['C1', 'C2', 'C3', 'C5'], conditions: 'None', approvedBy: 'Owner',
};
const store = (db, over = {}) =>
  void (db.setting = {
    settingValue: JSON.stringify({ ...settings.DEFAULTS, directoryEnabled: true, bookingEnabled: true, legalOpinion: OPINION, consentVersion: '2027-01', ...over }),
    updatedAt: new Date(),
    updatedByAdminId: 3n,
  });
const approve = (db, i = 0) => {
  Object.assign(db.profiles[i], {
    verificationStatus: 'APPROVED', barRegistrationNo: 'WB/1234/2015', stateBarCouncil: 'Bar Council of West Bengal', enrolledOn: new Date('2015-08-20'), languages: '["bn","en"]',
    city: 'Bankura', district: 'Bankura', state: 'West Bengal', officeAddress: 'Secret Road 1', offersOnline: true, offersInPerson: true, verifiedAt: new Date('2027-01-05'),
  });
  db.users[i].userRoles = [{ role: { roleKey: 'ADVOCATE' } }];
  db.links.push({ advocateId: db.profiles[i].id, practiceAreaId: 3n });
  ['BAR_COUNCIL_ID', 'ID_PROOF'].forEach((documentType) => db.documents.push({ advocateId: db.profiles[i].id, documentType, status: 'APPROVED', createdAt: new Date() }));
};
const addAdvocate = (db, n, fullName, over = {}) => {
  const id = BigInt(n);
  db.users.push({ ...db.users[0], id, publicId: `00000000-0000-4000-8000-0000000000${n}`, fullName });
  db.profiles.push({ ...db.profiles[0], id: id + 1000n, userId: id });
  approve(db, db.profiles.length - 1);
  Object.assign(db.profiles.at(-1), over);
};
const setup = () => {
  const db = makeDb();
  approve(db);
  store(db);
  return { db, deps: { prisma: db.prisma, publicAccessAllowed: true, now: () => NOW } };
};
const refuses = (promise, statusCode, errorCode) => assert.rejects(promise, (e) => (assert.deepEqual([e.statusCode, e.errorCode], [statusCode, errorCode], e.stack), true));
const range = (weekday, start, end, slotMinutes = 30) => ({ weekday, startTime: start, endTime: end, slotMinutes });
const appointment = (from, to, status = 'CONFIRMED', over = {}) => ({ id: 1n, advocateId: 71n, appointmentCode: 'LA1', appointmentAt: new Date(from), endsAt: to && new Date(to), status, ...over });

describe('Slot rules', () => {
  const MON = { weekday: 1, start: 600, end: 720, slotMinutes: 30 }; // 10:00-12:00
  const free = (over) => rules.freeSlots({ date: MONDAY, ranges: [MON], now: NOW, minLeadMinutes: 120, maxAdvanceDays: 30, ...over }).map((s) => s.startsAt.slice(8, 16));
  const ALL = ['11T04:30', '11T05:00', '11T05:30', '11T06:00'];

  test('India time to UTC; only the right weekday; only full slots; no hours means no slots', () => {
    assert.deepEqual(free(), ALL);
    assert.deepEqual(rules.freeSlots({ date: MONDAY, ranges: [MON], now: NOW, minLeadMinutes: 0, maxAdvanceDays: 30 })[0], { startsAt: '2027-01-11T04:30:00.000Z', endsAt: '2027-01-11T05:00:00.000Z' });
    assert.deepEqual(free({ date: '2027-01-12' }), []);
    assert.deepEqual(free({ ranges: [] }), []);
    assert.deepEqual(free({ ranges: [{ ...MON, slotMinutes: 50 }] }), ['11T04:30', '11T05:20']);
    // 01:00 on Monday in India is still Sunday in UTC.
    assert.deepEqual(free({ ranges: [{ weekday: 1, start: 60, end: 90, slotMinutes: 30 }] }), ['10T19:30']);
    assert.deepEqual(free({ ranges: [{ ...MON, start: 1020, end: 1050 }, MON] }), [...ALL, '11T11:30'], 'in order');
  });

  test('lead time and the last bookable day', () => {
    assert.deepEqual(free({ now: new Date('2027-01-11T03:30:00Z') }), ALL.slice(2), '09:00 plus two hours');
    assert.deepEqual(free({ now: new Date('2027-01-11T08:00:00Z') }), []);
    assert.deepEqual(free({ maxAdvanceDays: 3 }), ALL, 'Friday plus 3 days is Monday');
    assert.deepEqual(free({ maxAdvanceDays: 2 }), []);
  });

  test('leave and active appointments block every slot they touch; exact neighbours stay free', () => {
    const off = (a, b) => [{ startsAt: new Date(`2027-01-11T${a}Z`), endsAt: new Date(`2027-01-11T${b}Z`) }];
    assert.deepEqual(free({ timeOff: off('05:00', '05:30') }), [ALL[0], ALL[2], ALL[3]]);
    assert.deepEqual(free({ timeOff: off('04:59', '05:01') }), ALL.slice(2));
    assert.deepEqual(free({ timeOff: [{ startsAt: new Date('2027-01-01'), endsAt: new Date('2027-02-01') }] }), []);
    for (const status of ['PENDING', 'CONFIRMED']) assert.deepEqual(free({ appointments: [appointment('2027-01-11T05:00Z', '2027-01-11T05:30Z', status)] }), [ALL[0], ALL[2], ALL[3]]);
    for (const status of ['CANCELLED', 'COMPLETED', 'NO_SHOW']) assert.deepEqual(free({ appointments: [appointment('2027-01-11T05:00Z', '2027-01-11T05:30Z', status)] }), ALL);
    // The slot length was changed after this 45-minute appointment was made.
    assert.deepEqual(free({ appointments: [appointment('2027-01-11T04:45Z', '2027-01-11T05:30Z')] }), ALL.slice(2));
    assert.deepEqual(free({ appointments: [appointment('2027-01-11T04:30Z', null)] }), [], 'no end: the longest slot is assumed');
  });
});

describe('Weekly hours', () => {
  test('saving replaces the week under the profile lock and returns it in order', async () => {
    const { db, deps } = setup();
    await availability.saveWeek({ userId: 1, slots: [range(5, '09:00', '10:00')] }, deps);
    const week = await availability.saveWeek({ userId: 1, slots: [range(1, '17:00', '19:00', 60), range(1, '10:00', '13:00'), range(0, '13:00', '14:00')] }, deps);
    assert.deepEqual(week.items, [range(0, '13:00', '14:00'), range(1, '10:00', '13:00'), range(1, '17:00', '19:00', 60)]);
    assert.deepEqual(await availability.getWeek({ userId: 1 }, deps), week);
    assert.equal(db.availability[0].startTime.toISOString(), '1970-01-01T17:00:00.000Z', 'a TIME value');
    assert.match(db.queries.at(-1), /advocate_profiles.*FOR UPDATE/);
    assert.deepEqual((await availability.saveWeek({ userId: 1, slots: [] }, deps)).items, []);
  });

  test('duplicate and overlapping periods are refused and the old week stays', async () => {
    const { deps } = setup();
    await availability.saveWeek({ userId: 1, slots: [range(1, '10:00', '13:00'), range(1, '13:00', '14:00'), range(2, '10:00', '13:00')] }, deps); // touching, other day: fine
    for (const second of [range(1, '10:00', '13:00'), range(1, '12:30', '15:00'), range(1, '11:00', '12:00'), range(1, '09:00', '18:00')]) {
      await refuses(availability.saveWeek({ userId: 1, slots: [range(1, '10:00', '13:00'), second] }, deps), 400, 'AVAILABILITY_OVERLAP');
    }
    assert.equal((await availability.getWeek({ userId: 1 }, deps)).items.length, 3);
  });

  test('a failure while saving keeps the old week; a suspended advocate cannot save', async () => {
    const { db, deps } = setup();
    await availability.saveWeek({ userId: 1, slots: [range(1, '10:00', '13:00')] }, deps);
    const { createMany } = db.prisma.advocateAvailability;
    db.prisma.advocateAvailability.createMany = async () => Promise.reject(new Error('db down'));
    await assert.rejects(availability.saveWeek({ userId: 1, slots: [range(2, '10:00', '13:00')] }, deps), /db down/);
    db.prisma.advocateAvailability.createMany = createMany;
    assert.deepEqual((await availability.getWeek({ userId: 1 }, deps)).items, [range(1, '10:00', '13:00')]);
    db.profiles[0].verificationStatus = 'SUSPENDED';
    await refuses(availability.saveWeek({ userId: 1, slots: [] }, deps), 403, 'ROLE_SUSPENDED');
    await refuses(availability.addTimeOff({ userId: 1, startsAt: new Date('2027-01-11'), endsAt: new Date('2027-01-12') }, deps), 403, 'ROLE_SUSPENDED');
  });

  test('input: the rules that the live database does not check itself', () => {
    const ok = (slot) => v.availabilityBody.safeParse({ slots: [slot] }).success;
    assert.equal(ok(range(0, '00:00', '23:59', 15)), true);
    assert.equal(v.availabilityBody.parse({ slots: [{ weekday: 1, startTime: '10:00', endTime: '11:00' }] }).slots[0].slotMinutes, 30);
    for (const bad of [range(7, '10:00', '11:00'), range(-1, '10:00', '11:00'), range(1, '11:00', '10:00'), range(1, '10:00', '10:00'), range(1, '10:00', '10:20'), range(1, '10:00', '24:00'), range(1, '9:00', '10:00'), range(1, '10:00', '13:00', 14), range(1, '10:00', '18:00', 121), { ...range(1, '10:00', '11:00'), advocateId: 5 }]) {
      assert.equal(ok(bad), false, JSON.stringify(bad));
    }
    for (const fee of ['-1', -1, '1.234', 'free', '12345678']) assert.equal(v.workspaceProfileBody.safeParse({ consultationFee: fee }).success, false, String(fee));
    assert.equal(v.workspaceProfileBody.parse({ consultationFee: 499.5 }).consultationFee, '499.50');
  });
});

describe('Leave', () => {
  const add = (deps, from, to) => availability.addTimeOff({ userId: 1, startsAt: new Date(from), endsAt: new Date(to) }, deps);

  test('names clashing appointments without changing them; refuses overlapping and past leave', async () => {
    const { db, deps } = setup();
    db.appointments.push(
      appointment('2027-01-11T05:00Z', '2027-01-11T05:30Z', 'CONFIRMED', { appointmentCode: 'IN' }),
      appointment('2027-01-11T04:00Z', '2027-01-11T05:00Z', 'PENDING', { id: 2n, appointmentCode: 'PARTLY' }),
      appointment('2027-01-11T06:00Z', '2027-01-11T06:30Z', 'CONFIRMED', { id: 3n, appointmentCode: 'AFTER' }),
      appointment('2027-01-11T05:00Z', '2027-01-11T05:30Z', 'CANCELLED', { id: 4n, appointmentCode: 'CANCELLED' }),
      appointment('2027-01-11T05:00Z', '2027-01-11T05:30Z', 'CONFIRMED', { id: 5n, advocateId: 99n, appointmentCode: 'OTHER' })
    );
    const before = JSON.stringify(db.appointments.map((a) => a.status));
    const added = await add(deps, '2027-01-11T04:30Z', '2027-01-11T06:00Z');
    assert.deepEqual(added.clashingAppointments, ['PARTLY', 'IN']);
    assert.equal(JSON.stringify(db.appointments.map((a) => a.status)), before);
    await refuses(add(deps, '2027-01-11T05:59Z', '2027-01-12T00:00Z'), 409, 'TIME_OFF_OVERLAP');
    await refuses(add(deps, '2027-01-11T04:30Z', '2027-01-11T06:00Z'), 409, 'TIME_OFF_OVERLAP');
    await add(deps, '2027-01-11T06:00Z', '2027-01-12T00:00Z');
    await refuses(add(deps, '2027-01-01T00:00Z', '2027-01-08T04:30Z'), 400, 'VALIDATION_ERROR');
    assert.equal((await availability.listTimeOff({ userId: 1 }, deps)).items.length, 2);
  });

  test("removes only the advocate's own leave", async () => {
    const { db, deps } = setup();
    const { timeOff } = await add(deps, '2027-01-20T00:00Z', '2027-01-21T00:00Z');
    db.timeOff.push({ id: 900n, advocateId: 99n, startsAt: new Date('2027-01-20'), endsAt: new Date('2027-01-21') });
    await refuses(availability.removeTimeOff({ userId: 1, id: 900 }, deps), 404, 'TIME_OFF_NOT_FOUND');
    await availability.removeTimeOff({ userId: 1, id: timeOff.id }, deps);
    assert.deepEqual(db.timeOff.map((t) => t.id), [900n]);
  });
});

describe('Own profile', () => {
  test('fee, areas and the on/off switch change at once; required details stay', async () => {
    const { db, deps } = setup();
    const view = await profiles.saveWorkspaceProfile({ userId: 1, data: { consultationFee: '600.00', practiceAreaIds: [5], acceptingAppointments: false } }, deps);
    assert.deepEqual([view.profile.consultationFee, view.practiceAreas.map((a) => a.id), view.acceptingAppointments], ['600.00', [5], false]);
    await refuses(profiles.saveWorkspaceProfile({ userId: 1, data: { city: null } }, deps), 409, 'PROFILE_INCOMPLETE');
    await refuses(profiles.saveWorkspaceProfile({ userId: 1, data: { offersOnline: false, offersInPerson: false } }, deps), 409, 'PROFILE_INCOMPLETE');
    await refuses(profiles.saveWorkspaceProfile({ userId: 1, data: { consultationFee: '1.00', practiceAreaIds: [9] } }, deps), 400, 'PRACTICE_AREA_UNAVAILABLE');
    assert.equal(db.profiles[0].consultationFee, '600.00', 'nothing is saved by halves');
    for (const key of ['stateBarCouncil', 'enrolledOn', 'barRegistrationNo', 'verificationStatus', 'verifiedAt', 'rating']) assert.equal(v.workspaceProfileBody.safeParse({ [key]: '2015-01-01' }).success, false, key);
  });
});

describe('Search and public profile', () => {
  const search = (deps, over = {}) => directory.search({ page: 1, pageSize: 20, ...over }, deps);
  const names = async (deps, over) => (await search(deps, over)).items.map((a) => a.fullName);

  test('only approved, active, accepting advocates, always in order of name', async () => {
    const { db, deps } = setup();
    addAdvocate(db, 12, 'Zed', { consultationFee: 1 });
    addAdvocate(db, 13, 'Bela', { consultationFee: 9999 });
    for (const [n, change] of [[14, { verificationStatus: 'PENDING' }], [15, { verificationStatus: 'REJECTED' }], [16, { verificationStatus: 'SUSPENDED' }], [17, { acceptingAppointments: false }]]) addAdvocate(db, n, `Hidden ${n}`, change);
    addAdvocate(db, 18, 'Hidden blocked account');
    db.users.at(-1).status = 'SUSPENDED';
    addAdvocate(db, 19, 'Hidden without role');
    db.users.at(-1).userRoles = [];
    addAdvocate(db, 20, 'Hidden deleted');
    db.users.at(-1).deletedAt = new Date();
    assert.deepEqual(await names(deps), ['A. Example', 'Bela', 'Zed']);
    assert.deepEqual(db.lastOrder, [{ user: { fullName: 'asc' } }, { id: 'asc' }]);
    const page = await search(deps, { page: 2, pageSize: 2 });
    assert.deepEqual([page.items.map((a) => a.fullName), page.pagination], [['Zed'], { page: 2, pageSize: 2, total: 3 }]);
    for (const n of [14, 16, 18, 19, 20]) await refuses(directory.getPublicProfile({ publicId: `00000000-0000-4000-8000-0000000000${n}` }, deps), 404, 'ADVOCATE_NOT_FOUND');
  });

  test('filters', async () => {
    const { db, deps } = setup();
    addAdvocate(db, 12, 'Bela_50%', { city: 'Kolkata', district: 'Kolkata', languages: '["hi"]', offersPhone: true, offersOnline: false });
    db.links.push({ advocateId: 1012n, practiceAreaId: 5n }, { advocateId: 71n, practiceAreaId: 9n });
    const cases = [
      [{ q: 'bela' }, ['Bela_50%']], [{ q: '_50%' }, ['Bela_50%']], [{ q: 'zz' }, []], [{ city: 'kolkata' }, ['Bela_50%']], [{ district: 'Bankura' }, ['A. Example']],
      [{ practiceAreaId: 5 }, ['Bela_50%']], [{ practiceAreaId: 3 }, ['A. Example', 'Bela_50%']], [{ practiceAreaId: 9 }, []], [{ mode: 'PHONE' }, ['Bela_50%']], [{ mode: 'ONLINE' }, ['A. Example']],
      [{ language: 'bn' }, ['A. Example']], [{ language: 'hi', city: 'Bankura' }, []],
    ];
    for (const [filter, expected] of cases) assert.deepEqual(await names(deps, filter), expected, JSON.stringify(filter));
  });

  test('facts only: no contact details, full number, ratings or promotion; the fee only when allowed', async () => {
    const { db, deps } = setup();
    db.links.push({ advocateId: 71n, practiceAreaId: 9n }); // switched-off area
    const card = (await search(deps)).items[0];
    assert.deepEqual(Object.keys(card), ['publicId', 'fullName', 'avatarUrl', 'practiceAreas', 'languages', 'city', 'district', 'courtName', 'consultationTypes', 'consultationFee']);
    const profile = await directory.getPublicProfile({ publicId: PUB }, deps);
    assert.deepEqual([profile.consultationFee, profile.enrolledYear, profile.registrationNoMasked, profile.practiceAreas], [null, 2015, 'WB/****/2015', [{ id: 3, name: 'Family' }]]);
    assert.doesNotMatch(JSON.stringify([card, profile]), /Secret Road|a@example|98765|1234|rating|rank|sponsor|promot|document/i);
    store(db, { showConsultationFee: true });
    assert.equal((await search(deps)).items[0].consultationFee, '500.00');
    assert.deepEqual(['WB/1234/2015', 'F-123456', 'AB', 'WB//2015'].map(directory.maskRegistration), ['WB/****/2015', '****56', '****', '****15']);
  });
});

describe('Free slots', () => {
  const slots = (deps, over = {}) => availability.getSlots({ publicId: PUB, date: MONDAY, mode: 'ONLINE', ...over }, deps);

  test('combines weekly hours, leave and appointments of this advocate; the fee is shown', async () => {
    const { db, deps } = setup();
    await availability.saveWeek({ userId: 1, slots: [range(1, '10:00', '12:00')] }, deps);
    db.appointments.push(appointment('2027-01-11T05:00Z', '2027-01-11T05:30Z'), appointment('2027-01-11T06:00Z', '2027-01-11T06:30Z', 'PENDING', { id: 2n, advocateId: 99n }));
    await availability.addTimeOff({ userId: 1, startsAt: new Date('2027-01-11T05:30Z'), endsAt: new Date('2027-01-11T06:00Z') }, deps);
    db.timeOff.push({ id: 901n, advocateId: 99n, startsAt: new Date('2027-01-11T00:00Z'), endsAt: new Date('2027-01-12T00:00Z') }); // another advocate's leave
    const result = await slots(deps);
    assert.deepEqual(result.slots.map((s) => s.startsAt), ['2027-01-11T04:30:00.000Z', '2027-01-11T06:00:00.000Z']);
    assert.deepEqual([result.consultationFee, result.currency, result.timeZone], ['500.00', 'INR', 'Asia/Kolkata']);
    assert.doesNotMatch(JSON.stringify(result), /LA1|CONFIRMED/, 'nothing about the appointments');
  });

  test('switched off by the advocate: none. Type not offered, or not listed: refused', async () => {
    const { db, deps } = setup();
    await availability.saveWeek({ userId: 1, slots: [range(1, '10:00', '12:00')] }, deps);
    await refuses(slots(deps, { mode: 'PHONE' }), 409, 'CONSULTATION_TYPE_UNAVAILABLE');
    db.profiles[0].acceptingAppointments = false;
    assert.deepEqual((await slots(deps)).slots, []);
    db.profiles[0].verificationStatus = 'SUSPENDED';
    await refuses(slots(deps), 404, 'ADVOCATE_NOT_FOUND');
  });
});

describe('The locks stay closed', () => {
  const calls = (deps) => ({
    search: () => directory.search({ page: 1, pageSize: 20 }, deps),
    profile: () => directory.getPublicProfile({ publicId: PUB }, deps),
    slots: () => availability.getSlots({ publicId: PUB, date: MONDAY, mode: 'ONLINE' }, deps),
  });
  const allClosed = async (deps) => {
    for (const call of Object.values(calls(deps))) await refuses(call(), 404, 'LEGAL_SERVICES_DISABLED');
  };

  test('defaults, one lock only, or no opinion: search, profile and slots answer 404', async () => {
    assert.equal(config.legal.publicAccessAllowed, false);
    assert.deepEqual([settings.DEFAULTS.directoryEnabled, settings.DEFAULTS.bookingEnabled, settings.DEFAULTS.uploadsEnabled], [false, false, false]);
    const { db, deps } = setup();
    await allClosed({ ...deps, publicAccessAllowed: undefined }); // switches on, server lock closed
    for (const over of [{ legalOpinion: null }, { directoryEnabled: false, bookingEnabled: false }, { consentVersion: 'draft' }, { legalOpinion: { ...OPINION, outcome: 'UNCLEAR' } }]) {
      store(db, over);
      await allClosed(deps);
    }
    db.setting = null;
    await allClosed(deps);
  });

  test('each feature has its own switch', async () => {
    const { db, deps } = setup();
    store(db, { bookingEnabled: false });
    await calls(deps).search();
    await refuses(calls(deps).slots(), 404, 'LEGAL_SERVICES_DISABLED');
    store(db, { directoryEnabled: false });
    await refuses(calls(deps).search(), 404, 'LEGAL_SERVICES_DISABLED');
    await calls(deps).slots();
  });

  test('.env.example keeps the server lock closed', () => {
    const example = fs.readFileSync(path.join(__dirname, '../.env.example'), 'utf8');
    assert.match(example, /^LEGAL_PUBLIC_ACCESS_ALLOWED=false\r?$/m);
  });
});

describe('Routes (the real app, stubbed login, real role check)', () => {
  let server;
  let base;
  before(async () => {
    server = require('../src/app').listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api`;
  });
  after(() => new Promise((r) => server.close(r)));
  beforeEach(() => {
    current = makeDb();
    approve(current);
    store(current); // switches on in the "database": the server lock must still hold
  });
  const call = async (method, url, roles, body) => {
    const res = await fetch(base + url, { method, headers: { connection: 'close', ...(roles ? { 'x-test-user': roles } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    const json = await res.json();
    return { status: res.status, code: json.code, data: json.data };
  };
  const WORKSPACE = [['GET', '/advocate/profile'], ['PATCH', '/advocate/profile'], ['GET', '/advocate/availability'], ['PUT', '/advocate/availability'], ['GET', '/advocate/time-off'], ['POST', '/advocate/time-off'], ['DELETE', '/advocate/time-off/1']];

  test('public routes need a login and stay closed through the real server setting', async () => {
    for (const url of ['/advocates', `/advocates/${PUB}`, `/advocates/${PUB}/slots?date=${MONDAY}&mode=ONLINE`]) {
      assert.equal((await call('GET', url)).status, 401, url);
      const r = await call('GET', url, 'CUSTOMER');
      assert.deepEqual([r.status, r.code, r.data], [404, 'LEGAL_SERVICES_DISABLED', undefined], url);
    }
    for (const url of ['/advocates?sort=rating', '/advocates?pageSize=101', '/advocates?mode=CHAT', `/advocates/${PUB}/slots?date=2027-02-30&mode=ONLINE`, `/advocates/${PUB}/slots?date=${MONDAY}`]) {
      assert.deepEqual(await call('GET', url, 'CUSTOMER').then((r) => [r.status, r.code]), [400, 'VALIDATION_ERROR'], url);
    }
  });

  test('the workspace needs the approved ADVOCATE role; onboarding does not', async () => {
    for (const [method, url] of WORKSPACE) {
      assert.equal((await call(method, url)).status, 401, url);
      assert.deepEqual(await call(method, url, 'CUSTOMER,SERVICE_PROVIDER').then((r) => [r.status, r.code]), [403, 'ROLE_REQUIRED'], url);
      assert.notEqual((await call(method, url, 'ADVOCATE')).status, 403, url);
    }
    assert.equal((await call('GET', '/advocate/onboarding', 'CUSTOMER')).status, 200);
  });

  test('an advocate sets hours and leave while the directory is closed', async () => {
    const saved = await call('PUT', '/advocate/availability', 'ADVOCATE', { slots: [range(1, '10:00', '13:00')] });
    assert.deepEqual([saved.status, saved.data.items.length], [200, 1]);
    const overlap = await call('PUT', '/advocate/availability', 'ADVOCATE', { slots: [range(1, '10:00', '13:00'), range(1, '12:00', '14:00')] });
    assert.deepEqual([overlap.status, overlap.code], [400, 'AVAILABILITY_OVERLAP']);
    const from = new Date(Date.now() + 86400000).toISOString();
    const to = new Date(Date.now() + 2 * 86400000).toISOString();
    const leave = await call('POST', '/advocate/time-off', 'ADVOCATE', { startsAt: from, endsAt: to });
    assert.deepEqual([leave.status, leave.data.timeOff.startsAt], [201, from]);
    assert.equal((await call('DELETE', `/advocate/time-off/${leave.data.timeOff.id}`, 'ADVOCATE')).status, 200);
    for (const body of [{ startsAt: to, endsAt: from }, { startsAt: '2027-01-20', endsAt: '2027-01-21' }, { startsAt: from, endsAt: '2099-01-01T00:00:00Z' }]) assert.equal((await call('POST', '/advocate/time-off', 'ADVOCATE', body)).status, 400);
    assert.equal((await call('PATCH', '/advocate/profile', 'ADVOCATE', { consultationFee: 750 })).data.profile.consultationFee, '750.00');
  });
});
