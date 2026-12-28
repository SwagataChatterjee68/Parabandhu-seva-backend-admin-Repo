// Tells the other side (both sides after an admin action) about a booking change: one in-app notification (/api/notifications)
// plus a push to that user's devices. Best effort: runs after the change is committed and
// never throws, so a notification problem cannot undo or fail a booking action.
// Chat messages (pushOnly) get the push but no /api/notifications entry.
// Texts can show on a lock screen: no address, phone number or customer name in them.
const { getPrisma } = require('../config/prisma');
const { NOTIFICATION_TYPES, notify } = require('./notification.service');
const push = require('./push.service');
const { parseJson } = require('./serviceBooking.rules');

const ANDROID_CHANNEL = 'bookings';

const when = (d) =>
  new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const quoted = (row, deps) => `${row.currency || 'INR'} ${Number(deps.quoteAmount).toFixed(2)}`;
const amount = (row) => `${row.currency || 'INR'} ${Number(row.finalAmount).toFixed(2)}`;
const withReason = (text, row) => (row.statusReason ? `${text} Reason: ${row.statusReason}` : text);

// kind -> who is told (no `to`: both sides), and the text. s = service name, t = booking time (IST).
const KINDS = {
  REQUESTED: { to: 'PROVIDER', title: 'New booking request', body: (s, t) => `${s} on ${t}. Accept or reject it in the app.` },
  ACCEPTED: { to: 'CUSTOMER', title: 'Booking accepted', body: (s, t) => `Your ${s} booking on ${t} was accepted.` },
  REJECTED: { to: 'CUSTOMER', title: 'Booking not accepted', body: (s, t, row) => withReason(`The provider could not take your ${s} booking on ${t}.`, row) },
  ON_THE_WAY: { to: 'CUSTOMER', title: 'Provider on the way', body: (s) => `The provider is on the way for your ${s} booking. See the location in the app.` },
  STARTED: { to: 'CUSTOMER', title: 'Work started', body: (s) => `The provider has started your ${s} service.` },
  COMPLETED: {
    to: 'CUSTOMER',
    title: 'Work completed',
    body: (s, t, row) =>
      Number(row.finalAmount) > 0
        ? `Your ${s} service is complete. Amount to pay in cash: ${amount(row)}.`
        : `Your ${s} service is complete.`,
  },
  CANCELLED_BY_PROVIDER: { to: 'CUSTOMER', title: 'Booking cancelled by provider', body: (s, t, row) => withReason(`Your ${s} booking on ${t} was cancelled.`, row) },
  CANCELLED_BY_ADMIN: { title: 'Booking cancelled by support', body: (s, t, row) => withReason(`The ${s} booking on ${t} was cancelled.`, row) },
  COMPLETED_BY_ADMIN: { title: 'Booking completed by support', body: (s, t, row) => withReason(`The ${s} booking on ${t} was marked complete. Final amount: ${amount(row)}.`, row) },
  AMOUNT_CORRECTED: { title: 'Final amount corrected', body: (s, t, row, deps) => `The final amount of the ${s} booking on ${t} is now ${amount(row)}.${deps.reason ? ` Reason: ${deps.reason}` : ''}` },
  RESCHEDULED: { to: 'PROVIDER', title: 'Booking time changed', body: (s, t) => `The customer moved the ${s} booking to ${t}. Accept or reject the new time in the app.` },
  QUOTE_SENT: { to: 'CUSTOMER', title: 'Price for your booking', body: (s, t, row, deps) => `The provider offers ${quoted(row, deps)} for your ${s} booking. Accept or refuse it in the app.` },
  QUOTE_ACCEPTED: { to: 'PROVIDER', title: 'Price accepted', body: (s, t, row, deps) => `The customer accepted ${quoted(row, deps)} for the ${s} booking on ${t}.` },
  QUOTE_REJECTED: { to: 'PROVIDER', title: 'Price refused', body: (s, t, row, deps) => `The customer refused ${quoted(row, deps)} for the ${s} booking on ${t}. You can send a new price.` },
  CASH_RECEIVED: { to: 'CUSTOMER', title: 'Payment received', body: (s, t, row) => `The provider confirmed ${amount(row)} in cash for your ${s} service.` },
  REVIEWED: { to: 'PROVIDER', title: 'New review', body: (s) => `A customer reviewed your ${s} service.` },
  DISPUTED: { to: 'PROVIDER', title: 'Customer complaint', body: (s, t, row) => withReason(`The customer reported a problem with the ${s} booking on ${t}. Support will look into it.`, row) },
  DISPUTE_RESOLVED: { title: 'Complaint settled', body: (s, t, row) => withReason(`Support settled the complaint about the ${s} booking on ${t}. Final amount: ${amount(row)}.`, row) },
  UNANSWERED: { title: 'Booking request closed', body: (s, t) => `The ${s} request for ${t} was not answered in time, so it was closed.` },
  REMINDER: { title: 'Booking reminder', body: (s, t) => `Your ${s} booking is on ${t}.` },
  MESSAGE: { pushOnly: true, title: 'New message', body: (s) => `You have a new message about your ${s} booking.` }, // deps.to
  CANCELLED_BY_CUSTOMER: { to: 'PROVIDER', title: 'Booking cancelled by customer', body: (s, t, row) => withReason(`The ${s} booking on ${t} was cancelled.`, row) },
};

const notifyBooking = async (kind, row, deps = {}) => {
  try {
    const prisma = deps.prisma || getPrisma();
    const { to = deps.to, title, body, pushOnly } = KINDS[kind];
    const service = parseJson(row.serviceSnapshot)?.catalog?.name || 'service';
    const type = pushOnly ? `BOOKING_${kind}` : NOTIFICATION_TYPES[`BOOKING_${kind}`];
    const text = body(service, when(row.scheduledAt), row, deps);
    for (const recipient of to ? [to] : ['CUSTOMER', 'PROVIDER']) {
      let userId = row.customerId;
      if (recipient === 'PROVIDER') {
        const profile = await prisma.providerProfile.findUnique({ where: { id: row.providerId }, select: { userId: true } });
        userId = profile.userId;
      }
      const message = {
        userId,
        title,
        body: text,
        data: { bookingId: Number(row.id), bookingCode: row.bookingCode, status: row.status, recipient },
      };
      if (!pushOnly) await notify(prisma, { ...message, type });
      // Not awaited: the API answer does not wait for Firebase. sendToUser never rejects.
      (deps.pushToUser || push.sendToUser)({ ...message, data: { type, ...message.data }, channelId: ANDROID_CHANNEL }, { prisma });
    }
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error('[notifications] booking notification failed:', err.code || err.name);
  }
};

module.exports = { ANDROID_CHANNEL, notifyBooking };
