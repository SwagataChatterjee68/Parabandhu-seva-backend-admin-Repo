// What happens after the work is done:
//   markCashReceived  provider: the customer paid the final amount in cash (table `payments`,
//                     gateway CASH, one row per booking)
//   createReview      customer: one rating (1-5) with an optional comment per booking
//   openDispute       customer: COMPLETED -> DISPUTED, once, within 72 hours; an admin
//                     settles it (admin/bookingActions.service.js)
//   cashSummary       provider: totals received and still to collect
//   listProviderReviews  reviews of one provider, for the app
//
// `reviews` has no booking column: the BOOKING_REVIEWED event links a booking to its review
// (metadata.reviewId). The booking row is locked first, so there is never a second one.
// Locks are taken before any other read of a transaction, always provider then booking.
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { getProviderProfile } = require('./providerListing.service');
const { notifyBooking } = require('./bookingNotification.service');
const { recordCommission } = require('./commission.service');
const rules = require('./serviceBooking.rules');
const { eventData, bookingNotFound, invalidTransition, statusChanged, customerDetail, providerDetail, lockBooking, lockProvider } = require('./serviceBooking.service');

const { EVENT_TYPES, CASH_PAYMENT } = rules;

const clock = (deps) => (deps.now ? deps.now() : new Date());

// ---- Cash -------------------------------------------------------------------------
const markCashReceived = async ({ userId, bookingId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = clock(deps);
  const profile = await getProviderProfile(prisma, userId);
  const own = { id: BigInt(bookingId), providerId: profile.id };
  if (!(await prisma.serviceBooking.findFirst({ where: own }))) throw bookingNotFound();

  const { row, alreadyReceived } = await prisma.$transaction(async (tx) => {
    await lockBooking(tx, own.id);
    const booking = await tx.serviceBooking.findFirst({ where: own });
    if (!rules.PAYABLE_STATUSES.includes(booking.status)) throw invalidTransition(booking.status, 'CASH_RECEIVED');
    if (await tx.payment.findFirst({ where: { ...CASH_PAYMENT, referenceId: booking.id } })) return { row: booking, alreadyReceived: true };
    if (!(Number(booking.finalAmount) > 0)) throw new ApiError(409, 'There is nothing to pay for this booking', undefined, 'NOTHING_TO_PAY');
    const payment = await tx.payment.create({
      data: {
        ...CASH_PAYMENT,
        referenceId: booking.id,
        paymentCode: `CASH-${booking.bookingCode}`,
        userId: booking.customerId,
        amount: booking.finalAmount,
        currency: booking.currency,
        status: 'SUCCESS',
        idempotencyKey: `service-booking-cash-${booking.id}`,
        paidAt: now,
      },
    });
    await recordCommission(tx, { payment, payeeUserId: BigInt(userId) });
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: booking.id,
        eventType: EVENT_TYPES.CASH_RECEIVED,
        fromStatus: booking.status,
        toStatus: booking.status,
        actorUserId: BigInt(userId),
        actorRole: 'SERVICE_PROVIDER',
        metadata: { amount: rules.money(booking.finalAmount) },
      }),
    });
    return { row: booking, alreadyReceived: false };
  });
  if (!alreadyReceived) await notifyBooking('CASH_RECEIVED', row, { ...deps, prisma });
  return { booking: await providerDetail(prisma, row, { now }), alreadyReceived };
};

const cashSummary = async ({ userId, query = {} }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  const from = query.scheduledFrom ?? new Date('2000-01-01T00:00:00Z');
  const to = query.scheduledTo ?? new Date('2100-01-01T00:00:00Z');
  const rows = await prisma.$queryRaw`
    SELECT IF(p.id IS NULL, 0, 1) AS paid, COUNT(*) AS bookings, SUM(COALESCE(p.amount, b.final_amount)) AS amount
      FROM service_bookings b
      LEFT JOIN payments p ON p.purpose = 'SERVICE_BOOKING' AND p.reference_id = b.id AND p.gateway = 'CASH' AND p.status = 'SUCCESS'
     WHERE b.provider_id = ${profile.id} AND b.status IN ('COMPLETED', 'DISPUTED')
       AND (p.id IS NOT NULL OR b.final_amount > 0)
       AND b.scheduled_at BETWEEN ${from} AND ${to}
     GROUP BY IF(p.id IS NULL, 0, 1)`;
  const part = (paid) => {
    const r = rows.find((x) => Number(x.paid) === paid);
    return { bookings: Number(r?.bookings ?? 0), amount: rules.money(r?.amount ?? 0) };
  };
  return { currency: 'INR', received: part(1), pending: part(0) };
};

// ---- Reviews ----------------------------------------------------------------------
// provider_profiles.average_rating / rating_count (discovery sorts by them).
const refreshProviderRating = async (tx, providerId, providerUserId) => {
  const r = await tx.review.aggregate({ where: { targetUserId: providerUserId, serviceId: { not: null } }, _avg: { rating: true }, _count: { _all: true } });
  await tx.providerProfile.update({
    where: { id: providerId },
    data: { averageRating: Number(r._avg.rating ?? 0).toFixed(2), ratingCount: r._count._all },
  });
};

