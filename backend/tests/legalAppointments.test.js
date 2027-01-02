// Legal Services Phase 6: booking, answers, cancelling, other times, consultation details,
// notifications, jobs, suspension, admin monitoring, permissions.
// NO DATABASE: an in-memory model of rows, locks and transactions (helpers/lockingDb.js),
// recorded mysql2 statements and header-driven login stubs. Real MySQL locking is NOT tested.
process.env.LEGAL_PUBLIC_ACCESS_ALLOWED = '';
require('./helpers/setup');
const { makeLockingDb } = require('./helpers/lockingDb');
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { test, describe, before, after, beforeEach } = require('node:test');

let current;
require('../src/config/prisma').getPrisma = () => current.prisma;
require('../src/services/push.service').sendToUser = async () => {};
const auth = require('../src/middleware/auth');
const realUser = auth.authenticateUser;
const realAdmin = auth.authenticateAdmin;
auth.authenticateUser = (req, res, next) => {
  const who = req.get('X-Test-User'); // "<id>:<ROLE>,<ROLE>"
  if (!who) return realUser(req, res, next);
  const [id, roles] = who.split(':');
  req.auth = { userId: Number(id), userPublicId: `u-${id}`, sessionType: 'APP' };
  req.activeRoles = roles.split(','); // requireRole is the real one
  return next();
};
auth.authenticateAdmin = (req, res, next) => {
  const who = req.get('X-Test-Admin');
  if (!who) return realAdmin(req, res, next);
  req.auth = { userId: 9 };
  req.admin = { adminUserId: 3, isSuperAdmin: false, permissions: who.split(',') };
  return next();
};

const ApiError = require('../src/utils/ApiError');
const settings = require('../src/services/legal/legalSettings.store');
const client = require('../src/services/legal/clientAppointment.service');
const advocate = require('../src/services/legal/advocateAppointment.service');
const adminSide = require('../src/services/legal/adminAppointment.service');
const availability = require('../src/services/legal/advocateAvailability.service');
const jobs = require('../src/services/legal/legalJobs.service');
const rules = require('../src/services/legal/appointmentStatus.rules');
const roleRequests = require('../src/services/admin/roleRequests.service');
const v = require('../src/validators/legal/appointment.validators');

const NOW = new Date('2027-01-08T04:30:00.000Z'); // Friday 10:00 in India
const AT = (time, day = 11) => new Date(`2027-01-${String(day).padStart(2, '0')}T${time}:00.000Z`); // the 11th is a Monday
const [T1, T2, T3, T4] = ['04:30', '05:00', '05:30', '06:00'].map((t) => AT(t)); // 10:00 to 11:30 in India
const pub = (n) => `00000000-0000-4000-8000-0000000000${n}`;
const ADV = 10; // user ids
const ADV2 = 20;
const [ANA, BIMAL] = [31, 32];
const OPINION = {
  lawyerName: 'C. Example', lawyerEnrolmentNo: 'WB/9/2001', opinionDate: '2027-01-02', documentReference: 'OP-1', outcome: 'ALLOWED',
  features: ['DIRECTORY', 'BOOKING'], topics: ['C1', 'C2', 'C3', 'C5'], conditions: 'None', approvedBy: 'Owner',
};
const minute = (m) => new Date(m * 60000);

const seed = (db, over = {}) => {
  db.data.platformSetting.clear();
  db.add('platformSetting', {
    settingKey: 'legal_services', updatedAt: NOW, updatedByAdminId: 3n, updatedByAdmin: null,
    settingValue: JSON.stringify({ ...settings.DEFAULTS, directoryEnabled: true, bookingEnabled: true, legalOpinion: OPINION, consentVersion: '2027-01', ...over }),
  });
};
const makeDb = (options) => {
  const db = makeLockingDb(options);
  seed(db);
  db.add('role', { id: 1n, roleKey: 'ADVOCATE' });
  db.add('legalPracticeArea', { id: 3n, areaKey: 'FAMILY', name: 'Family', isActive: true });
  db.add('legalPracticeArea', { id: 5n, areaKey: 'CIVIL', name: 'Civil', isActive: true });
  for (const [id, fullName] of [[ADV, 'A. Advocate'], [ADV2, 'B. Advocate'], [ANA, 'Ana Client'], [BIMAL, 'Bimal Client']]) {
    db.add('user', { id: BigInt(id), publicId: pub(id), fullName, phone: `+9190000000${id}`, email: null, avatarUrl: null, status: 'ACTIVE', deletedAt: null });
  }
  for (const userId of [ADV, ADV2]) {
    const id = BigInt(userId + 700);
    db.add('userRole', { userId: BigInt(userId), roleId: 1n });
    db.add('advocateProfile', { id, userId: BigInt(userId), verificationStatus: 'APPROVED', acceptingAppointments: true, consultationFee: 500, offersInPerson: true, offersOnline: true, offersPhone: true, officeAddress: 'Court Road 1' });
    db.add('advocatePracticeArea', { advocateId: id, practiceAreaId: 3n });
    db.add('advocateAvailability', { advocateId: id, weekday: 1, startTime: minute(600), endTime: minute(720), slotMinutes: 30 });
  }
  return db;
};
const setup = (options) => {
  const db = makeDb(options);
  const deps = { prisma: db.prisma, publicAccessAllowed: true, now: () => NOW, pushToUser: () => {} };
  return { db, deps, at: (time) => ({ ...deps, now: () => new Date(time) }) };
};
let keys = 0;
const request = (over = {}) => ({
  advocatePublicId: pub(ADV), appointmentAt: T1, consultationType: 'ONLINE', practiceAreaId: 3, clientNote: 'A family matter', isAdult: true, consentVersion: '2027-01',
  idempotencyKey: `key-${String((keys += 1)).padStart(6, '0')}`, ...over,
});
const book = async (deps, over, userId = ANA) => (await client.book({ userId, data: request(over) }, deps)).appointment;
const LINK = { meetingUrl: 'https://meet.example.com/abc' };
const confirmed = async (deps, over, userId) => {
  const { appointmentCode: code } = await book(deps, over, userId);
  await advocate.confirm({ userId: ADV, code, ...LINK }, deps);
  return code;
};
const refuses = (promise, statusCode, errorCode) =>
  assert.rejects(promise, (e) => (assert.ok(e instanceof ApiError, e.stack), assert.deepEqual([e.statusCode, e.errorCode], [statusCode, errorCode], e.stack), true));
const codeOf = (r) => (r.status === 'fulfilled' ? 'OK' : r.reason.errorCode || r.reason.stack);
const together = async (...work) => (await Promise.allSettled(work)).map(codeOf).sort();
const row = (db, code) => db.all('advocateAppointment').find((a) => a.appointmentCode === code);
const eventsOf = (db, code) => db.all('advocateAppointmentEvent').filter((e) => e.appointmentId === row(db, code).id).map((e) => e.eventType);
const told = (db) => db.all('notification').map((n) => [Number(n.userId), n.notificationType]);

