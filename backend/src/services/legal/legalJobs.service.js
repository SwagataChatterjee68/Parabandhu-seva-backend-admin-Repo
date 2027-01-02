// Legal work that no request triggers, run by a timer in server.js, separately from the
// Local Services jobs (design section 12):
//   closeUnanswered  PENDING and the start has passed -> CANCELLED by SYSTEM
//   remindUpcoming   CONFIRMED and starting within the next hour -> one reminder to both sides
//   remindHearings   a hearing tomorrow (or today, when it was added late) -> one reminder to both
//   removeDeletedFiles   stored files of deleted documents (legalDocument.service.js)
// Closed cases are NOT deleted automatically: the retention period is not decided (U9).
//
// Several servers may run this at the same moment: the conditional UPDATE (closing) and the
// locked appointment with its REMINDED event (reminder) let only one of them act.
const notification = require('./legalNotification.service');
const store = require('./appointment.store');
const { indiaDate, midnightOf, DAY } = require('./appointment.rules');
const { removeDeletedFiles } = require('./legalDocument.service');

const RUN_EVERY_MS = 5 * 60 * 1000;
const FIRST_RUN_MS = 45 * 1000;
const REMIND_BEFORE_MS = 60 * 60 * 1000;
const BATCH = 200;
const UNANSWERED_REASON = 'The advocate did not answer in time';
const SELECT = { id: true, appointmentCode: true, clientId: true, status: true, appointmentAt: true, respondedAt: true, advocate: { select: { userId: true } } };

const tellBoth = async (type, a, deps) => {
  const message = { appointmentCode: a.appointmentCode, startsAt: a.appointmentAt };
  await notification.send(type, { ...message, userId: a.clientId, side: 'CLIENT' }, deps);
  await notification.send(type, { ...message, userId: a.advocate.userId, side: 'ADVOCATE' }, deps);
};

// One row that fails must not stop the others.
const each = async (rows, fn) => {
  let done = 0;
  for (const row of rows) {
    try {
      if (await fn(row)) done += 1;
    } catch (err) {
      console.error(`[legal-jobs] row ${row.id} failed:`, err.errorCode || err.code || err.name);
    }
  }
  return done;
};

const closeUnanswered = async (deps = {}) => {
  const { prisma, now } = store.context(deps);
  const due = await prisma.advocateAppointment.findMany({ where: { status: 'PENDING', appointmentAt: { lte: now } }, select: SELECT, orderBy: [{ appointmentAt: 'asc' }, { id: 'asc' }], take: BATCH });
  return each(due, async (a) => {
    if (!(await store.inTransaction(prisma, (tx) => store.tryAction(tx, a, 'SYSTEM_CLOSE', { now, reason: UNANSWERED_REASON })))) return false;
    await tellBoth('LEGAL_APPOINTMENT_CANCELLED', a, { ...deps, prisma });
    return true;
  });
};

// Confirmed less than an hour before the start: the confirmation itself was the reminder.
const confirmedEarlyEnough = (a) => !a.respondedAt || new Date(a.appointmentAt) - new Date(a.respondedAt) >= REMIND_BEFORE_MS;

const remindUpcoming = async (deps = {}) => {
  const { prisma, now } = store.context(deps);
  const soon = await prisma.advocateAppointment.findMany({
    where: { status: 'CONFIRMED', appointmentAt: { gt: now, lte: new Date(now.getTime() + REMIND_BEFORE_MS) } },
    select: SELECT,
    orderBy: [{ appointmentAt: 'asc' }, { id: 'asc' }],
  });
  return each(soon.filter(confirmedEarlyEnough), async (a) => {
    // The event keeps the time, so a moved appointment gets a new reminder.
    const reason = new Date(a.appointmentAt).toISOString();
    const reminded = (client) => client.advocateAppointmentEvent.count({ where: { appointmentId: a.id, eventType: 'REMINDED', reason } });
    if (await reminded(prisma)) return false;
    const mine = await store.inTransaction(prisma, async (tx) => {
      await tx.$queryRaw`SELECT id FROM advocate_appointments WHERE id = ${a.id} FOR UPDATE`;
      const unchanged = await tx.advocateAppointment.count({ where: { id: a.id, status: 'CONFIRMED', appointmentAt: a.appointmentAt } });
      if (!unchanged || (await reminded(tx))) return false;
      await store.addEvent(tx, a, { eventType: 'REMINDED', role: 'SYSTEM', reason, now });
      return true;
    });
    if (mine) await tellBoth('LEGAL_APPOINTMENT_REMINDER', a, { ...deps, prisma });
    return mine;
  });
};

// Only between 9:00 and 21:00 in India, so nobody is woken up at midnight.
const isDaytime = (now) => {
  const sinceMidnight = now.getTime() - midnightOf(indiaDate(now));
  return sinceMidnight >= DAY * (9 / 24) && sinceMidnight < DAY * (21 / 24);
};
const remindHearings = async (deps = {}) => {
  const { prisma, now } = store.context(deps);
  if (!isDaytime(now)) return 0;
  const today = indiaDate(now);
  const due = await prisma.legalCaseHearing.findMany({
    where: { status: 'SCHEDULED', remindedAt: null, hearingAt: { gt: now, lt: new Date(midnightOf(today) + 2 * DAY) }, legalCase: { status: { in: ['ACTIVE', 'ON_HOLD'] } } },
    select: { id: true, hearingAt: true, legalCase: { select: { caseCode: true, clientId: true, advocate: { select: { userId: true, verificationStatus: true } } } } },
    orderBy: [{ hearingAt: 'asc' }, { id: 'asc' }],
    take: BATCH,
  });
  return each(due, async (h) => {
    // Only one server gets the row; a changed date is not marked.
    const { count } = await prisma.legalCaseHearing.updateMany({ where: { id: h.id, status: 'SCHEDULED', remindedAt: null, hearingAt: h.hearingAt }, data: { remindedAt: now } });
    if (!count) return false;
    const { caseCode, clientId, advocate } = h.legalCase;
    const message = { caseCode, day: indiaDate(h.hearingAt) === today ? 'today' : 'tomorrow' };
    await notification.send('LEGAL_HEARING_REMINDER', { ...message, userId: clientId, side: 'CLIENT' }, { ...deps, prisma });
    if (advocate.verificationStatus === 'APPROVED') await notification.send('LEGAL_HEARING_REMINDER', { ...message, userId: advocate.userId, side: 'ADVOCATE' }, { ...deps, prisma });
    return true;
  });
};

const runOnce = async (deps = {}) => {
  const result = {};
  for (const [name, job] of [['closed', closeUnanswered], ['reminded', remindUpcoming], ['hearings', remindHearings], ['files', removeDeletedFiles]]) {
    try {
      result[name] = await job(deps);
    } catch (err) {
      console.error(`[legal-jobs] ${name} failed:`, err.code || err.name);
    }
  }
  if (Object.values(result).some(Boolean)) console.log(`[legal-jobs] ${Object.entries(result).map(([name, n]) => `${name} ${n}`).join(', ')}`);
  return result;
};

// Returns a function that stops the timer. A run never overlaps the previous one.
const startLegalJobs = () => {
  let timer;
  let stopped = false;
  const plan = (ms) => {
    if (stopped) return;
    timer = setTimeout(async () => {
      await runOnce();
      plan(RUN_EVERY_MS);
    }, ms);
    timer.unref();
  };
  plan(FIRST_RUN_MS);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
};

module.exports = { closeUnanswered, remindUpcoming, remindHearings, runOnce, startLegalJobs };
