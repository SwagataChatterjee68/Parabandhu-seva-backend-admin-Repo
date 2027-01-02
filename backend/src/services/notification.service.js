// In-app notifications (`notifications`) for app users.
//
//   notify / notifyMany - best effort: a failure is logged and never breaks the action
//                         that caused it (an application, an approval, ...).
//   list / markRead / markAllRead - the signed-in user's own notifications (/api/notifications).
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');

/** Notification types: Local Jobs, service bookings and Legal Services. */
const NOTIFICATION_TYPES = {
  JOB_APPLICATION_RECEIVED: 'JOB_APPLICATION_RECEIVED', // to the poster: someone applied
  JOB_APPLICATION_STATUS: 'JOB_APPLICATION_STATUS', // to the applicant: shortlisted / interview / selected / rejected
  JOB_APPLICATION_WITHDRAWN: 'JOB_APPLICATION_WITHDRAWN', // to the poster
  JOB_APPROVED: 'JOB_APPROVED', // to the poster: admin published the job
  JOB_REJECTED: 'JOB_REJECTED', // to the poster: admin rejected the job
  JOB_CLOSED: 'JOB_CLOSED', // to the poster: admin closed the job
  JOB_ALERT_MATCH: 'JOB_ALERT_MATCH', // to a job seeker: a new job matches an alert
  // Service bookings (bookingNotification.service.js)
  BOOKING_REQUESTED: 'BOOKING_REQUESTED', // to the provider
  BOOKING_ACCEPTED: 'BOOKING_ACCEPTED', // to the customer
  BOOKING_REJECTED: 'BOOKING_REJECTED', // to the customer
  BOOKING_ON_THE_WAY: 'BOOKING_ON_THE_WAY', // to the customer
  BOOKING_STARTED: 'BOOKING_STARTED', // to the customer
  BOOKING_COMPLETED: 'BOOKING_COMPLETED', // to the customer
  BOOKING_CANCELLED_BY_PROVIDER: 'BOOKING_CANCELLED_BY_PROVIDER', // to the customer
  BOOKING_CANCELLED_BY_CUSTOMER: 'BOOKING_CANCELLED_BY_CUSTOMER', // to the provider
  BOOKING_CANCELLED_BY_ADMIN: 'BOOKING_CANCELLED_BY_ADMIN', // to both
  BOOKING_COMPLETED_BY_ADMIN: 'BOOKING_COMPLETED_BY_ADMIN', // to both
  BOOKING_AMOUNT_CORRECTED: 'BOOKING_AMOUNT_CORRECTED', // to both
  BOOKING_RESCHEDULED: 'BOOKING_RESCHEDULED', // to the provider
  BOOKING_QUOTE_SENT: 'BOOKING_QUOTE_SENT', // to the customer
  BOOKING_QUOTE_ACCEPTED: 'BOOKING_QUOTE_ACCEPTED', // to the provider
  BOOKING_QUOTE_REJECTED: 'BOOKING_QUOTE_REJECTED', // to the provider
  BOOKING_CASH_RECEIVED: 'BOOKING_CASH_RECEIVED', // to the customer
  BOOKING_REVIEWED: 'BOOKING_REVIEWED', // to the provider
  BOOKING_DISPUTED: 'BOOKING_DISPUTED', // to the provider
  BOOKING_DISPUTE_RESOLVED: 'BOOKING_DISPUTE_RESOLVED', // to both
  BOOKING_UNANSWERED: 'BOOKING_UNANSWERED', // to both: closed, the provider did not answer
  BOOKING_REMINDER: 'BOOKING_REMINDER', // to both, within the hour before the start
  // Provider documents (upload.service.js)
  PROVIDER_DOCUMENT_APPROVED: 'PROVIDER_DOCUMENT_APPROVED', // to the provider
  PROVIDER_DOCUMENT_REJECTED: 'PROVIDER_DOCUMENT_REJECTED', // to the provider
  // Legal Services (legal/legalNotification.service.js)
  LEGAL_PROFILE_DECISION: 'LEGAL_PROFILE_DECISION', // to the advocate: application decided or corrected
  LEGAL_DOCUMENT_REVIEWED: 'LEGAL_DOCUMENT_REVIEWED', // to the advocate: verification document decided
  LEGAL_APPOINTMENT_REQUESTED: 'LEGAL_APPOINTMENT_REQUESTED', // to the advocate
  LEGAL_APPOINTMENT_CONFIRMED: 'LEGAL_APPOINTMENT_CONFIRMED', // to the client
  LEGAL_APPOINTMENT_REJECTED: 'LEGAL_APPOINTMENT_REJECTED', // to the client
  LEGAL_APPOINTMENT_CANCELLED: 'LEGAL_APPOINTMENT_CANCELLED', // to the other side, or to both
  LEGAL_APPOINTMENT_UPDATED: 'LEGAL_APPOINTMENT_UPDATED', // to the client: link or note changed
  LEGAL_APPOINTMENT_REMINDER: 'LEGAL_APPOINTMENT_REMINDER', // to both, within the hour before the start
  LEGAL_RESCHEDULE_REQUESTED: 'LEGAL_RESCHEDULE_REQUESTED', // to the advocate
  LEGAL_APPOINTMENT_RESCHEDULED: 'LEGAL_APPOINTMENT_RESCHEDULED', // to the client: new time accepted
  LEGAL_RESCHEDULE_REJECTED: 'LEGAL_RESCHEDULE_REJECTED', // to the client: the old time stays
  LEGAL_SUMMARY_SHARED: 'LEGAL_SUMMARY_SHARED', // to the client
  LEGAL_APPOINTMENT_NO_SHOW: 'LEGAL_APPOINTMENT_NO_SHOW', // to the client
  LEGAL_CASE_PROPOSED: 'LEGAL_CASE_PROPOSED', // to the client
  LEGAL_CASE_UPDATED: 'LEGAL_CASE_UPDATED', // to the other side: status, details, hearing or shared note
  LEGAL_HEARING_REMINDER: 'LEGAL_HEARING_REMINDER', // to both, the day before
  LEGAL_DOCUMENT_ADDED: 'LEGAL_DOCUMENT_ADDED', // to the other side, shared documents only
  LEGAL_COMPLAINT_UPDATED: 'LEGAL_COMPLAINT_UPDATED', // to the client who complained
};

