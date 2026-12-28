// What an admin can do with a service booking (support cases):
//   cancel        REQUESTED | ACCEPTED | IN_PROGRESS -> CANCELLED (cancelledBy ADMIN)
//   complete      ACCEPTED | IN_PROGRESS -> COMPLETED with the final amount
//                 (the provider forgot to start or finish it in the app)
//   correctAmount COMPLETED stays COMPLETED; only the final amount changes
//   resolveDispute DISPUTED -> COMPLETED, optionally with another final amount (0 allowed)
//   removeReview  deletes an abusive review and recalculates the provider's rating
// A reason is always required; it is stored in the event and shown to both sides. Every
// action uses the same conditional UPDATE as the app, is audited and notifies both sides.
const { getPrisma } = require('../../config/prisma');
const audit = require('../audit.service');
const ApiError = require('../../utils/ApiError');
const { TRANSITIONS, EVENT_TYPES, money } = require('../serviceBooking.rules');
const { correctCashPayment } = require('../commission.service');
const { notifyBooking } = require('../bookingNotification.service');
const { eventData, finalAmountFor, bookingNotFound, invalidTransition, statusChanged, loadReview, forgetLocation, lockBooking, lockProvider } = require('../serviceBooking.service');
const { refreshProviderRating } = require('../bookingFollowUp.service');

const ACTIONS = {
  cancel: {
    ...TRANSITIONS.ADMIN_CANCEL,
    label: 'CANCEL',
    notification: 'CANCELLED_BY_ADMIN',
    auditAction: 'SERVICE_BOOKING_CANCELLED',
    fields: (b, { reason, now }) => ({ status: 'CANCELLED', statusReason: reason, cancelledAt: now, cancelledBy: 'ADMIN' }),
  },
  complete: {
    ...TRANSITIONS.ADMIN_COMPLETE,
    label: 'COMPLETE',
    notification: 'COMPLETED_BY_ADMIN',
    auditAction: 'SERVICE_BOOKING_COMPLETED',
    fields: (b, { reason, finalAmount }) => ({ status: 'COMPLETED', statusReason: reason, finalAmount: finalAmountFor(b, finalAmount) }),
  },
  correctAmount: {
    from: ['COMPLETED'],
    to: 'COMPLETED',
    eventType: EVENT_TYPES.AMOUNT_CORRECTED,
    label: 'CORRECT_AMOUNT',
    notification: 'AMOUNT_CORRECTED',
    auditAction: 'SERVICE_BOOKING_AMOUNT_CORRECTED',
    fields: (b, { finalAmount }) => ({ finalAmount: finalAmountFor(b, finalAmount) }),
    // A typing mistake: the recorded cash payment had the same mistake.
    after: correctCashPayment,
  },
  // A cash payment already recorded stays as it was; money handed back is settled in person.
  resolveDispute: {
    from: ['DISPUTED'],
    to: 'COMPLETED',
    eventType: EVENT_TYPES.DISPUTE_RESOLVED,
    label: 'RESOLVE_DISPUTE',
    notification: 'DISPUTE_RESOLVED',
    auditAction: 'SERVICE_BOOKING_DISPUTE_RESOLVED',
    fields: (b, { reason, finalAmount }) => ({ status: 'COMPLETED', statusReason: reason, ...(finalAmount ? { finalAmount } : {}) }),
  },
};

// admin: { adminUserId }; userId: the admin's own users.id (the event's actor).
const run = async (name, { admin, userId, bookingId, reason, finalAmount, req }, deps = {}) => {
  const action = ACTIONS[name];
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const id = BigInt(bookingId);

  const { before, row } = await prisma.$transaction(async (tx) => {
    const booking = await tx.serviceBooking.findUnique({ where: { id } });
    if (!booking) throw bookingNotFound();
    if (!action.from.includes(booking.status)) throw invalidTransition(booking.status, action.label);
    const updated = await tx.serviceBooking.updateMany({
      where: { id, status: booking.status, finalAmount: booking.finalAmount },
      data: action.fields(booking, { reason, finalAmount, now }),
    });
    if (updated.count !== 1) throw statusChanged();
    const after = await tx.serviceBooking.findUnique({ where: { id } });
    if (action.after) await action.after(tx, after);
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: id,
        eventType: action.eventType,
        fromStatus: booking.status,
        toStatus: action.to,
        actorUserId: BigInt(userId),
        actorRole: 'ADMIN',
        reason,
        metadata: name === 'cancel' ? null : { finalAmountBefore: money(booking.finalAmount), finalAmount: money(after.finalAmount) },
      }),
    });
    return { before: booking, row: after };
  });

  await (deps.audit || audit.tryWriteAuditLog)({
    adminUserId: admin?.adminUserId ?? null,
    action: action.auditAction,
    targetType: 'service_booking',
    targetId: Number(id),
    req,
    metadata: {
      bookingCode: row.bookingCode,
      fromStatus: before.status,
      toStatus: row.status,
      finalAmountBefore: money(before.finalAmount),
      finalAmount: money(row.finalAmount),
      reason,
    },
  });
  await forgetLocation(prisma, row.id);
  await notifyBooking(action.notification, row, { ...deps, prisma, reason });
};

const removeReview = async ({ admin, userId, bookingId, reason, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const id = BigInt(bookingId);
  const booking = await prisma.serviceBooking.findUnique({ where: { id }, select: { id: true, providerId: true, bookingCode: true } });
  if (!booking) throw bookingNotFound();
  const review = await prisma.$transaction(async (tx) => {
    await lockProvider(tx, booking.providerId);
    await lockBooking(tx, id);
    const { status } = await tx.serviceBooking.findUnique({ where: { id } });
    const found = await loadReview(tx, await tx.serviceBookingEvent.findMany({ where: { bookingId: id } }));
    if (!found) throw new ApiError(404, 'This booking has no review', undefined, 'REVIEW_NOT_FOUND');
    await tx.review.delete({ where: { id: found.id } });
    await tx.serviceBookingEvent.create({
      data: eventData({ bookingId: id, eventType: EVENT_TYPES.REVIEW_REMOVED, fromStatus: status, toStatus: status, actorUserId: BigInt(userId), actorRole: 'ADMIN', reason }),
    });
    await refreshProviderRating(tx, booking.providerId, found.targetUserId);
    return found;
  });
  await (deps.audit || audit.tryWriteAuditLog)({
    adminUserId: admin?.adminUserId ?? null,
    action: 'SERVICE_BOOKING_REVIEW_REMOVED',
    targetType: 'service_booking',
    targetId: Number(id),
    req,
    metadata: { bookingCode: booking.bookingCode, rating: review.rating, comment: review.comment, reason },
  });
};

module.exports = {
  resolveDispute: (args, deps) => run('resolveDispute', args, deps),
  removeReview,
  cancel: (args, deps) => run('cancel', args, deps),
  complete: (args, deps) => run('complete', args, deps),
  correctAmount: (args, deps) => run('correctAmount', args, deps),
};