describe('Booking', () => {
  test('saves a request with the server-side fee, the real end time and the consent', async () => {
    const { db, deps } = setup();
    const a = await book(deps);
    assert.match(a.appointmentCode, /^LA[A-Z2-9]{8}$/);
    assert.deepEqual([a.status, a.startsAt, a.endsAt, a.timeZone, a.fee, a.consultationType], ['PENDING', T1.toISOString(), T2.toISOString(), 'Asia/Kolkata', '500.00', 'ONLINE']);
    assert.deepEqual([a.canCancel, a.canRequestReschedule, a.consultation, a.advocate.fullName], [true, false, null, 'A. Advocate']);
    const saved = row(db, a.appointmentCode);
    assert.deepEqual([saved.activeSlotAt, saved.clientId, saved.advocateId, saved.consentVersion, saved.consentedAt], [T1, 31n, 710n, '2027-01', NOW]);
    assert.deepEqual(a.history, [{ event: 'CREATED', status: 'PENDING', by: 'CLIENT', at: NOW.toISOString(), reason: null }]);
    assert.deepEqual(told(db), [[ADV, 'LEGAL_APPOINTMENT_REQUESTED']]);
  });

  test('the three consultation types and how they are stored', async () => {
    const { db, deps } = setup();
    for (const [type, at, stored] of [['IN_PERSON', T1, ['IN_PERSON', 'OFFICE']], ['ONLINE', T2, ['ONLINE', 'EXTERNAL_LINK']], ['PHONE', T3, ['ONLINE', 'PHONE']]]) {
      const a = await book(deps, { consultationType: type, appointmentAt: at });
      const saved = row(db, a.appointmentCode);
      assert.deepEqual([a.consultationType, saved.consultationType, saved.consultationChannel], [type, ...stored]);
    }
  });

  test('only real, free slots inside the limits', async () => {
    const { db, deps, at } = setup();
    for (const time of [AT('04:45'), AT('04:29'), AT('06:30'), AT('04:30', 12), AT('04:30', 4), new Date('2027-03-01T04:30:00Z')]) {
      await refuses(book(deps, { appointmentAt: time }), 409, 'SLOT_UNAVAILABLE');
    }
    await refuses(book(at('2027-01-11T02:31:00Z')), 409, 'SLOT_UNAVAILABLE'); // less than two hours before
    await book(at('2027-01-11T02:30:00Z'));
    db.add('advocateTimeOff', { advocateId: 710n, startsAt: AT('05:10'), endsAt: AT('05:20') });
    await refuses(book(deps, { appointmentAt: T2 }), 409, 'SLOT_UNAVAILABLE');
    await refuses(book(deps, { appointmentAt: T1 }, BIMAL), 409, 'SLOT_UNAVAILABLE');
    await book(deps, { appointmentAt: T3 });
  });

  test('a changed slot length cannot create an overlap', async () => {
    const { db, deps } = setup();
    await book(deps, { appointmentAt: T2 }); // 10:30 to 11:00
    await availability.saveWeek({ userId: ADV, slots: [{ weekday: 1, startTime: '10:15', endTime: '12:15', slotMinutes: 60 }] }, deps);
    await refuses(book(deps, { appointmentAt: AT('04:45') }, BIMAL), 409, 'SLOT_UNAVAILABLE'); // 10:15 to 11:15
    assert.deepEqual(db.overlapping(), []);
  });

  test('who and what is refused', async () => {
    const { db, deps } = setup();
    const profile = db.data.advocateProfile.get(710n);
    const cases = [
      [{ isAdult: false }, 403, 'ADULT_REQUIRED'], [{ consentVersion: 'old' }, 409, 'CONSENT_OUTDATED'], [{ practiceAreaId: 5 }, 400, 'PRACTICE_AREA_UNAVAILABLE'], [{ advocatePublicId: pub(99) }, 404, 'ADVOCATE_NOT_FOUND'],
    ];
    for (const [over, status, code] of cases) await refuses(book(deps, over), status, code);
    await refuses(book(deps, {}, ADV), 403, 'SELF_BOOKING');
    profile.offersPhone = false;
    await refuses(book(deps, { consultationType: 'PHONE' }), 409, 'CONSULTATION_TYPE_UNAVAILABLE');
    profile.acceptingAppointments = false;
    await refuses(book(deps), 409, 'ADVOCATE_NOT_ACCEPTING');
    profile.verificationStatus = 'SUSPENDED';
    await refuses(book(deps), 404, 'ADVOCATE_NOT_FOUND');
    assert.equal(db.all('advocateAppointment').length + db.all('advocateAppointmentEvent').length + db.all('notification').length, 0);
  });

  test('limits: waiting requests, requests per day, and two places at once', async () => {
    const { db, deps } = setup();
    await book(deps);
    await refuses(book(deps, { advocatePublicId: pub(ADV2) }), 409, 'CLIENT_TIME_CONFLICT');
    await book(deps, { appointmentAt: T2 });
    await book(deps, { appointmentAt: T3 });
    await refuses(book(deps, { appointmentAt: T4 }), 409, 'APPOINTMENT_LIMIT');
    const other = setup();
    for (let i = 0; i < 10; i += 1) {
      const { appointmentCode: code } = await book(other.deps);
      await client.cancel({ userId: ANA, code }, other.deps);
    }
    await refuses(book(other.deps), 409, 'APPOINTMENT_LIMIT');
    assert.equal(db.all('advocateAppointment').length, 3);
  });

  test('the same request twice gives the same appointment; the key cannot be used for another', async () => {
    const { db, deps } = setup();
    const data = request();
    const first = await client.book({ userId: ANA, data }, deps);
    const again = await client.book({ userId: ANA, data }, deps);
    assert.deepEqual([first.repeated, again.repeated, again.appointment.appointmentCode], [false, true, first.appointment.appointmentCode]);
    await refuses(client.book({ userId: ANA, data: { ...data, appointmentAt: T2 } }, deps), 409, 'IDEMPOTENCY_KEY_REUSED');
    await client.book({ userId: BIMAL, data: { ...data, appointmentAt: T2 } }, deps); // the key belongs to one client
    assert.equal(db.all('advocateAppointment').length, 2);
    assert.equal(told(db).length, 2, 'the repeated request notified nobody');
  });
});