const createReview = async ({ userId, bookingId, rating, comment = null }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = clock(deps);
  const own = { id: BigInt(bookingId), customerId: BigInt(userId) };
  const found = await prisma.serviceBooking.findFirst({ where: own });
  if (!found) throw bookingNotFound();
  const provider = await prisma.providerProfile.findUnique({ where: { id: found.providerId }, select: { userId: true } });

  const row = await prisma.$transaction(async (tx) => {
    await lockProvider(tx, found.providerId);
    await lockBooking(tx, own.id);
    const booking = await tx.serviceBooking.findFirst({ where: own });
    if (booking.status !== 'COMPLETED') throw invalidTransition(booking.status, 'REVIEW');
    if (await tx.serviceBookingEvent.findFirst({ where: { bookingId: own.id, eventType: EVENT_TYPES.REVIEWED } })) {
      throw new ApiError(409, 'You have already reviewed this booking', undefined, 'REVIEW_EXISTS');
    }
    const review = await tx.review.create({
      data: { reviewerUserId: own.customerId, targetUserId: provider.userId, serviceId: booking.serviceId, rating, comment },
    });
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: own.id,
        eventType: EVENT_TYPES.REVIEWED,
        fromStatus: booking.status,
        toStatus: booking.status,
        actorUserId: own.customerId,
        actorRole: 'CUSTOMER',
        metadata: { reviewId: Number(review.id) },
      }),
    });
    await refreshProviderRating(tx, booking.providerId, provider.userId);
    return booking;
  });
  await notifyBooking('REVIEWED', row, { ...deps, prisma });
  return customerDetail(prisma, row, { now, settings: await rules.loadBookingSettings({ ...deps, prisma }) });
};

const firstName = (name) => (name ? String(name).trim().split(/\s+/)[0] : null);

const listProviderReviews = async ({ publicId, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const user = await prisma.user.findUnique({
    where: { publicId },
    select: { id: true, status: true, deletedAt: true, providerProfile: { select: { verificationStatus: true, averageRating: true, ratingCount: true } } },
  });
  const profile = user?.providerProfile;
  if (!profile || user.status !== 'ACTIVE' || user.deletedAt || profile.verificationStatus !== 'APPROVED') {
    throw new ApiError(404, 'Provider not found', undefined, 'PROVIDER_NOT_FOUND');
  }
  const where = { targetUserId: user.id, serviceId: { not: null } };
  const [rows, total] = await Promise.all([
    prisma.review.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: { id: true, rating: true, comment: true, createdAt: true, reviewerUser: { select: { fullName: true, deletedAt: true } } },
    }),
    prisma.review.count({ where }),
  ]);
  return {
    items: rows.map((r) => ({
      id: Number(r.id),
      rating: r.rating,
      comment: r.comment ?? null,
      // First name only; none for a deleted account.
      reviewerName: r.reviewerUser.deletedAt ? null : firstName(r.reviewerUser.fullName),
      createdAt: r.createdAt,
    })),
    summary: { average: profile.ratingCount ? Number(profile.averageRating) : null, count: profile.ratingCount },
    pagination: { page, pageSize, total },
  };
};

// The customer's own reviews with the booking each one belongs to, newest first. The link
// is the BOOKING_REVIEWED event; a review that was removed is left out.
const listOwnReviews = async ({ userId, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const where = { reviewerUserId: BigInt(userId), serviceId: { not: null } };
  const [reviews, total] = await Promise.all([
    prisma.review.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.review.count({ where }),
  ]);
  const events = reviews.length
    ? await prisma.serviceBookingEvent.findMany({
        where: { eventType: EVENT_TYPES.REVIEWED, booking: { customerId: BigInt(userId) } },
        select: { metadata: true, booking: { select: { id: true, bookingCode: true, scheduledAt: true, serviceSnapshot: true } } },
      })
    : [];
  const bookings = new Map(events.map((e) => [rules.parseJson(e.metadata)?.reviewId, e.booking]));
  return {
    items: reviews.map((r) => ({ id: Number(r.id), ...rules.reviewView(r), booking: rules.reviewedBookingView(bookings.get(Number(r.id))) })),
    pagination: { page, pageSize, total },
  };
};

// ---- Complaint --------------------------------------------------------------------
const openDispute = async ({ userId, bookingId, reason }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = clock(deps);
  const own = { id: BigInt(bookingId), customerId: BigInt(userId) };
  const row = await prisma.$transaction(async (tx) => {
    await lockBooking(tx, own.id);
    const booking = await tx.serviceBooking.findFirst({ where: own });
    if (!booking) throw bookingNotFound();
    if (booking.status !== 'COMPLETED') throw invalidTransition(booking.status, 'DISPUTE');
    const events = await tx.serviceBookingEvent.findMany({ where: { bookingId: own.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    if (!rules.canDispute(booking, events, now)) {
      throw new ApiError(
        409,
        `A complaint can be made once, within ${rules.DISPUTE_WINDOW_HOURS} hours after the work was completed`,
        undefined,
        'DISPUTE_NOT_ALLOWED'
      );
    }
    const updated = await tx.serviceBooking.updateMany({ where: { ...own, status: 'COMPLETED' }, data: { status: 'DISPUTED', statusReason: reason } });
    if (updated.count !== 1) throw statusChanged();
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: own.id,
        eventType: EVENT_TYPES.DISPUTED,
        fromStatus: 'COMPLETED',
        toStatus: 'DISPUTED',
        actorUserId: own.customerId,
        actorRole: 'CUSTOMER',
        reason,
      }),
    });
    return tx.serviceBooking.findFirst({ where: own });
  });
  await notifyBooking('DISPUTED', row, { ...deps, prisma });
  return customerDetail(prisma, row, { now, settings: await rules.loadBookingSettings({ ...deps, prisma }) });
};

module.exports = { markCashReceived, cashSummary, createReview, listProviderReviews, listOwnReviews, openDispute, refreshProviderRating };