const toRow = ({ userId, type, title, body, data }) => ({
  userId: BigInt(userId),
  notificationType: type,
  title: String(title).slice(0, 180),
  body: String(body),
  data: data ? JSON.stringify(data) : null,
});

const logFailure = (err) => {
  if (process.env.NODE_ENV !== 'test') console.error('[notifications] could not save notification:', err.message);
};

const notify = async (prisma, entry) => {
  try {
    await prisma.notification.create({ data: toRow(entry) });
    return true;
  } catch (err) {
    logFailure(err);
    return false;
  }
};

const notifyMany = async (prisma, entries) => {
  if (!entries.length) return 0;
  try {
    const r = await prisma.notification.createMany({ data: entries.map(toRow) });
    return r.count;
  } catch (err) {
    logFailure(err);
    return 0;
  }
};

const parseData = (text) => {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const toDto = (r) => ({
  id: Number(r.id),
  type: r.notificationType,
  title: r.title,
  body: r.body,
  data: parseData(r.data),
  isRead: Boolean(r.readAt),
  readAt: r.readAt ?? null,
  createdAt: r.createdAt,
});

const list = async ({ userId, unread, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const mine = { userId: BigInt(userId) };
  const where = unread ? { ...mine, readAt: null } : mine;
  const [rows, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.notification.count({ where }),
    prisma.notification.count({ where: { ...mine, readAt: null } }),
  ]);
  return { items: rows.map(toDto), unreadCount, pagination: { page, pageSize, total } };
};

const markRead = async ({ userId, notificationId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.notification.findFirst({ where: { id: BigInt(notificationId), userId: BigInt(userId) } });
  if (!row) throw new ApiError(404, 'Notification not found', undefined, 'NOTIFICATION_NOT_FOUND');
  if (row.readAt) return toDto(row);
  const updated = await prisma.notification.update({ where: { id: row.id }, data: { readAt: new Date() } });
  return toDto(updated);
};

const markAllRead = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const r = await prisma.notification.updateMany({ where: { userId: BigInt(userId), readAt: null }, data: { readAt: new Date() } });
  return { updated: r.count };
};

module.exports = { NOTIFICATION_TYPES, notify, notifyMany, list, markRead, markAllRead, toDto };