describe('Simultaneous requests (model of the locks, not real MySQL)', () => {
  const ORDERS = Array.from({ length: 25 }, (_, i) => i + 1);

  test('two clients, one slot: exactly one succeeds, in every order', async () => {
    let waits = 0;
    for (const n of ORDERS) {
      const { db, deps } = setup({ seed: n });
      assert.deepEqual(await together(book(deps), book(deps, {}, BIMAL)), ['OK', 'SLOT_UNAVAILABLE'], `order ${n}`);
      assert.equal(db.all('advocateAppointment').length, 1);
      assert.equal(told(db).length, 1);
      waits += db.waits;
    }
    assert.ok(waits > 0, 'the requests really did wait for each other');
  });

  test('without the locks the unique key still stops the second booking', async () => {
    for (const n of ORDERS) {
      const { db, deps } = setup({ seed: n, locks: false });
      assert.deepEqual(await together(book(deps), book(deps, {}, BIMAL)), ['OK', 'SLOT_UNAVAILABLE'], `order ${n}`);
      assert.deepEqual([db.all('advocateAppointment').length, db.all('advocateAppointmentEvent').length], [1, 1], 'nothing is left of the refused booking');
    }
  });

  test('the same request sent twice at once: one appointment, two equal answers', async () => {
    for (const locks of [true, false]) {
      for (const n of ORDERS) {
        const { db, deps } = setup({ seed: n, locks });
        const data = request();
        const answers = await Promise.all([1, 2].map(() => client.book({ userId: ANA, data }, deps)));
        assert.equal(answers[0].appointment.appointmentCode, answers[1].appointment.appointmentCode);
        assert.deepEqual([db.all('advocateAppointment').length, told(db).length], [1, 1]);
      }
    }
  });

  test('one client, two advocates, same time: only one', async () => {
    for (const n of ORDERS) {
      const { db, deps } = setup({ seed: n });
      assert.deepEqual(await together(book(deps), book(deps, { advocatePublicId: pub(ADV2) })), ['CLIENT_TIME_CONFLICT', 'OK']);
      assert.deepEqual(db.overlapping(), []);
    }
  });

  test('booking while the hours change, leave is added, or a slot is cancelled and booked again', async () => {
    const seen = new Set();
    for (const n of ORDERS) {
      const { db, deps } = setup({ seed: n });
      const code = (await book(deps, { appointmentAt: T2 })).appointmentCode;
      const results = await together(
        availability.saveWeek({ userId: ADV, slots: [{ weekday: 1, startTime: '10:15', endTime: '12:15', slotMinutes: 60 }] }, deps),
        client.cancel({ userId: ANA, code }, deps),
        book(deps, { appointmentAt: T2 }, BIMAL),
        book(deps, { appointmentAt: AT('04:45') }, BIMAL)
      );
      seen.add(results.join());
      assert.ok(results.every((r) => ['OK', 'SLOT_UNAVAILABLE', 'CLIENT_TIME_CONFLICT'].includes(r)), results.join());
      assert.deepEqual(db.overlapping(), [], `order ${n}`);
    }
    assert.ok(seen.size > 1, 'the order really did matter');
  });

  test('accept against cancel: one of them wins and the record is consistent', async () => {
    for (const n of ORDERS) {
      const { db, deps } = setup({ seed: n });
      const { appointmentCode: code } = await book(deps);
      const results = await together(advocate.confirm({ userId: ADV, code, ...LINK }, deps), client.cancel({ userId: ANA, code }, deps));
      // The client may also cancel right after the acceptance.
      assert.ok(['INVALID_TRANSITION,OK', 'OK,OK'].includes(results.join()), results.join());
      const a = row(db, code);
      assert.deepEqual([a.status, a.activeSlotAt], ['CANCELLED', null]);
    }
  });

  test('two advocates who book each other at once do not block each other for ever', async () => {
    for (const n of ORDERS) {
      const { db, deps } = setup({ seed: n });
      await together(book(deps, { advocatePublicId: pub(ADV2) }, ADV), book(deps, { appointmentAt: T2 }, ADV2));
      assert.equal(db.all('advocateAppointment').length, 2);
      assert.equal(db.deadlocks, 0, 'the users rows are always locked in the same order');
    }
  });

  test('lock order: both users (lowest id first), the profile, then everything else', async () => {
    const { db, deps } = setup();
    await book(deps);
    assert.deepEqual(db.queries.map(([sql, id]) => [/FROM (\w+)/.exec(sql)[1], id]), [['users', 10n], ['users', 31n], ['advocate_profiles', 710n]]);
  });

  test('a deadlock is tried again; a long wait or repeated deadlocks give 503', async () => {
    const { db, deps } = setup();
    const fail = (error) => void (db.failNext = { model: 'advocateAppointment', error: Object.assign(new Error('x'), error) });
    fail({ code: 'P2034' });
    await book(deps);
    fail({ code: 'P2010', meta: { code: '1213', message: 'Deadlock found' } });
    await book(deps, { appointmentAt: T2 });
    fail({ code: 'P2028' });
    await refuses(book(deps, { appointmentAt: T3 }), 503, 'TRY_AGAIN');
    const always = { ...deps, prisma: { ...db.prisma, $transaction: async () => Promise.reject(Object.assign(new Error('x'), { code: 'P2034' })) } };
    await refuses(book(always, { appointmentAt: T3 }), 503, 'TRY_AGAIN');
    assert.deepEqual([db.all('advocateAppointment').length, db.all('advocateAppointmentEvent').length], [2, 2]);
  });
});

describe('Statuses', () => {
  test('every action from every status, before and after the start', () => {
    const allowed = [];
    for (const action of Object.keys(rules.ACTIONS)) {
      for (const status of ['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']) {
        for (const [when, now] of [['before', NOW], ['after', T1]]) if (rules.canDo(action, { status, appointmentAt: T1 }, now)) allowed.push(`${action} ${status} ${when}`);
      }
    }
    assert.deepEqual(allowed.sort(), [
      'ADMIN_CANCEL CONFIRMED after', 'ADMIN_CANCEL CONFIRMED before', 'ADMIN_CANCEL PENDING after', 'ADMIN_CANCEL PENDING before', 'ADVOCATE_CANCEL CONFIRMED before',
      'CLIENT_CANCEL CONFIRMED before', 'CLIENT_CANCEL PENDING before', 'COMPLETE CONFIRMED after', 'CONFIRM PENDING before', 'NO_SHOW CONFIRMED after', 'REJECT PENDING before', 'SYSTEM_CLOSE PENDING after',
    ]);
  });

  test('accepting needs the details of the chosen type; the address is copied', async () => {
    const { db, deps } = setup();
    const online = (await book(deps)).appointmentCode;
    const phone = (await book(deps, { appointmentAt: T2, consultationType: 'PHONE' })).appointmentCode;
    const office = (await book(deps, { appointmentAt: T3, consultationType: 'IN_PERSON' })).appointmentCode;
    const confirm = (code, body = {}) => advocate.confirm({ userId: ADV, code, ...body }, deps);
    for (const [code, body] of [[online, {}], [online, { joiningNote: 'I will call' }], [phone, {}], [phone, { ...LINK, joiningNote: 'x' }], [office, LINK]]) await refuses(confirm(code, body), 400, 'VALIDATION_ERROR');
    assert.equal(row(db, online).status, 'PENDING');
    assert.equal(db.all('advocateConsultation').length, 0);
    await confirm(online, LINK);
    await confirm(phone, { joiningNote: 'I will call you' });
    await confirm(office);
    db.data.advocateProfile.get(710n).officeAddress = 'New Road 2';
    const view = async (code) => (await client.get({ userId: ANA, code }, deps)).appointment.consultation;
    assert.equal((await view(online)).meetingUrl, LINK.meetingUrl);
    assert.equal((await view(phone)).joiningNote, 'I will call you');
    assert.equal((await view(office)).address, 'Court Road 1');
    await refuses(confirm(online, LINK), 409, 'INVALID_TRANSITION');
  });

  test('a rejection keeps the reason and frees the slot at once', async () => {
    const { db, deps } = setup();
    const { appointmentCode: code } = await book(deps);
    await advocate.reject({ userId: ADV, code, reason: 'Conflict of interest' }, deps);
    const { appointment: a } = await client.get({ userId: ANA, code }, deps);
    assert.deepEqual([a.status, a.rejected, a.cancelledBy, a.statusReason, a.canCancel], ['CANCELLED', true, 'ADVOCATE', 'Conflict of interest', false]);
    assert.deepEqual([row(db, code).activeSlotAt, eventsOf(db, code)], [null, ['CREATED', 'REJECTED']]);
    await book(deps, {}, BIMAL);
    assert.deepEqual(told(db), [[ADV, 'LEGAL_APPOINTMENT_REQUESTED'], [ANA, 'LEGAL_APPOINTMENT_REJECTED'], [ADV, 'LEGAL_APPOINTMENT_REQUESTED']]);
  });

  test('cancelling by either side frees the slot; not after the start; a cancellation is not a rejection', async () => {
    const { db, deps, at } = setup();
    for (const cancel of [(code) => client.cancel({ userId: ANA, code }, deps), (code) => advocate.setStatus({ userId: ADV, code, action: 'CANCEL', reason: 'Court hearing' }, deps)]) {
      const code = await confirmed(deps);
      await refuses(client.cancel({ userId: ANA, code }, at(T1)), 409, 'APPOINTMENT_STARTED');
      await refuses(advocate.setStatus({ userId: ADV, code, action: 'CANCEL', reason: 'Court hearing' }, at(T1)), 409, 'APPOINTMENT_STARTED');
      const { appointment } = await cancel(code);
      assert.deepEqual([appointment.status, appointment.rejected, row(db, code).activeSlotAt], ['CANCELLED', false, null]);
      await refuses(cancel(code), 409, 'INVALID_TRANSITION');
      assert.equal((await client.get({ userId: ANA, code }, deps)).appointment.consultation, null, 'no meeting link after a cancellation');
    }
    assert.deepEqual(told(db).filter(([, t]) => t === 'LEGAL_APPOINTMENT_CANCELLED').map(([u]) => u), [ADV, ANA, ANA, ADV], 'both sides are told, whoever cancels');
  });

  test('completed or no-show only after the start', async () => {
    const { db, deps, at } = setup();
    const code = await confirmed(deps);
    const other = await confirmed(deps, { appointmentAt: T2 });
    await refuses(advocate.setStatus({ userId: ADV, code, action: 'COMPLETE' }, deps), 409, 'APPOINTMENT_NOT_STARTED');
    await advocate.setStatus({ userId: ADV, code, action: 'COMPLETE' }, at(T2));
    await advocate.setStatus({ userId: ADV, code: other, action: 'NO_SHOW' }, at(T3));
    assert.deepEqual([row(db, code).status, row(db, code).completedAt, row(db, other).status], ['COMPLETED', T2, 'NO_SHOW']);
    assert.deepEqual(told(db).filter(([, t]) => t === 'LEGAL_APPOINTMENT_NO_SHOW'), [[ANA, 'LEGAL_APPOINTMENT_NO_SHOW']]);
  });
});

