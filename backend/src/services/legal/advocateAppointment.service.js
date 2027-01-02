// The advocate's side of appointments: requests, accept or reject, cancel, complete, other
// times, and the consultation details (design sections 6, 7 and 10.4).
//
// The routes need the ADVOCATE role. After taking the locks the profile is checked again, so
// a suspension that happens at the same moment wins.
// The app does not hold or record any consultation: it only stores the link or the note.
const ApiError = require('../../utils/ApiError');
const availability = require('./advocateAvailability.service');
const notification = require('./legalNotification.service');
const store = require('./appointment.store');
const rules = require('./appointmentStatus.rules');
const { assertClientIsFree, slotUnavailable } = require('./clientAppointment.service');

const owned = (userId, code) => ({ appointmentCode: code, advocate: { userId: BigInt(userId) } });
const readOwn = async (client, where, now) => {
  const row = await store.find(client, where, store.ADVOCATE_SELECT);
  return { appointment: { ...store.advocateView(row, now), history: await store.loadHistory(client, row.id) } };
};

const list = async ({ userId, status, view, page, pageSize }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const where = { advocate: { userId: BigInt(userId) }, ...store.listWhere({ view, status }, now) };
  const { rows, pagination } = await store.list(prisma, { where, select: store.ADVOCATE_SELECT, view, page, pageSize });
  return { items: rows.map((r) => store.advocateView(r, now)), pagination };
};
const get = async ({ userId, code }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  return readOwn(prisma, owned(userId, code), now);
};

// work(tx, appointment, now) changes something and returns the notification type, or null.
const changeOwn = async ({ userId, code }, deps, work) => {
  const { prisma, now } = store.context(deps);
  const where = owned(userId, code);
  const { type, clientId, view } = await store.change(prisma, where, store.ADVOCATE_SELECT, async (tx, a) => {
    if (a.advocate.verificationStatus !== 'APPROVED') throw new ApiError(403, 'This role is suspended. Please contact support.', undefined, 'ROLE_SUSPENDED');
    return { type: await work(tx, a, now), clientId: a.clientId, view: await readOwn(tx, where, now) };
  });
  if (type) await notification.send(type, { userId: clientId, appointmentCode: code, side: 'CLIENT' }, { ...deps, prisma });
  // A cancellation is told to both sides.
  if (type === 'LEGAL_APPOINTMENT_CANCELLED') await notification.send(type, { userId, appointmentCode: code, side: 'ADVOCATE' }, { ...deps, prisma });
  return view;
};

// ---- Accept and reject (L-18) ---------------------------------------------------------------------
const confirm = ({ userId, code, meetingUrl = null, joiningNote = null }, deps = {}) =>
  changeOwn({ userId, code }, deps, async (tx, a, now) => {
    const mode = rules.modeOf(a);
    rules.assertCanDo('CONFIRM', a, now);
    rules.assertMeetingDetails(mode, { meetingUrl, joiningNote });
    if (mode === 'IN_PERSON' && !a.advocate.officeAddress) throw new ApiError(409, 'Please add your office address first', { missing: ['OFFICE_ADDRESS'] }, 'PROFILE_INCOMPLETE');
    await store.doAction(tx, a, 'CONFIRM', { now, actorUserId: userId });
    await tx.advocateConsultation.create({
      data: { appointmentId: a.id, meetingUrl, joiningNote, addressSnapshot: mode === 'IN_PERSON' ? a.advocate.officeAddress : null, createdAt: now, updatedAt: now },
    });
    return 'LEGAL_APPOINTMENT_CONFIRMED';
  });

const reject = ({ userId, code, reason }, deps = {}) =>
  changeOwn({ userId, code }, deps, async (tx, a, now) => {
    await store.doAction(tx, a, 'REJECT', { now, actorUserId: userId, reason });
    return 'LEGAL_APPOINTMENT_REJECTED';
  });

// ---- Cancel, complete, no-show (L-19) ---------------------------------------------------------------
const STATUS_ACTIONS = {
  CANCEL: { action: 'ADVOCATE_CANCEL', type: 'LEGAL_APPOINTMENT_CANCELLED' },
  COMPLETE: { action: 'COMPLETE', type: null },
  NO_SHOW: { action: 'NO_SHOW', type: 'LEGAL_APPOINTMENT_NO_SHOW' },
};
const setStatus = ({ userId, code, action, reason = null }, deps = {}) =>
  changeOwn({ userId, code }, deps, async (tx, a, now) => {
    const { action: rule, type } = STATUS_ACTIONS[action];
    await store.doAction(tx, a, rule, { now, actorUserId: userId, reason });
    return type;
  });

