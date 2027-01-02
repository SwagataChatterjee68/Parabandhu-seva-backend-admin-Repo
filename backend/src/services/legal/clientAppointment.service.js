// The client's side of appointments: book, view, cancel, ask for another time
// (design sections 6 and 10.4).
//
// Booking and asking for another time need the booking switch (legalSettings.store.js), which
// is OFF by default. Viewing and cancelling always work, so existing appointments stay usable
// when the switch is turned off.
const ApiError = require('../../utils/ApiError');
const settingsStore = require('./legalSettings.store');
const directory = require('./advocateDirectory.service');
const availability = require('./advocateAvailability.service');
const notification = require('./legalNotification.service');
const store = require('./appointment.store');
const rules = require('./appointmentStatus.rules');
const { newCode } = require('./legalCode');

const MAX_REQUESTS_PER_DAY = 10; // booking and cancelling again and again would flood advocates
const DAY = 24 * 60 * 60 * 1000;

const slotUnavailable = () => new ApiError(409, 'This time is no longer available. Please choose another.', undefined, 'SLOT_UNAVAILABLE');
const owned = (userId, code) => ({ appointmentCode: code, clientId: BigInt(userId) });

const withHistory = async (client, row, now) => ({ appointment: { ...store.clientView(row, now), history: await store.loadHistory(client, row.id) } });
const readOwn = async (client, where, now) => withHistory(client, await store.find(client, where, store.CLIENT_SELECT), now);

// ---- Booking (L-06) -----------------------------------------------------------------------------
const sameRequest = (row, { advocateId, data }) =>
  row.advocateId === advocateId &&
  new Date(row.appointmentAt).getTime() === data.appointmentAt.getTime() &&
  rules.modeOf(row) === data.consultationType &&
  (row.practiceAreaId === null ? null : Number(row.practiceAreaId)) === (data.practiceAreaId ?? null) &&
  row.clientNote === (data.clientNote ?? null);

const assertWithinLimits = async (tx, clientId, settings, now) => {
  const waiting = await tx.advocateAppointment.count({ where: { clientId, status: 'PENDING', appointmentAt: { gt: now } } });
  const today = await tx.advocateAppointment.count({ where: { clientId, createdAt: { gt: new Date(now.getTime() - DAY) } } });
  if (waiting >= settings.maxPendingAppointments || today >= MAX_REQUESTS_PER_DAY) {
    throw new ApiError(409, 'You have too many appointment requests. Please wait for an answer first.', { maxPending: settings.maxPendingAppointments }, 'APPOINTMENT_LIMIT');
  }
};

const assertClientIsFree = async (tx, clientId, slot, exceptId) => {
  const clash = await availability.activeAppointments(tx, { clientId, ...(exceptId ? { id: { not: exceptId } } : {}) }, new Date(slot.startsAt).getTime(), new Date(slot.endsAt).getTime());
  if (clash.length) throw new ApiError(409, 'You already have an appointment at this time', { appointmentCode: clash[0].appointmentCode }, 'CLIENT_TIME_CONFLICT');
};

const book = async ({ userId, data }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const settings = await settingsStore.assertFeatureOpen('booking', { ...deps, prisma });
  if (data.isAdult !== true) throw new ApiError(403, 'You must be 18 or older to book', undefined, 'ADULT_REQUIRED');
  if (data.consentVersion !== settings.consentVersion) {
    throw new ApiError(409, 'The terms have changed. Please read and accept the current terms.', { consentVersion: settings.consentVersion }, 'CONSENT_OUTDATED');
  }
  const clientId = BigInt(userId);
  const { id: advocateId, userId: advocateUserId } = await directory.findListed(prisma, data.advocatePublicId);
  if (advocateUserId === clientId) throw new ApiError(403, 'You cannot book yourself', undefined, 'SELF_BOOKING');

  const findRepeated = async (client) => {
    const row = await client.advocateAppointment.findFirst({
      where: { clientId, idempotencyKey: data.idempotencyKey },
      select: { ...store.CLIENT_SELECT, practiceAreaId: true },
    });
    if (row && !sameRequest(row, { advocateId, data })) {
      throw new ApiError(409, 'This idempotencyKey was already used for another request', undefined, 'IDEMPOTENCY_KEY_REUSED');
    }
    return row && { ...(await withHistory(client, row, now)), repeated: true };
  };

  let result;
  try {
    result = await store.inTransaction(prisma, async (tx) => {
      await store.lockParties(tx, { userIds: [clientId, advocateUserId], advocateId });
      const repeated = await findRepeated(tx);
      if (repeated) return repeated;

      const client = await tx.user.findUnique({ where: { id: clientId }, select: { status: true, deletedAt: true } });
      if (!client || client.status !== 'ACTIVE' || client.deletedAt) throw new ApiError(401, 'This account is not active', undefined, 'ACCOUNT_INACTIVE');
      const advocate = await directory.findListed(tx, data.advocatePublicId); // still approved?
      if (!advocate.acceptingAppointments) throw new ApiError(409, 'This advocate does not accept appointments at the moment', undefined, 'ADVOCATE_NOT_ACCEPTING');
      directory.assertOffers(advocate, data.consultationType);
      if (data.practiceAreaId && !advocate.practiceAreas.some((x) => Number(x.practiceArea.id) === data.practiceAreaId)) {
        throw new ApiError(400, 'This advocate does not work in this practice area', [{ field: 'practiceAreaId', message: 'Choose one of the practice areas of this advocate' }], 'PRACTICE_AREA_UNAVAILABLE');
      }
      await assertWithinLimits(tx, clientId, settings, now);
      const slot = await availability.findFreeSlot(tx, advocateId, data.appointmentAt, { now, settings });
      if (!slot) throw slotUnavailable();
      await assertClientIsFree(tx, clientId, slot);

      const startsAt = new Date(slot.startsAt);
      const row = await tx.advocateAppointment.create({
        data: {
          appointmentCode: newCode('LA'),
          advocateId,
          clientId,
          appointmentAt: startsAt,
          endsAt: new Date(slot.endsAt),
          activeSlotAt: startsAt,
          ...rules.MODES[data.consultationType],
          practiceAreaId: data.practiceAreaId ? BigInt(data.practiceAreaId) : null,
          fee: advocate.consultationFee, // never from the app
          currency: 'INR',
          status: 'PENDING',
          clientNote: data.clientNote ?? null,
          idempotencyKey: data.idempotencyKey,
          consentVersion: settings.consentVersion,
          consentedAt: now,
          createdAt: now,
        },
        select: { id: true, status: true },
      });
      await store.addEvent(tx, row, { eventType: 'CREATED', role: 'CLIENT', actorUserId: userId, now, from: null });
      return { ...(await readOwn(tx, { id: row.id, clientId }, now)), repeated: false };
    });
  } catch (err) {
    if (err.code !== 'P2002') throw err;
    // The unique key of the database refused it: the slot was taken, or this request was sent twice.
    result = await findRepeated(prisma);
    if (!result) throw slotUnavailable();
  }
  if (!result.repeated) await notification.send('LEGAL_APPOINTMENT_REQUESTED', { userId: advocateUserId, appointmentCode: result.appointment.appointmentCode, side: 'ADVOCATE' }, { ...deps, prisma });
  return result;
};

