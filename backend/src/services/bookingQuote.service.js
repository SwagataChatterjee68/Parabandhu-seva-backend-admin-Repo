// Quotes for QUOTE-priced bookings (table service_quotes): the provider names a price, the
// customer accepts or refuses it.
//
//   * Possible while the booking is ACCEPTED or IN_PROGRESS (the provider may first have to
//     look at the job). A new quote withdraws the one still waiting.
//   * Accepting writes service_bookings.quoted_amount; an earlier accepted quote is replaced.
//   * The provider can complete the booking only with an accepted quote, for at most that
//     amount (serviceBooking.service.js). More work means a new quote.
// The booking row is locked first, so a decision never races with a new quote.
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { getProviderProfile } = require('./providerListing.service');
const { notifyBooking } = require('./bookingNotification.service');
const rules = require('./serviceBooking.rules');
const { eventData, bookingNotFound, invalidTransition, statusChanged, customerDetail, providerDetail, lockBooking } = require('./serviceBooking.service');

const { EVENT_TYPES, QUOTABLE_STATUSES } = rules;

const loadLocked = async (tx, where, action) => {
  await lockBooking(tx, where.id);
  const booking = await tx.serviceBooking.findFirst({ where });
  if (!booking) throw bookingNotFound();
  if (booking.pricingModel !== 'QUOTE') throw new ApiError(409, 'This booking has a listed price; no quote is needed', undefined, 'NOT_QUOTE_BOOKING');
  if (!QUOTABLE_STATUSES.includes(booking.status)) throw invalidTransition(booking.status, action);
  return booking;
};

const sendQuote = async ({ userId, bookingId, amount, details = null }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const profile = await getProviderProfile(prisma, userId);
  const row = await prisma.$transaction(async (tx) => {
    const booking = await loadLocked(tx, { id: BigInt(bookingId), providerId: profile.id }, 'QUOTE');
    await tx.serviceQuote.updateMany({ where: { bookingId: booking.id, status: 'PENDING' }, data: { status: 'WITHDRAWN' } });
    const quote = await tx.serviceQuote.create({ data: { bookingId: booking.id, providerId: profile.id, amount, details, status: 'PENDING' } });
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: booking.id,
        eventType: EVENT_TYPES.QUOTE_SENT,
        fromStatus: booking.status,
        toStatus: booking.status,
        actorUserId: BigInt(userId),
        actorRole: 'SERVICE_PROVIDER',
        metadata: { quoteId: Number(quote.id), amount },
      }),
    });
    return booking;
  });
  await notifyBooking('QUOTE_SENT', row, { ...deps, prisma, quoteAmount: amount });
  return providerDetail(prisma, row, { now });
};

const decideQuote = async ({ userId, bookingId, quoteId, decision }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const accepted = decision === 'ACCEPT';
  const own = { id: BigInt(bookingId), customerId: BigInt(userId) };
  const { row, amount } = await prisma.$transaction(async (tx) => {
    const booking = await loadLocked(tx, own, 'QUOTE_DECISION');
    const quote = await tx.serviceQuote.findFirst({ where: { id: BigInt(quoteId), bookingId: booking.id } });
    if (!quote) throw new ApiError(404, 'Quote not found', undefined, 'QUOTE_NOT_FOUND');
    if (quote.status !== 'PENDING') throw new ApiError(409, 'This quote is no longer open. Refresh to see the latest one.', undefined, 'QUOTE_NOT_OPEN');
    if (accepted) {
      await tx.serviceQuote.updateMany({ where: { bookingId: booking.id, status: 'ACCEPTED' }, data: { status: 'WITHDRAWN' } });
      const updated = await tx.serviceBooking.updateMany({ where: { ...own, status: booking.status }, data: { quotedAmount: quote.amount } });
      if (updated.count !== 1) throw statusChanged();
    }
    await tx.serviceQuote.updateMany({ where: { id: quote.id }, data: { status: accepted ? 'ACCEPTED' : 'REJECTED' } });
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: booking.id,
        eventType: accepted ? EVENT_TYPES.QUOTE_ACCEPTED : EVENT_TYPES.QUOTE_REJECTED,
        fromStatus: booking.status,
        toStatus: booking.status,
        actorUserId: own.customerId,
        actorRole: 'CUSTOMER',
        metadata: { quoteId: Number(quote.id), amount: rules.money(quote.amount) },
      }),
    });
    return { row: await tx.serviceBooking.findFirst({ where: own }), amount: quote.amount };
  });
  await notifyBooking(accepted ? 'QUOTE_ACCEPTED' : 'QUOTE_REJECTED', row, { ...deps, prisma, quoteAmount: amount });
  return customerDetail(prisma, row, { now, settings: await rules.loadBookingSettings({ ...deps, prisma }) });
};

module.exports = { sendQuote, decideQuote };
