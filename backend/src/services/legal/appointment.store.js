// Shared by the client, advocate and admin sides of appointments: locks, reading with the
// owner condition, status changes with their history entry, and what each side may see.
//
// LOCK ORDER of every change (design section 6.2):
//   1. the `users` rows of the client and the advocate, lowest id first
//   2. the `advocate_profiles` row
//   3. only then is anything read, so the values are the current ones (REPEATABLE READ takes
//      its picture of the data at the first ordinary read)
// Saving weekly hours or leave takes lock 2, account deletion takes lock 1, and suspending an
// advocate takes both, so none of them can run in the middle of a booking.
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const rules = require('./appointmentStatus.rules');

const ATTEMPTS = 3;

const context = (deps = {}) => ({ prisma: deps.prisma || getPrisma(), now: deps.now ? deps.now() : new Date() });
const appointmentNotFound = () => new ApiError(404, 'Appointment not found', undefined, 'APPOINTMENT_NOT_FOUND');

// ---- Transactions -----------------------------------------------------------------------------
const errorText = (err) => `${err.code} ${err.message} ${JSON.stringify(err.meta ?? '', (k, v) => (typeof v === 'bigint' ? String(v) : v))}`;
const isDeadlock = (err) => err.code === 'P2034' || (err.code === 'P2010' && /\b1213\b|deadlock/i.test(errorText(err)));
// Waited too long for a lock, or for a free connection.
const isBusy = (err) => err.code === 'P2028' || (err.code === 'P2010' && /\b1205\b|lock wait timeout/i.test(errorText(err)));

// A deadlock undoes the whole transaction, so it is safe to run it again.
const inTransaction = async (prisma, fn) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(fn);
    } catch (err) {
      if (isDeadlock(err) && attempt < ATTEMPTS) continue;
      if (isDeadlock(err) || isBusy(err)) throw new ApiError(503, 'The service is busy. Please try again.', undefined, 'TRY_AGAIN');
      throw err;
    }
  }
};