// ---- The client asked for another time --------------------------------------------------------------
const decideReschedule = ({ userId, code, decision, reason = null }, deps = {}) =>
  changeOwn({ userId, code }, deps, async (tx, a, now) => {
    const request = rules.openReschedule(a, a.events[0], now);
    if (!request) throw new ApiError(409, 'There is no open request for another time', undefined, 'NO_RESCHEDULE_REQUEST');
    if (decision === 'REJECT') {
      await store.addEvent(tx, a, { eventType: 'RESCHEDULE_REJECTED', role: 'ADVOCATE', actorUserId: userId, reason, now });
      return 'LEGAL_RESCHEDULE_REJECTED';
    }
    // Everything is checked again: the time may have been booked, or be leave by now. The
    // notice and advance limits were checked when the client asked.
    const slot = await availability.findFreeSlot(tx, a.advocateId, new Date(request.startsAt), { now, exceptId: a.id });
    if (!slot || slot.endsAt !== request.endsAt) throw slotUnavailable();
    await assertClientIsFree(tx, a.clientId, slot, a.id);
    const startsAt = new Date(slot.startsAt);
    try {
      const { count } = await tx.advocateAppointment.updateMany({
        where: { id: a.id, status: 'CONFIRMED', appointmentAt: a.appointmentAt },
        data: { appointmentAt: startsAt, endsAt: new Date(slot.endsAt), activeSlotAt: startsAt, respondedAt: now },
      });
      if (count !== 1) throw store.changedMeanwhile();
    } catch (err) {
      if (err.code === 'P2002') throw slotUnavailable();
      throw err;
    }
    const previous = rules.writePeriod({ startsAt: a.appointmentAt, endsAt: a.endsAt });
    await store.addEvent(tx, a, { eventType: 'RESCHEDULED', role: 'ADVOCATE', actorUserId: userId, reason: previous, now });
    return 'LEGAL_APPOINTMENT_RESCHEDULED';
  });

// ---- Consultation details (L-20, L-21) ---------------------------------------------------------------
const MEETING_FIELDS = ['meetingUrl', 'joiningNote'];
const SUMMARY_FIELDS = ['sharedSummary', 'nextSteps'];

const saveConsultation = ({ userId, code, data }, deps = {}) =>
  changeOwn({ userId, code }, deps, async (tx, a, now) => {
    if (!a.consultation || !['CONFIRMED', 'COMPLETED'].includes(a.status)) throw rules.invalidTransition(a.status);
    const changed = Object.keys(data).filter((k) => data[k] !== undefined && data[k] !== a.consultation[k]);
    if (!changed.length) return null;
    const meetingChanged = changed.some((k) => MEETING_FIELDS.includes(k));
    if (meetingChanged) {
      if (a.status !== 'CONFIRMED') throw rules.invalidTransition(a.status);
      rules.assertMeetingDetails(rules.modeOf(a), { ...a.consultation, ...data });
    }
    // A changed summary is a draft again until it is shared again.
    const draftAgain = changed.some((k) => SUMMARY_FIELDS.includes(k)) ? { sharedAt: null } : {};
    await tx.advocateConsultation.update({ where: { appointmentId: a.id }, data: { ...Object.fromEntries(changed.map((k) => [k, data[k]])), ...draftAgain, updatedAt: now } });
    if (!meetingChanged) return null;
    await store.addEvent(tx, a, { eventType: 'DETAILS_UPDATED', role: 'ADVOCATE', actorUserId: userId, now });
    return 'LEGAL_APPOINTMENT_UPDATED';
  });

const shareSummary = ({ userId, code }, deps = {}) =>
  changeOwn({ userId, code }, deps, async (tx, a, now) => {
    if (a.status !== 'COMPLETED') throw rules.invalidTransition(a.status);
    if (a.consultation.sharedAt) return null; // already shared: nothing changes
    if (!a.consultation.sharedSummary && !a.consultation.nextSteps) throw new ApiError(409, 'Write a summary or the next steps first', undefined, 'NOTHING_TO_SHARE');
    await tx.advocateConsultation.update({ where: { appointmentId: a.id }, data: { sharedAt: now, updatedAt: now } });
    return 'LEGAL_SUMMARY_SHARED';
  });

module.exports = { list, get, confirm, reject, setStatus, decideReschedule, saveConsultation, shareSummary };