describe('Another time', () => {
  const ask = (deps, code, appointmentAt = T3, userId = ANA) => client.requestReschedule({ userId, code, appointmentAt, reason: 'I work in the morning' }, deps);
  const decide = (deps, code, decision, reason) => advocate.decideReschedule({ userId: ADV, code, decision, reason }, deps);

  test('the old time stays until the advocate accepts; then the slot moves', async () => {
    const { db, deps } = setup();
    const code = await confirmed(deps);
    const { appointment: asked } = await ask(deps, code);
    assert.deepEqual([asked.status, asked.startsAt, asked.canRequestReschedule], ['CONFIRMED', T1.toISOString(), false]);
    assert.deepEqual(asked.rescheduleRequest, { startsAt: T3.toISOString(), endsAt: T4.toISOString(), reason: 'I work in the morning', requestedAt: NOW.toISOString() });
    assert.deepEqual((await advocate.list({ userId: ADV, view: 'ALL', page: 1, pageSize: 20 }, deps)).items[0].rescheduleRequest.startsAt, T3.toISOString());
    await refuses(book(deps, {}, BIMAL), 409, 'SLOT_UNAVAILABLE');
    const { appointment: moved } = await decide(deps, code, 'ACCEPT');
    assert.deepEqual([moved.status, moved.startsAt, moved.endsAt, moved.rescheduleRequest], ['CONFIRMED', T3.toISOString(), T4.toISOString(), null]);
    assert.equal(moved.consultation.meetingUrl, LINK.meetingUrl);
    assert.deepEqual(row(db, code).activeSlotAt, T3);
    assert.deepEqual(moved.history.at(-1).period.startsAt, T1.toISOString(), 'the history keeps the old time');
    await book(deps, {}, BIMAL); // the old slot is free
    await refuses(book(deps, { appointmentAt: T3 }, BIMAL), 409, 'SLOT_UNAVAILABLE');
    assert.deepEqual(told(db).slice(2, 4), [[ADV, 'LEGAL_RESCHEDULE_REQUESTED'], [ANA, 'LEGAL_APPOINTMENT_RESCHEDULED']]);
  });

  test('rejected, withdrawn, repeated and too many requests', async () => {
    const { db, deps } = setup();
    const code = await confirmed(deps);
    await refuses(decide(deps, code, 'ACCEPT'), 409, 'NO_RESCHEDULE_REQUEST');
    await ask(deps, code);
    await ask(deps, code); // the same request again changes nothing
    await refuses(ask(deps, code, T4), 409, 'RESCHEDULE_PENDING');
    const { appointment } = await decide(deps, code, 'REJECT', 'I am in court then');
    assert.deepEqual([appointment.startsAt, appointment.rescheduleRequest, appointment.history.at(-1).reason], [T1.toISOString(), null, 'I am in court then']);
    await ask(deps, code, T4);
    await client.withdrawReschedule({ userId: ANA, code }, deps);
    await refuses(client.withdrawReschedule({ userId: ANA, code }, deps), 409, 'NO_RESCHEDULE_REQUEST');
    await refuses(decide(deps, code, 'ACCEPT'), 409, 'NO_RESCHEDULE_REQUEST');
    await ask(deps, code);
    await client.withdrawReschedule({ userId: ANA, code }, deps);
    await refuses(ask(deps, code), 409, 'RESCHEDULE_LIMIT');
    assert.deepEqual(eventsOf(db, code).filter((e) => e === 'RESCHEDULE_REQUESTED').length, 3);
  });

  test('only a confirmed appointment that has not started, and only to a free slot', async () => {
    const { deps, at } = setup();
    const { appointmentCode: pending } = await book(deps, { appointmentAt: T4 });
    await refuses(ask(deps, pending), 409, 'INVALID_TRANSITION');
    const code = await confirmed(deps);
    await refuses(ask(at(T1), code), 409, 'APPOINTMENT_STARTED');
    await refuses(ask(deps, code, T1), 409, 'SLOT_UNAVAILABLE'); // the same time
    await refuses(ask(deps, code, AT('04:45')), 409, 'SLOT_UNAVAILABLE');
    await refuses(ask(deps, code, T4), 409, 'SLOT_UNAVAILABLE');
    await book(deps, { advocatePublicId: pub(ADV2), appointmentAt: T3 });
    await refuses(ask(deps, code, T3), 409, 'CLIENT_TIME_CONFLICT');
  });

  test('the new time may overlap the old time of the same appointment', async () => {
    const { db, deps } = setup();
    const code = await confirmed(deps); // 10:00 to 10:30
    await availability.saveWeek({ userId: ADV, slots: [{ weekday: 1, startTime: '10:15', endTime: '12:15', slotMinutes: 30 }] }, deps);
    await ask(deps, code, AT('04:45'));
    await decide(deps, code, 'ACCEPT');
    assert.deepEqual([row(db, code).appointmentAt, row(db, code).endsAt], [AT('04:45'), AT('05:15')]);
  });

  test('accepting checks the new time again: booked, leave, changed hours, or already past', async () => {
    const taken = [
      (d) => book(d.deps, { appointmentAt: T3 }, BIMAL),
      (d) => availability.addTimeOff({ userId: ADV, startsAt: T3, endsAt: T4 }, d.deps),
      (d) => availability.saveWeek({ userId: ADV, slots: [{ weekday: 1, startTime: '10:00', endTime: '12:00', slotMinutes: 20 }] }, d.deps),
      (d) => availability.saveWeek({ userId: ADV, slots: [{ weekday: 1, startTime: '11:00', endTime: '12:00', slotMinutes: 60 }] }, d.deps), // same start, other length
    ];
    for (const change of taken) {
      const d = setup();
      const code = await confirmed(d.deps);
      await ask(d.deps, code);
      await change(d);
      await refuses(decide(d.deps, code, 'ACCEPT'), 409, 'SLOT_UNAVAILABLE');
      assert.deepEqual([row(d.db, code).appointmentAt, row(d.db, code).activeSlotAt], [T1, T1], 'the old time is kept');
    }
    const d = setup();
    const code = await confirmed(d.deps, { appointmentAt: T3 });
    await ask(d.deps, code, T1);
    await refuses(decide(d.at(T2), code, 'ACCEPT'), 409, 'NO_RESCHEDULE_REQUEST');
    await decide(d.at('2027-01-11T04:00:00Z'), code, 'ACCEPT'); // the notice period applied to the request only
  });

  test('two appointments moved to one slot, or a move against a booking: only one gets it', async () => {
    for (const locks of [true, false]) {
      for (let n = 1; n <= 25; n += 1) {
        const { db, deps } = setup({ seed: n, locks });
        const first = await confirmed(deps);
        const second = await confirmed(deps, { appointmentAt: T2 }, BIMAL);
        await ask(deps, first, T3);
        await ask(deps, second, T3, BIMAL);
        assert.deepEqual(await together(decide(deps, first, 'ACCEPT'), decide(deps, second, 'ACCEPT'), book(deps, { appointmentAt: T3, advocatePublicId: pub(ADV) }, ADV2)), ['OK', 'SLOT_UNAVAILABLE', 'SLOT_UNAVAILABLE']);
        assert.deepEqual(db.overlapping(), []);
      }
    }
  });
});