const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const lockParties = async (tx, { userIds, advocateId }) => {
  for (const id of [...new Set(userIds)].sort(byId)) await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM advocate_profiles WHERE id = ${advocateId} FOR UPDATE`;
};

// ---- Reading ----------------------------------------------------------------------------------
// Each side has its own SELECT: what a side may not see is never read for it.
const TIMES = { appointmentAt: true, endsAt: true, respondedAt: true, cancelledAt: true, completedAt: true, createdAt: true };
const COMMON = { id: true, appointmentCode: true, advocateId: true, clientId: true, consultationType: true, consultationChannel: true, status: true, cancelledBy: true, ...TIMES };
const LAST_RESCHEDULE = { where: { eventType: { in: rules.RESCHEDULE_EVENTS } }, orderBy: { id: 'desc' }, take: 1, select: { eventType: true, reason: true, createdAt: true } };
const SHARED = {
  ...COMMON,
  fee: true,
  currency: true,
  clientNote: true,
  statusReason: true,
  practiceArea: { select: { id: true, name: true } },
  events: LAST_RESCHEDULE,
};
const CONSULTATION = { meetingUrl: true, joiningNote: true, addressSnapshot: true, sharedSummary: true, nextSteps: true, sharedAt: true };
const CLIENT_SELECT = {
  ...SHARED,
  advocate: { select: { userId: true, user: { select: { publicId: true, fullName: true, avatarUrl: true } } } },
  consultation: { select: CONSULTATION }, // without the advocate's private note
};
const ADVOCATE_SELECT = {
  ...SHARED,
  advocate: { select: { userId: true, verificationStatus: true, officeAddress: true } },
  client: { select: { fullName: true, phone: true } },
  consultation: { select: { ...CONSULTATION, privateNote: true } },
};
// Admins see time and status only: no note, meeting details, summary, practice area or reason.
const ADMIN_SELECT = {
  ...COMMON,
  advocate: { select: { userId: true, user: { select: { publicId: true, fullName: true } } } },
  client: { select: { publicId: true, fullName: true } },
  consultation: { select: { id: true } }, // only whether it exists
};

const find = async (client, where, select) => {
  const row = await client.advocateAppointment.findFirst({ where, select });
  if (!row) throw appointmentNotFound();
  return row;
};

// Runs fn(tx, appointment) with the locks held and the appointment read after them.
// where: always contains the owner condition of the caller's side.
const change = async (prisma, where, select, fn) => {
  const before = await find(prisma, where, { id: true, clientId: true, advocateId: true, advocate: { select: { userId: true } } });
  return inTransaction(prisma, async (tx) => {
    await lockParties(tx, { userIds: [before.clientId, before.advocate.userId], advocateId: before.advocateId });
    return fn(tx, await find(tx, where, select));
  });
};

// ---- Changing ---------------------------------------------------------------------------------
const addEvent = (tx, appointment, { eventType, role, actorUserId = null, reason = null, now, from = appointment.status, to = appointment.status }) =>
  tx.advocateAppointmentEvent.create({
    data: {
      appointmentId: appointment.id,
      eventType,
      fromStatus: from,
      toStatus: to,
      actorUserId: actorUserId === null ? null : BigInt(actorUserId),
      actorRole: role,
      reason,
      createdAt: now,
    },
  });

// The condition on the old status and time is a second protection besides the locks.
// Returns false when the appointment was changed in the meantime.
const tryAction = async (tx, appointment, action, { now, actorUserId = null, reason = null }) => {
  const { role, to, event } = rules.assertCanDo(action, appointment, now);
  const answered = role === 'ADVOCATE' && appointment.status === 'PENDING' ? { respondedAt: now } : {};
  const closed = to === 'CANCELLED' ? { activeSlotAt: null, cancelledAt: now, cancelledBy: role, statusReason: reason } : {};
  const done = to === 'COMPLETED' ? { completedAt: now } : {};
  const { count } = await tx.advocateAppointment.updateMany({
    where: { id: appointment.id, status: appointment.status, appointmentAt: appointment.appointmentAt },
    data: { status: to, ...answered, ...closed, ...done },
  });
  if (count !== 1) return false;
  await addEvent(tx, appointment, { eventType: event, role, actorUserId, reason, now, to });
  return true;
};
const changedMeanwhile = () => new ApiError(409, 'The appointment was changed just now. Refresh and try again.', undefined, 'APPOINTMENT_CHANGED');
const doAction = async (...args) => {
  if (!(await tryAction(...args))) throw changedMeanwhile();
};

// ---- Views ------------------------------------------------------------------------------------
const iso = (d) => (d ? new Date(d).toISOString() : null);

const baseView = (a) => ({
  appointmentCode: a.appointmentCode,
  status: a.status,
  // A request that the advocate refused: only an accepted appointment has a consultation row.
  rejected: a.status === 'CANCELLED' && a.cancelledBy === 'ADVOCATE' && !a.consultation,
  cancelledBy: a.cancelledBy,
  startsAt: iso(a.appointmentAt),
  endsAt: iso(a.endsAt),
  timeZone: 'Asia/Kolkata',
  consultationType: rules.modeOf(a),
  requestedAt: iso(a.createdAt),
  respondedAt: iso(a.respondedAt),
  cancelledAt: iso(a.cancelledAt),
  completedAt: iso(a.completedAt),
});

const sharedView = (a, now) => ({
  ...baseView(a),
  practiceArea: a.practiceArea ? { id: Number(a.practiceArea.id), name: a.practiceArea.name } : null,
  fee: Number(a.fee).toFixed(2),
  currency: a.currency,
  clientNote: a.clientNote,
  statusReason: a.statusReason,
  rescheduleRequest: rules.openReschedule(a, a.events[0], now),
});

const clientView = (a, now) => {
  const c = a.consultation;
  const shown = c && ['CONFIRMED', 'COMPLETED'].includes(a.status);
  const view = sharedView(a, now);
  const open = rules.canDo('CLIENT_CANCEL', a, now);
  return {
    ...view,
    advocate: { publicId: a.advocate.user.publicId, fullName: a.advocate.user.fullName, avatarUrl: a.advocate.user.avatarUrl },
    paymentNote: 'Pay the advocate directly.',
    canCancel: open,
    canRequestReschedule: open && a.status === 'CONFIRMED' && !view.rescheduleRequest,
    consultation: shown
      ? {
          meetingUrl: a.status === 'CONFIRMED' ? c.meetingUrl : null,
          joiningNote: a.status === 'CONFIRMED' ? c.joiningNote : null,
          address: c.addressSnapshot,
          sharedSummary: c.sharedAt ? c.sharedSummary : null,
          nextSteps: c.sharedAt ? c.nextSteps : null,
          sharedAt: iso(c.sharedAt),
        }
      : null,
  };
};

const ADVOCATE_ACTIONS = { CONFIRM: 'CONFIRM', REJECT: 'REJECT', ADVOCATE_CANCEL: 'CANCEL', COMPLETE: 'COMPLETE', NO_SHOW: 'NO_SHOW' };
const advocateView = (a, now) => {
  const c = a.consultation;
  return {
    ...sharedView(a, now),
    // The phone number only after the advocate has accepted, and not after a cancellation.
    client: { fullName: a.client.fullName, phone: ['CONFIRMED', 'COMPLETED', 'NO_SHOW'].includes(a.status) ? a.client.phone : null },
    availableActions: Object.keys(ADVOCATE_ACTIONS).filter((k) => rules.canDo(k, a, now)).map((k) => ADVOCATE_ACTIONS[k]),
    consultation: c && {
      meetingUrl: c.meetingUrl,
      joiningNote: c.joiningNote,
      address: c.addressSnapshot,
      sharedSummary: c.sharedSummary,
      nextSteps: c.nextSteps,
      sharedAt: iso(c.sharedAt),
      privateNote: c.privateNote,
    },
  };
};

const adminView = (a) => ({
  ...baseView(a),
  advocate: { publicId: a.advocate.user.publicId, fullName: a.advocate.user.fullName },
  client: { publicId: a.client.publicId, fullName: a.client.fullName },
});

// Everything that happened, oldest first. Reminders are not shown.
// forAdmin: the reasons written by the client or the advocate are left out.
const loadHistory = async (client, appointmentId, { forAdmin = false } = {}) => {
  const rows = await client.advocateAppointmentEvent.findMany({
    where: { appointmentId, eventType: { not: 'REMINDED' } },
    select: { eventType: true, toStatus: true, actorRole: true, reason: true, createdAt: true },
    orderBy: { id: 'asc' },
  });
  return rows.map((e) => {
    const period = rules.RESCHEDULE_EVENTS.includes(e.eventType) ? rules.readPeriod(e.reason) : null;
    const reason = period ? period.reason : e.reason;
    return {
      event: e.eventType,
      status: e.toStatus,
      by: e.actorRole,
      at: iso(e.createdAt),
      reason: forAdmin && !['ADMIN', 'SYSTEM'].includes(e.actorRole) ? null : reason,
      // The time asked for, or for RESCHEDULED the time before.
      ...(period ? { period: { startsAt: period.startsAt, endsAt: period.endsAt } } : {}),
    };
  });
};

// ---- Lists ------------------------------------------------------------------------------------
const ACTIVE = ['PENDING', 'CONFIRMED'];
const listWhere = ({ view, status }, now) => ({
  ...(status ? { status } : {}),
  ...(view === 'UPCOMING' ? { AND: [{ status: { in: ACTIVE } }, { endsAt: { gt: now } }] } : {}),
  ...(view === 'HISTORY' ? { OR: [{ status: { notIn: ACTIVE } }, { endsAt: { lte: now } }] } : {}),
});
const list = async (prisma, { where, select, view, page, pageSize }) => {
  const direction = view === 'UPCOMING' ? 'asc' : 'desc';
  const [rows, total] = await Promise.all([
    prisma.advocateAppointment.findMany({ where, select, orderBy: [{ appointmentAt: direction }, { id: direction }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.advocateAppointment.count({ where }),
  ]);
  return { rows, pagination: { page, pageSize, total } };
};

module.exports = {
  CLIENT_SELECT,
  ADVOCATE_SELECT,
  ADMIN_SELECT,
  context,
  inTransaction,
  lockParties,
  find,
  change,
  addEvent,
  tryAction,
  doAction,
  changedMeanwhile,
  clientView,
  advocateView,
  adminView,
  loadHistory,
  listWhere,
  list,
};
