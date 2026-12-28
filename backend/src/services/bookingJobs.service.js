// Booking work that no request triggers, run by a timer in server.js:
//   closeUnanswered  REQUESTED and the booked time has passed -> CANCELLED (cancelledBy SYSTEM)
//   remindUpcoming   ACCEPTED and starting within the next hour -> one reminder to both sides
//
// Several servers may run this at the same moment: the conditional UPDATE (closing) and the
// locked booking row with its BOOKING_REMINDED event (reminder) let only one of them act.
const { getPrisma } = require('../config/prisma');
const { EVENT_TYPES, TRANSITIONS, parseJson } = require('./serviceBooking.rules');
const { eventData, lockBooking } = require('./serviceBooking.service');
const { notifyBooking } = require('./bookingNotification.service');

const RUN_EVERY_MS = 5 * 60 * 1000;
const FIRST_RUN_MS = 30 * 1000;
const REMIND_BEFORE_MS = 60 * 60 * 1000;
const BATCH = 200;
const UNANSWERED_REASON = 'The provider did not answer in time';

const context = (deps) => ({ prisma: deps.prisma || getPrisma(), now: deps.now ? deps.now() : new Date() });

// One booking that fails must not stop the others.
const each = async (rows, fn) => {
  let done = 0;
  for (const row of rows) {
    try {
      if (await fn(row)) done += 1;
    } catch (err) {
      console.error(`[booking-jobs] booking ${row.id} failed:`, err.code || err.message);
    }
  }
  return done;
};

const closeUnanswered = async (deps = {}) => {
  const { prisma, now } = context(deps);
  const { from, to, actorRole, eventType } = TRANSITIONS.SYSTEM_CANCEL;
  const due = await prisma.serviceBooking.findMany({
    where: { status: { in: from }, scheduledAt: { lte: now } },
    orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
    take: BATCH,
  });
  return each(due, async (booking) => {
    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.serviceBooking.updateMany({
        where: { id: booking.id, status: booking.status, scheduledAt: booking.scheduledAt },
        data: { status: to, statusReason: UNANSWERED_REASON, cancelledAt: now, cancelledBy: 'SYSTEM' },
      });
      if (updated.count !== 1) return null; // answered, moved or closed in the meantime
      await tx.serviceBookingEvent.create({
        data: eventData({ bookingId: booking.id, eventType, fromStatus: booking.status, toStatus: to, actorUserId: null, actorRole, reason: UNANSWERED_REASON }),
      });
      return tx.serviceBooking.findFirst({ where: { id: booking.id } });
    });
    if (!row) return false;
    await notifyBooking('UNANSWERED', row, { ...deps, prisma });
    return true;
  });
};

// A booking moved to another time and accepted again gets a new reminder.
const remindedFor = (events, scheduledAt) =>
  events.some((e) => parseJson(e.metadata)?.scheduledAt === new Date(scheduledAt).toISOString());

// Accepted less than an hour before the start: the acceptance itself was the reminder.
const acceptedEarlyEnough = (b) => !b.respondedAt || new Date(b.scheduledAt) - new Date(b.respondedAt) >= REMIND_BEFORE_MS;

const remindUpcoming = async (deps = {}) => {
  const { prisma, now } = context(deps);
  const soon = (
    await prisma.serviceBooking.findMany({
      where: { status: 'ACCEPTED', scheduledAt: { gt: now, lte: new Date(now.getTime() + REMIND_BEFORE_MS) } },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
    })
  ).filter(acceptedEarlyEnough);
  if (!soon.length) return 0;
  const reminders = (db, ids) => db.serviceBookingEvent.findMany({ where: { bookingId: { in: ids }, eventType: EVENT_TYPES.REMINDED } });
  const sent = await reminders(prisma, soon.map((b) => b.id));
  const due = soon.filter((b) => !remindedFor(sent.filter((e) => e.bookingId === b.id), b.scheduledAt));
  return each(due, async (booking) => {
    const row = await prisma.$transaction(async (tx) => {
      await lockBooking(tx, booking.id);
      const fresh = await tx.serviceBooking.findFirst({ where: { id: booking.id, status: 'ACCEPTED', scheduledAt: booking.scheduledAt } });
      if (!fresh || remindedFor(await reminders(tx, [booking.id]), booking.scheduledAt)) return null;
      await tx.serviceBookingEvent.create({
        data: eventData({
          bookingId: booking.id,
          eventType: EVENT_TYPES.REMINDED,
          fromStatus: 'ACCEPTED',
          toStatus: 'ACCEPTED',
          actorUserId: null,
          actorRole: 'SYSTEM',
          metadata: { scheduledAt: new Date(booking.scheduledAt).toISOString() },
        }),
      });
      return fresh;
    });
    if (!row) return false;
    await notifyBooking('REMINDER', row, { ...deps, prisma });
    return true;
  });
};

const runOnce = async (deps = {}) => {
  const result = {};
  for (const [name, job] of [['closed', closeUnanswered], ['reminded', remindUpcoming]]) {
    try {
      result[name] = await job(deps);
    } catch (err) {
      console.error(`[booking-jobs] ${name} failed:`, err.code || err.message);
    }
  }
  if (result.closed || result.reminded) console.log(`[booking-jobs] closed ${result.closed ?? 0}, reminded ${result.reminded ?? 0}`);
  return result;
};

// Returns a function that stops the timer. A run never overlaps the previous one.
const startBookingJobs = () => {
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

module.exports = { closeUnanswered, remindUpcoming, runOnce, startBookingJobs };