// ---- Viewing (L-07, L-08) ------------------------------------------------------------------------
const list = async ({ userId, status, view, page, pageSize }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const where = { clientId: BigInt(userId), ...store.listWhere({ view, status }, now) };
  const { rows, pagination } = await store.list(prisma, { where, select: store.CLIENT_SELECT, view, page, pageSize });
  return { items: rows.map((r) => store.clientView(r, now)), pagination };
};
const get = async ({ userId, code }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  return readOwn(prisma, owned(userId, code), now);
};

// ---- Cancelling (L-09) ---------------------------------------------------------------------------
const cancel = async ({ userId, code, reason }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const where = owned(userId, code);
  const { advocateUserId, ...result } = await store.change(prisma, where, store.CLIENT_SELECT, async (tx, a) => {
    await store.doAction(tx, a, 'CLIENT_CANCEL', { now, actorUserId: userId, reason: reason ?? null });
    return { ...(await readOwn(tx, where, now)), advocateUserId: a.advocate.userId };
  });
  // Both sides: the client has a record of it, too.
  for (const to of [{ userId: advocateUserId, side: 'ADVOCATE' }, { userId, side: 'CLIENT' }]) {
    await notification.send('LEGAL_APPOINTMENT_CANCELLED', { ...to, appointmentCode: code }, { ...deps, prisma });
  }
  return result;
};

// ---- Asking for another time ---------------------------------------------------------------------
// The new time is not reserved: it is checked now and again when the advocate accepts.
const requestReschedule = async ({ userId, code, appointmentAt, reason }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const settings = await settingsStore.assertFeatureOpen('booking', { ...deps, prisma });
  const where = owned(userId, code);
  const { advocateUserId, ...result } = await store.change(prisma, where, store.CLIENT_SELECT, async (tx, a) => {
    if (a.status !== 'CONFIRMED') throw rules.invalidTransition(a.status);
    if (rules.hasStarted(a, now)) throw rules.started();
    const open = rules.openReschedule(a, a.events[0], now);
    // The same request sent twice.
    if (open && new Date(open.startsAt).getTime() === appointmentAt.getTime()) return readOwn(tx, where, now);
    if (open) throw new ApiError(409, 'You have already asked for another time. Withdraw that request first.', undefined, 'RESCHEDULE_PENDING');
    const asked = await tx.advocateAppointmentEvent.count({ where: { appointmentId: a.id, eventType: 'RESCHEDULE_REQUESTED' } });
    if (asked >= rules.MAX_RESCHEDULE_REQUESTS) throw new ApiError(409, 'This appointment cannot be moved again', undefined, 'RESCHEDULE_LIMIT');
    if (new Date(a.appointmentAt).getTime() === appointmentAt.getTime()) throw slotUnavailable();
    const slot = await availability.findFreeSlot(tx, a.advocateId, appointmentAt, { now, settings, exceptId: a.id });
    if (!slot) throw slotUnavailable();
    await assertClientIsFree(tx, a.clientId, slot, a.id);
    await store.addEvent(tx, a, { eventType: 'RESCHEDULE_REQUESTED', role: 'CLIENT', actorUserId: userId, reason: rules.writePeriod(slot, reason), now });
    return { ...(await readOwn(tx, where, now)), advocateUserId: a.advocate.userId };
  });
  if (advocateUserId) await notification.send('LEGAL_RESCHEDULE_REQUESTED', { userId: advocateUserId, appointmentCode: code, side: 'ADVOCATE' }, { ...deps, prisma });
  return result;
};

const withdrawReschedule = async ({ userId, code }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const where = owned(userId, code);
  return store.change(prisma, where, store.CLIENT_SELECT, async (tx, a) => {
    if (!rules.openReschedule(a, a.events[0], now)) throw new ApiError(409, 'There is no open request for another time', undefined, 'NO_RESCHEDULE_REQUEST');
    await store.addEvent(tx, a, { eventType: 'RESCHEDULE_WITHDRAWN', role: 'CLIENT', actorUserId: userId, now });
    return readOwn(tx, where, now);
  });
};

module.exports = { book, list, get, cancel, requestReschedule, withdrawReschedule, assertClientIsFree, slotUnavailable };