describe('Consultation details', () => {
  test('a new link tells the client; private notes never reach the client', async () => {
    const { db, deps, at } = setup();
    const code = await confirmed(deps);
    const save = (data, d = deps) => advocate.saveConsultation({ userId: ADV, code, data }, d);
    await refuses(save({ meetingUrl: null }), 400, 'VALIDATION_ERROR');
    const { length } = told(db);
    await save({ privateNote: 'SECRET THOUGHT' });
    await save({ meetingUrl: LINK.meetingUrl }); // unchanged
    assert.equal(told(db).length, length);
    await save({ meetingUrl: 'https://meet.example.com/new' });
    assert.deepEqual(told(db).at(-1), [ANA, 'LEGAL_APPOINTMENT_UPDATED']);

    await refuses(advocate.shareSummary({ userId: ADV, code }, deps), 409, 'INVALID_TRANSITION');
    await advocate.setStatus({ userId: ADV, code, action: 'COMPLETE' }, at(T2));
    await refuses(save({ meetingUrl: 'https://meet.example.com/late' }, at(T2)), 409, 'INVALID_TRANSITION');
    await refuses(advocate.shareSummary({ userId: ADV, code }, at(T2)), 409, 'NOTHING_TO_SHARE');
    await save({ sharedSummary: 'We discussed the papers' }, at(T2));
    db.selects.length = 0;
    const read = async () => (await client.get({ userId: ANA, code }, at(T2))).appointment.consultation;
    assert.equal((await read()).sharedSummary, null, 'a draft is not shown');
    await advocate.shareSummary({ userId: ADV, code }, at(T2));
    const { length: afterShare } = told(db);
    await advocate.shareSummary({ userId: ADV, code }, at(T2)); // again: nothing new
    assert.equal(told(db).length, afterShare);
    db.selects.length = 0;
    const shown = await read();
    assert.equal(shown.sharedSummary, 'We discussed the papers');
    assert.ok(!db.selects.includes('advocateConsultation.privateNote'), 'the private note is not even read');
    assert.doesNotMatch(JSON.stringify(shown), /SECRET|privateNote/);
    await save({ sharedSummary: 'Corrected' }, at(T2));
    assert.equal((await read()).sharedSummary, null, 'a changed summary must be shared again');
  });
});

