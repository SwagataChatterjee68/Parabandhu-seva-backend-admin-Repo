// Notifications of the Legal module. They can appear on a lock screen, so the text never
// contains names, practice areas, case titles or reasons, and the data holds only the type
// and, for an appointment or a case, its code and the side of the receiver (CLIENT or
// ADVOCATE), or the code of a complaint. Best effort: never breaks the action.
const { getPrisma } = require('../../config/prisma');
const config = require('../../config/env');
const { NOTIFICATION_TYPES, notify } = require('../notification.service');
const push = require('../push.service');

const indiaTime = (time) => new Date(time).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });

const TEXTS = {
  LEGAL_PROFILE_DECISION: { title: 'Application update', body: 'Your application has an update' },
  LEGAL_DOCUMENT_REVIEWED: { title: 'Application update', body: 'Your application has an update' },
  LEGAL_APPOINTMENT_REQUESTED: { title: 'New request', body: 'New appointment request' },
  LEGAL_APPOINTMENT_CONFIRMED: { title: 'Appointment confirmed', body: 'Your appointment is confirmed' },
  LEGAL_APPOINTMENT_REJECTED: { title: 'Appointment update', body: 'Your appointment request was not accepted. Open the app for details.' },
  LEGAL_APPOINTMENT_CANCELLED: { title: 'Appointment cancelled', body: 'An appointment was cancelled. Open the app for details.' },
  LEGAL_APPOINTMENT_UPDATED: { title: 'Appointment update', body: 'Appointment details changed' },
  LEGAL_APPOINTMENT_REMINDER: { title: 'Appointment reminder', body: ({ startsAt }) => `You have an appointment at ${indiaTime(startsAt)}` },
  LEGAL_RESCHEDULE_REQUESTED: { title: 'Appointment update', body: 'Another time was requested for an appointment' },
  LEGAL_APPOINTMENT_RESCHEDULED: { title: 'Appointment update', body: 'Your appointment has a new time. Open the app for details.' },
  LEGAL_RESCHEDULE_REJECTED: { title: 'Appointment update', body: 'The new time was not accepted. Your appointment stays as it was.' },
  LEGAL_SUMMARY_SHARED: { title: 'New update', body: 'You have a new update in the app' },
  LEGAL_APPOINTMENT_NO_SHOW: { title: 'Appointment update', body: 'An appointment was marked as missed. Open the app for details.' },
  LEGAL_CASE_PROPOSED: { title: 'New update', body: 'You have a new update in the app' },
  LEGAL_CASE_UPDATED: { title: 'New update', body: 'You have a new update in the app' },
  LEGAL_HEARING_REMINDER: { title: 'Reminder', body: ({ day }) => `You have a reminder for ${day}` },
  LEGAL_DOCUMENT_ADDED: { title: 'New update', body: 'A new document was added' },
  LEGAL_COMPLAINT_UPDATED: { title: 'New update', body: 'Your complaint has an update' },
};

const send = async (type, { userId, appointmentCode, caseCode, complaintCode, side, startsAt, day }, deps = {}) => {
  try {
    const prisma = deps.prisma || getPrisma();
    const { title, body } = TEXTS[type];
    const message = {
      userId,
      title,
      body: typeof body === 'function' ? body({ startsAt, day }) : body,
      data: { type: NOTIFICATION_TYPES[type], ...(appointmentCode ? { appointmentCode, side } : {}), ...(caseCode ? { caseCode, side } : {}), ...(complaintCode ? { complaintCode } : {}) },
    };
    await notify(prisma, { ...message, type: NOTIFICATION_TYPES[type] });
    // Not awaited; sendToUser never rejects. 'bookings' is the app's existing channel.
    (deps.pushToUser || push.sendToUser)({ ...message, channelId: 'bookings' }, { prisma });
  } catch (err) {
    if (!config.isTest) console.error(`[legal] notification not sent: ${err.code || err.name}`);
  }
};

module.exports = { send };
