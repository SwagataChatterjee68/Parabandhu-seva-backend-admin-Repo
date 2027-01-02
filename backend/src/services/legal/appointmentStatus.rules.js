// Statuses of an appointment, who may change them, and when (design section 6.1).
// Pure functions, no database.
//
//   PENDING -> CONFIRMED -> COMPLETED | NO_SHOW
//   PENDING | CONFIRMED -> CANCELLED   (a rejection is a CANCELLED request, event REJECTED)
//
// Every change to CANCELLED also clears active_slot_at, so the slot is free at once.
//
// Rescheduling does not change the status. The client's request is an event; the appointment
// keeps its time and its slot until the advocate accepts. The `reason` column of these events
// starts with the period, "<start>/<end>", followed by the text of the client.
const ApiError = require('../../utils/ApiError');

const MAX_RESCHEDULE_REQUESTS = 3; // per appointment
const MAX_RESCHEDULE_REASON = 400; // the period needs the rest of the 500 characters

// when: compared with the start of the appointment.
const ACTIONS = {
  CONFIRM: { role: 'ADVOCATE', from: ['PENDING'], to: 'CONFIRMED', when: 'BEFORE', event: 'CONFIRMED' },
  REJECT: { role: 'ADVOCATE', from: ['PENDING'], to: 'CANCELLED', when: 'BEFORE', event: 'REJECTED' },
  ADVOCATE_CANCEL: { role: 'ADVOCATE', from: ['CONFIRMED'], to: 'CANCELLED', when: 'BEFORE', event: 'CANCELLED' },
  CLIENT_CANCEL: { role: 'CLIENT', from: ['PENDING', 'CONFIRMED'], to: 'CANCELLED', when: 'BEFORE', event: 'CANCELLED' },
  ADMIN_CANCEL: { role: 'ADMIN', from: ['PENDING', 'CONFIRMED'], to: 'CANCELLED', event: 'CANCELLED' },
  SYSTEM_CLOSE: { role: 'SYSTEM', from: ['PENDING'], to: 'CANCELLED', when: 'AFTER', event: 'CANCELLED' },
  COMPLETE: { role: 'ADVOCATE', from: ['CONFIRMED'], to: 'COMPLETED', when: 'AFTER', event: 'COMPLETED' },
  NO_SHOW: { role: 'ADVOCATE', from: ['CONFIRMED'], to: 'NO_SHOW', when: 'AFTER', event: 'NO_SHOW' },
};

const hasStarted = (appointment, now) => new Date(now) >= new Date(appointment.appointmentAt);
const wrongTime = (rule, appointment, now) => (rule.when === 'BEFORE' ? hasStarted(appointment, now) : rule.when === 'AFTER' && !hasStarted(appointment, now));
const canDo = (action, appointment, now) => ACTIONS[action].from.includes(appointment.status) && !wrongTime(ACTIONS[action], appointment, now);

const notStarted = () => new ApiError(409, 'This can be done only after the appointment has started', undefined, 'APPOINTMENT_NOT_STARTED');
const started = () => new ApiError(409, 'The appointment time has already started', undefined, 'APPOINTMENT_STARTED');
const invalidTransition = (status) => new ApiError(409, `This is not possible: the appointment is ${status}`, { status }, 'INVALID_TRANSITION');

const assertCanDo = (action, appointment, now) => {
  const rule = ACTIONS[action];
  if (!rule.from.includes(appointment.status)) throw invalidTransition(appointment.status);
  if (wrongTime(rule, appointment, now)) throw rule.when === 'BEFORE' ? started() : notStarted();
  return rule;
};

// ---- Consultation types -----------------------------------------------------------------------
// The app uses three types. The database keeps two (IN_PERSON, ONLINE) plus a channel.
const MODES = {
  IN_PERSON: { consultationType: 'IN_PERSON', consultationChannel: 'OFFICE' },
  ONLINE: { consultationType: 'ONLINE', consultationChannel: 'EXTERNAL_LINK' },
  PHONE: { consultationType: 'ONLINE', consultationChannel: 'PHONE' },
};
const modeOf = (a) => (a.consultationChannel === 'PHONE' ? 'PHONE' : a.consultationType);

// What the client must know before the meeting: a link, or how the call will be made.
const assertMeetingDetails = (mode, { meetingUrl, joiningNote }) => {
  const refuse = (field, message) => {
    throw new ApiError(400, 'Validation failed', [{ field, message }], 'VALIDATION_ERROR');
  };
  if (mode === 'ONLINE' && !meetingUrl) refuse('meetingUrl', 'An online appointment needs a meeting link');
  if (mode !== 'ONLINE' && meetingUrl) refuse('meetingUrl', 'Only an online appointment has a meeting link');
  if (mode === 'PHONE' && !joiningNote) refuse('joiningNote', 'Write who will call, and on which number');
};

// ---- Rescheduling -----------------------------------------------------------------------------
const RESCHEDULE_EVENTS = ['RESCHEDULE_REQUESTED', 'RESCHEDULE_WITHDRAWN', 'RESCHEDULE_REJECTED', 'RESCHEDULED'];

const writePeriod = ({ startsAt, endsAt }, text = '') => `${new Date(startsAt).toISOString()}/${new Date(endsAt).toISOString()} ${text || ''}`.trim();
const PERIOD = /^(\d{4}-\d\d-\d\dT[\d:.]+Z)\/(\d{4}-\d\d-\d\dT[\d:.]+Z)(?: ([\s\S]*))?$/;
const readPeriod = (reason) => {
  const found = PERIOD.exec(reason || '');
  return found && { startsAt: found[1], endsAt: found[2], reason: found[3] || null };
};

// The request that waits for the advocate, or null. lastEvent: the newest RESCHEDULE_EVENTS row.
const openReschedule = (appointment, lastEvent, now) => {
  if (appointment.status !== 'CONFIRMED' || hasStarted(appointment, now) || lastEvent?.eventType !== 'RESCHEDULE_REQUESTED') return null;
  const period = readPeriod(lastEvent.reason);
  return period && new Date(period.startsAt) > new Date(now) ? { ...period, requestedAt: new Date(lastEvent.createdAt).toISOString() } : null;
};

module.exports = {
  MAX_RESCHEDULE_REQUESTS,
  MAX_RESCHEDULE_REASON,
  ACTIONS,
  MODES,
  RESCHEDULE_EVENTS,
  hasStarted,
  canDo,
  assertCanDo,
  invalidTransition,
  started,
  modeOf,
  assertMeetingDetails,
  writePeriod,
  readPeriod,
  openReschedule,
};