describe('Who sees what', () => {
  test('another client or advocate gets 404, and changes nothing', async () => {
    const { db, deps } = setup();
    const code = await confirmed(deps);
    const before = JSON.stringify(row(db, code), (k, x) => (typeof x === 'bigint' ? String(x) : x));
    const strangers = [
      () => client.get({ userId: BIMAL, code }, deps), () => client.cancel({ userId: BIMAL, code }, deps), () => client.requestReschedule({ userId: BIMAL, code, appointmentAt: T3 }, deps), () => client.withdrawReschedule({ userId: BIMAL, code }, deps),
      () => client.get({ userId: ADV, code }, deps), () => advocate.get({ userId: ADV2, code }, deps), () => advocate.get({ userId: ANA, code }, deps), () => advocate.confirm({ userId: ADV2, code, ...LINK }, deps), () => advocate.reject({ userId: ADV2, code, reason: 'xxxxx' }, deps),
      () => advocate.setStatus({ userId: ADV2, code, action: 'CANCEL', reason: 'xxxxx' }, deps), () => advocate.decideReschedule({ userId: ADV2, code, decision: 'ACCEPT' }, deps), () => advocate.saveConsultation({ userId: ADV2, code, data: { privateNote: 'x' } }, deps), () => advocate.shareSummary({ userId: ADV2, code }, deps),
    ];
    for (const attempt of strangers) await refuses(attempt(), 404, 'APPOINTMENT_NOT_FOUND');
    assert.equal(JSON.stringify(row(db, code), (k, x) => (typeof x === 'bigint' ? String(x) : x)), before);
    assert.deepEqual((await client.list({ userId: BIMAL, view: 'ALL', page: 1, pageSize: 20 }, deps)).items, []);
    assert.deepEqual((await advocate.list({ userId: ADV2, view: 'ALL', page: 1, pageSize: 20 }, deps)).items, []);
  });

  test('the advocate sees the phone only after accepting, and not after a cancellation', async () => {
    const { deps } = setup();
    const { appointmentCode: code } = await book(deps);
    const see = async () => (await advocate.get({ userId: ADV, code }, deps)).appointment;
    assert.deepEqual([(await see()).client, (await see()).availableActions], [{ fullName: 'Ana Client', phone: null }, ['CONFIRM', 'REJECT']]);
    await advocate.confirm({ userId: ADV, code, ...LINK }, deps);
    assert.deepEqual([(await see()).client.phone, (await see()).availableActions], ['+919000000031', ['CANCEL']]);
    await client.cancel({ userId: ANA, code }, deps);
    assert.equal((await see()).client.phone, null);
  });

  test('an advocate who is suspended at the same moment cannot act', async () => {
    const { db, deps } = setup();
    const { appointmentCode: code } = await book(deps);
    db.data.advocateProfile.get(710n).verificationStatus = 'SUSPENDED';
    await refuses(advocate.confirm({ userId: ADV, code, ...LINK }, deps), 403, 'ROLE_SUSPENDED');
  });

  test('upcoming and history lists', async () => {
    const { deps, at } = setup();
    const a = await confirmed(deps, { appointmentAt: T2 });
    const b = (await book(deps)).appointmentCode;
    const c = (await book(deps, { appointmentAt: T3 })).appointmentCode;
    await client.cancel({ userId: ANA, code: c }, deps);
    const codes = async (service, over, d = deps) => (await service.list({ userId: service === client ? ANA : ADV, page: 1, pageSize: 20, view: 'ALL', ...over }, d)).items.map((x) => x.appointmentCode);
    for (const side of [client, advocate]) {
      assert.deepEqual(await codes(side, { view: 'UPCOMING' }), [b, a]);
      assert.deepEqual(await codes(side, { view: 'HISTORY' }), [c]);
      assert.deepEqual(await codes(side, { view: 'UPCOMING', status: 'PENDING' }), [b]);
      assert.deepEqual(await codes(side, { view: 'UPCOMING' }, at(AT('05:15'))), [a], 'a running appointment is still upcoming');
      assert.deepEqual(await codes(side, { view: 'HISTORY' }, at(T3)), [c, a, b]);
      assert.deepEqual(await codes(side, { page: 2, pageSize: 2 }), [b]);
    }
  });

  test('the admin sees who, when and status: no note, link, summary, area or private reason', async () => {
    const { db, deps } = setup();
    const code = await confirmed(deps, { clientNote: 'SECRET NOTE' });
    await client.requestReschedule({ userId: ANA, code, appointmentAt: T3, reason: 'SECRET WISH' }, deps);
    const rejected = (await book(deps, { appointmentAt: T2 })).appointmentCode;
    await advocate.reject({ userId: ADV, code: rejected, reason: 'SECRET REASON' }, deps);
    db.selects.length = 0;
    const list = await adminSide.list({ view: 'ALL', page: 1, pageSize: 20 }, deps);
    const one = await adminSide.get({ code: rejected }, deps);
    const two = await adminSide.get({ code }, deps);
    assert.equal(list.items.length, 2);
    assert.doesNotMatch(JSON.stringify([list, one, two]), /SECRET|meet\.example|Family|\+91|"fee"/);
    assert.deepEqual(db.selects.filter((s) => /clientNote|statusReason|Consultation|PracticeArea|phone/.test(s) && s !== 'advocateConsultation.id'), []);
    assert.deepEqual([one.appointment.rejected, one.appointment.history.at(-1)], [true, { event: 'REJECTED', status: 'CANCELLED', by: 'ADVOCATE', at: NOW.toISOString(), reason: null }]);
    const filter = async (over) => (await adminSide.list({ view: 'ALL', page: 1, pageSize: 20, ...over }, deps)).pagination.total;
    assert.deepEqual([await filter({ from: '2027-01-11', to: '2027-01-11' }), await filter({ from: '2027-01-12' }), await filter({ to: '2027-01-10' }), await filter({ advocatePublicId: pub(ADV2) }), await filter({ code }), await filter({ status: 'CONFIRMED' })], [2, 0, 0, 0, 1, 1]);
  });

  test('an admin cancels with a reason and an audit entry; both sides are told', async () => {
    const { db, deps } = setup();
    const code = await confirmed(deps);
    const admin = { adminUserId: 3 };
    const { appointment } = await adminSide.cancel({ code, reason: 'Reported problem', admin }, deps);
    assert.deepEqual([appointment.status, appointment.cancelledBy, row(db, code).activeSlotAt], ['CANCELLED', 'ADMIN', null]);
    assert.deepEqual(db.all('adminAuditLog').map((x) => [x.action, x.adminUserId, JSON.parse(x.metadata).reason]), [['LEGAL_APPOINTMENT_CANCELLED', 3n, 'Reported problem']]);
    assert.deepEqual(told(db).slice(-2), [[ANA, 'LEGAL_APPOINTMENT_CANCELLED'], [ADV, 'LEGAL_APPOINTMENT_CANCELLED']]);
    assert.equal((await client.get({ userId: ANA, code }, deps)).appointment.statusReason, 'Reported problem');
    const next = await confirmed(deps);
    db.failNext = { model: 'adminAuditLog', error: new Error('audit down') };
    await assert.rejects(adminSide.cancel({ code: next, reason: 'Reported problem', admin }, deps), /audit down/);
    assert.equal(row(db, next).status, 'CONFIRMED', 'no change without its audit entry');
    const lost = { ...db.prisma, $transaction: (fn) => db.prisma.$transaction(async (tx) => (await fn(tx), Promise.reject(new Error('connection lost')))) };
    await assert.rejects(adminSide.cancel({ code: next, reason: 'Reported problem', admin }, { ...deps, prisma: lost }), /connection lost/);
    assert.deepEqual([row(db, next).status, db.all('adminAuditLog').length], ['CONFIRMED', 1], 'and no audit entry without its change');
    assert.deepEqual(await adminSide.overview(deps), {
      waitingApplications: 0, appointments: { PENDING: 0, CONFIRMED: 1, COMPLETED: 0, CANCELLED: 1, NO_SHOW: 0 }, cases: { PROPOSED: 0, ACTIVE: 0, ON_HOLD: 0, CLOSED: 0, DECLINED: 0, WITHDRAWN: 0 }, complaints: { OPEN: 0, IN_REVIEW: 0, RESOLVED: 0, REJECTED: 0 }, upcomingAppointments: 1, overlappingAppointments: 0,
    });
  });
});

describe('Notifications and jobs', () => {
  test('the texts contain no name, subject or reason; the data has the code and the side', async () => {
    const { db, deps } = setup();
    const pushed = [];
    const code = await confirmed({ ...deps, pushToUser: (m) => pushed.push(m) });
    await advocate.setStatus({ userId: ADV, code, action: 'CANCEL', reason: 'SECRET REASON' }, deps);
    assert.doesNotMatch(JSON.stringify(db.all('notification').map((n) => [n.title, n.body, n.data])), /Ana|Advocate\b|Family|family|SECRET|meet\./);
    assert.deepEqual(JSON.parse(db.all('notification')[0].data), { type: 'LEGAL_APPOINTMENT_REQUESTED', appointmentCode: code, side: 'ADVOCATE' });
    assert.deepEqual(pushed.map((p) => [p.userId, p.data.type]), [[10n, 'LEGAL_APPOINTMENT_REQUESTED'], [31n, 'LEGAL_APPOINTMENT_CONFIRMED']]);
  });

  test('a failing notification does not undo the booking', async () => {
    const { db, deps } = setup();
    db.failNext = { model: 'notification', error: new Error('down') };
    await book(deps);
    assert.equal(db.all('advocateAppointment').length, 1);
  });

  test('unanswered requests are closed once, at the start time', async () => {
    const { db, deps, at } = setup();
    const { appointmentCode: code } = await book(deps);
    const kept = await confirmed(deps, { appointmentAt: T2 });
    assert.equal(await jobs.closeUnanswered(at(AT('04:29'))), 0);
    const runs = await Promise.all([jobs.closeUnanswered(at(T1)), jobs.closeUnanswered(at(T1))]);
    assert.equal(runs[0] + runs[1], 1, 'two servers at once');
    const a = row(db, code);
    assert.deepEqual([a.status, a.cancelledBy, a.activeSlotAt, row(db, kept).status], ['CANCELLED', 'SYSTEM', null, 'CONFIRMED']);
    assert.deepEqual(told(db).slice(-2), [[ANA, 'LEGAL_APPOINTMENT_CANCELLED'], [ADV, 'LEGAL_APPOINTMENT_CANCELLED']]);
  });

  test('one reminder to both sides within the hour; a moved appointment gets a new one', async () => {
    const { db, deps, at } = setup();
    const code = await confirmed(deps);
    await book(deps, { appointmentAt: T2 }, BIMAL); // not confirmed: no reminder
    const reminders = () => db.all('notification').filter((n) => n.notificationType === 'LEGAL_APPOINTMENT_REMINDER');
    assert.equal(await jobs.remindUpcoming(at(AT('03:29'))), 0);
    const runs = await Promise.all([1, 2, 3].map(() => jobs.remindUpcoming(at(AT('03:30')))));
    assert.equal(runs.reduce((x, y) => x + y), 1, 'three servers at once');
    assert.deepEqual(reminders().map((n) => [Number(n.userId), n.body]), [[ANA, 'You have an appointment at 10:00 AM'], [ADV, 'You have an appointment at 10:00 AM']]);
    await client.requestReschedule({ userId: ANA, code, appointmentAt: T4 }, { ...at(AT('03:30')) });
    await advocate.decideReschedule({ userId: ADV, code, decision: 'ACCEPT' }, at(AT('03:35')));
    assert.equal(await jobs.remindUpcoming(at(AT('05:10'))), 1);
    assert.match(reminders().at(-1).body, /11:30 AM/);
    assert.ok(!(await client.get({ userId: ANA, code }, deps)).appointment.history.some((e) => e.event === 'REMINDED'));
  });
});

describe('Suspension of an advocate (recorded mysql2 statements)', () => {
  const decide = async ({ roleKey = 'ADVOCATE', decision = 'SUSPEND', fail = false } = {}) => {
    const log = [];
    const db = makeDb();
    const conn = {
      execute: async (sql, params) => {
        log.push([sql.replace(/\s+/g, ' ').trim(), params]);
        if (/FROM users u JOIN/.test(sql)) return [[{ user_id: ADV, public_id: pub(ADV), profile_id: 710, status: 'APPROVED' }]];
        if (/^SELECT id, client_id, appointment_code/.test(sql)) return [[{ id: 1, client_id: ANA, appointment_code: 'LAAAAAAAA2' }, { id: 2, client_id: BIMAL, appointment_code: 'LAAAAAAAA3' }]];
        if (fail && /INSERT INTO admin_audit_logs/.test(sql)) throw new Error('audit down');
        return [{ affectedRows: 1 }];
      },
    };
    const run = roleRequests.decide({ admin: { adminUserId: 3 }, userPublicId: pub(ADV), roleKey, decision, note: 'x' }, { withTransaction: (fn) => fn(conn), prisma: db.prisma, pushToUser: () => {} });
    return { run, log, db };
  };

  test('future open appointments are cancelled in the same transaction, and the clients are told after it', async () => {
    const { run, log, db } = await decide();
    await run;
    const updates = log.filter(([sql]) => /^UPDATE advocate_appointments/.test(sql));
    assert.deepEqual(updates.map(([, p]) => p.at(-1)), [1, 2]);
    for (const [sql] of updates) for (const part of ["status = 'CANCELLED'", 'active_slot_at = NULL', "cancelled_by = 'ADMIN'"]) assert.ok(sql.includes(part), part);
    assert.match(log.find(([sql]) => /^SELECT id, client_id/.test(sql))[0], /status IN \('PENDING', 'CONFIRMED'\) AND appointment_at > CURRENT_TIMESTAMP\(3\).*FOR UPDATE/);
    assert.equal(log.filter(([sql]) => /^INSERT INTO advocate_appointment_events/.test(sql)).length, 2);
    for (const [sql, params] of log) assert.equal((sql.match(/\?/g) || []).length, params.length, sql);
    assert.equal(JSON.parse(log.find(([sql]) => /admin_audit_logs/.test(sql))[1].at(-1)).appointmentsCancelled, 2);
    assert.deepEqual(told(db), [[ADV, 'LEGAL_PROFILE_DECISION'], [ANA, 'LEGAL_APPOINTMENT_CANCELLED'], [BIMAL, 'LEGAL_APPOINTMENT_CANCELLED']]);
  });

  test('a failure tells nobody; other roles do not touch appointments', async () => {
    const failed = await decide({ fail: true });
    await assert.rejects(failed.run, /audit down/);
    assert.deepEqual(told(failed.db), []);
    const other = await decide({ roleKey: 'DOCTOR' });
    await other.run;
    assert.ok(!other.log.some(([sql]) => /advocate_/.test(sql)) && other.log.length > 2);
  });
});

describe('The locks stay closed', () => {
  test('booking, dates and another time need the booking switch; existing appointments stay usable', async () => {
    const { db, deps, at } = setup();
    const code = await confirmed(deps);
    const gated = (d) => [() => book(d, { appointmentAt: T2 }), () => client.requestReschedule({ userId: ANA, code, appointmentAt: T3 }, d), () => availability.getDates({ publicId: pub(ADV), mode: 'ONLINE' }, d)];
    for (const call of gated({ ...deps, publicAccessAllowed: undefined })) await refuses(call(), 404, 'LEGAL_SERVICES_DISABLED'); // the real server setting
    for (const over of [{ bookingEnabled: false }, { legalOpinion: null }, { consentVersion: 'draft' }]) {
      seed(db, over);
      for (const call of gated(deps)) await refuses(call(), 404, 'LEGAL_SERVICES_DISABLED');
    }
    await client.get({ userId: ANA, code }, deps);
    await advocate.setStatus({ userId: ADV, code, action: 'COMPLETE' }, at(T2));
  });

  test('available dates: only days with a free slot, inside the limits', async () => {
    const { db, deps } = setup();
    seed(db, { maxAdvanceDays: 10 });
    const dates = () => availability.getDates({ publicId: pub(ADV), mode: 'ONLINE' }, deps);
    assert.deepEqual(await dates(), { timeZone: 'Asia/Kolkata', dates: [{ date: '2027-01-11', freeSlots: 4 }, { date: '2027-01-18', freeSlots: 4 }] });
    await book(deps);
    db.add('advocateTimeOff', { advocateId: 710n, startsAt: AT('00:00', 18), endsAt: AT('00:00', 19) });
    assert.deepEqual((await dates()).dates, [{ date: '2027-01-11', freeSlots: 3 }]);
    db.data.advocateProfile.get(710n).acceptingAppointments = false;
    assert.deepEqual((await dates()).dates, []);
  });
});

describe('Input', () => {
  const ok = (schema, value) => schema.safeParse(value).success;
  const json = (over) => ({ ...request(), appointmentAt: T1.toISOString(), ...over });
  test('booking', () => {
    assert.equal(ok(v.bookBody, json()), true);
    for (const over of [{ fee: 1 }, { status: 'CONFIRMED' }, { clientId: 1 }, { appointmentAt: '2027-01-11' }, { appointmentAt: '2027-01-11T10:00:00' }, { consultationType: 'VIDEO' }, { consultationType: 'CHAT' }, { isAdult: 'yes' }, { idempotencyKey: 'short' }, { clientNote: 'x'.repeat(501) }, { advocatePublicId: '1' }]) {
      assert.equal(ok(v.bookBody, json(over)), false, JSON.stringify(over));
    }
    assert.equal(v.bookBody.parse(json({ appointmentAt: '2027-01-11T10:00:00+05:30' })).appointmentAt.toISOString(), T1.toISOString());
  });
  test('links, reasons and decisions', () => {
    for (const url of ['http://a.example.com', 'javascript:alert(1)', 'https://user:pw@a.example.com', 'https://localhost/x', 'meet.example.com', `https://a.example.com/${'x'.repeat(500)}`]) assert.equal(ok(v.confirmBody, { meetingUrl: url }), false, url);
    assert.equal(ok(v.confirmBody, undefined), true);
    for (const [schema, good, bad] of [
      [v.rejectBody, [{ reason: 'Not my field' }], [{}, { reason: '   ' }, { reason: 'x' }]],
      [v.statusBody, [{ action: 'CANCEL', reason: 'Court hearing' }, { action: 'COMPLETE' }], [{ action: 'CANCEL' }, { action: 'CONFIRM' }, { action: 'COMPLETE', reason: 'Court hearing' }]],
      [v.rescheduleDecisionBody, [{ decision: 'ACCEPT' }, { decision: 'REJECT', reason: 'In court' }], [{ decision: 'REJECT' }, {}]],
      [v.adminCancelBody, [{ reason: 'Reported' }], [{}]],
      [v.consultationBody, [{ privateNote: null }], [{}, { sharedAt: 'x' }]],
      [v.adminListQuery, [{ from: '2027-01-01', to: '2027-01-02' }], [{ from: '2027-01-02', to: '2027-01-01' }, { q: 'name' }]],
    ]) {
      for (const x of good) assert.equal(ok(schema, x), true, JSON.stringify(x));
      for (const x of bad) assert.equal(ok(schema, x), false, JSON.stringify(x));
    }
    assert.equal(rules.writePeriod({ startsAt: T1, endsAt: T2 }, 'x'.repeat(rules.MAX_RESCHEDULE_REASON)).length <= 500, true, 'fits the column');
  });
});

describe('Routes (the real app, stubbed logins, real role and permission checks)', () => {
  let server;
  let base;
  before(async () => {
    server = require('../src/app').listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api`;
  });
  after(() => new Promise((r) => server.close(r)));
  beforeEach(() => void (current = makeDb())); // the switches are on in the "database": the server lock must still hold
  const call = async (method, url, headers = {}, body) => {
    const res = await fetch(base + url, { method, headers: { connection: 'close', ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    const answer = await res.json();
    return { status: res.status, code: answer.code, data: answer.data };
  };
  const C = 'LAAAAAAAA2';
  const CLIENT = { 'x-test-user': `${ANA}:CUSTOMER` };
  const ADVOCATE = { 'x-test-user': `${ADV}:ADVOCATE` };
  const MANAGER = { 'x-test-admin': 'advocates.manage' };
  const CLIENT_ROUTES = [['GET', ''], ['GET', `/${C}`], ['POST', `/${C}/cancel`], ['DELETE', `/${C}/reschedule`]].map(([m, u]) => [m, `/advocate-appointments${u}`]);
  const ADVOCATE_ROUTES = [
    ['GET', ''], ['GET', `/${C}`], ['POST', `/${C}/confirm`], ['POST', `/${C}/reject`, { reason: 'Not my field' }], ['POST', `/${C}/status`, { action: 'COMPLETE' }],
    ['POST', `/${C}/reschedule-decision`, { decision: 'ACCEPT' }], ['PATCH', `/${C}/consultation`, { privateNote: 'note' }], ['POST', `/${C}/consultation/share`],
  ].map(([m, u, b]) => [m, `/advocate/appointments${u}`, b]);
  const ADMIN_ROUTES = [['GET', '/overview'], ['GET', '/appointments'], ['GET', `/appointments/${C}`], ['POST', `/appointments/${C}/cancel`, { reason: 'Reported' }]].map(([m, u, b]) => [m, `/admin/legal${u}`, b]);

  test('the right login, role and permission', async () => {
    for (const [method, url, body] of CLIENT_ROUTES) {
      assert.equal((await call(method, url, {}, body)).status, 401, url);
      assert.ok([200, 404].includes((await call(method, url, CLIENT, body)).status), url);
    }
    for (const [method, url, body] of ADVOCATE_ROUTES) {
      assert.equal((await call(method, url, {}, body)).status, 401, url);
      assert.deepEqual(await call(method, url, CLIENT, body).then((r) => [r.status, r.code]), [403, 'ROLE_REQUIRED'], url);
      const r = await call(method, url, ADVOCATE, body);
      assert.deepEqual([r.status, r.code], url.endsWith(C) || method !== 'GET' ? [404, 'APPOINTMENT_NOT_FOUND'] : [200, undefined], url);
    }
    for (const [method, url, body] of ADMIN_ROUTES) {
      for (const headers of [{}, CLIENT, ADVOCATE]) assert.equal((await call(method, url, headers, body)).status, 401, url);
      assert.equal((await call(method, url, { 'x-test-admin': 'roles.review' }, body)).status, 403, url);
      assert.ok([200, 404].includes((await call(method, url, MANAGER, body)).status), url);
    }
  });

  test('booking is closed through the real server setting; wrong input is refused first', async () => {
    const body = { ...request(), appointmentAt: T1.toISOString() };
    for (const [method, url, b] of [['POST', '/advocate-appointments', body], ['POST', `/advocate-appointments/${C}/reschedule`, { appointmentAt: T1.toISOString() }], ['GET', `/advocates/${pub(ADV)}/dates?mode=ONLINE`]]) {
      assert.equal((await call(method, url, {}, b)).status, 401);
      assert.deepEqual(await call(method, url, CLIENT, b).then((r) => [r.status, r.code]), [404, 'LEGAL_SERVICES_DISABLED'], url);
    }
    assert.equal(current.all('advocateAppointment').length, 0);
    for (const [method, url, b] of [['POST', '/advocate-appointments', { ...body, fee: '1.00' }], ['GET', '/advocate-appointments?view=MINE'], ['GET', '/advocate-appointments/1'], ['GET', `/advocates/${pub(ADV)}/dates`]]) {
      assert.deepEqual(await call(method, url, CLIENT, b).then((r) => [r.status, r.code]), [400, 'VALIDATION_ERROR'], url);
    }
    assert.equal((await call('POST', `/advocate/appointments/${C}/reject`, ADVOCATE, {})).status, 400, 'a rejection needs a reason');
  });

  test('accept and complete over HTTP while booking is closed', async () => {
    const start = new Date(Date.now() + 3 * 86400000);
    const saved = current.add('advocateAppointment', {
      appointmentCode: C, advocateId: 710n, clientId: 31n, appointmentAt: start, endsAt: new Date(+start + 1800000), activeSlotAt: start, consultationType: 'ONLINE', consultationChannel: 'EXTERNAL_LINK',
      practiceAreaId: null, fee: 500, currency: 'INR', status: 'PENDING', clientNote: null, idempotencyKey: 'k', createdAt: new Date(),
    });
    const accepted = await call('POST', `/advocate/appointments/${C.toLowerCase()}/confirm`, ADVOCATE, LINK);
    assert.deepEqual([accepted.status, accepted.data.appointment.status], [200, 'CONFIRMED']);
    assert.equal((await call('GET', `/advocate-appointments/${C}`, CLIENT)).data.appointment.consultation.meetingUrl, LINK.meetingUrl);
    assert.equal((await call('GET', `/admin/legal/appointments/${C}`, MANAGER)).data.appointment.status, 'CONFIRMED');
    assert.equal((await call('POST', `/advocate-appointments/${C}/cancel`, CLIENT)).data.appointment.status, 'CANCELLED'); // no body
    assert.equal(current.data.advocateAppointment.get(saved.id).activeSlotAt, null);
  });
});

describe('Database protection', () => {
  test('the migration creates the unique key on exactly the advocate and the held start time', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../prisma/migrations/20270102100100_legal_appointments/migration.sql'), 'utf8');
    assert.match(sql, /ADD UNIQUE INDEX `uq_advocate_appointments_slot`\(`advocate_id`, `active_slot_at`\)/);
  });
});
