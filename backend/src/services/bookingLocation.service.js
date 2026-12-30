// "The provider is on the way": the provider's phone sends its position for one accepted
// booking and the customer sees it on a map. Table: service_booking_locations.
//
//   * Only while the booking is ACCEPTED, from 2 hours before until 4 hours after the
//     booked time (rules.canShareLocation), and only after the provider starts sharing.
//   * One row per booking with the LATEST position: no route is kept. The row is deleted
//     when the provider stops, starts the work, or the booking is cancelled or moved
//     (serviceBooking.service.forgetLocation). Rows left behind go after a day.
//   * The customer never gets a position older than 10 minutes.
// The first share writes a BOOKING_ON_THE_WAY event and notifies the customer, once per acceptance.
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { getProviderProfile } = require('./providerListing.service');
const { notifyBooking } = require('./bookingNotification.service');
const { haversineKm } = require('./discovery/geo');
const { arrival } = require('./maps.service');
const rules = require('./serviceBooking.rules');
const { eventData, bookingNotFound, lockBooking } = require('./serviceBooking.service');

const { EVENT_TYPES } = rules;
const UPDATE_EVERY_SECONDS = 15;
const LIVE_SECONDS = 60; // older than this: shown as "last seen"
const MAX_AGE_SECONDS = 10 * 60;
const LEFTOVER_MS = 24 * 60 * 60 * 1000;

const assertShareable = (booking, now) => {
  if (!booking) throw bookingNotFound();
  if (!rules.canShareLocation(booking, now)) {
    throw new ApiError(409, 'Location can be shared only for an accepted booking, close to its time', { status: booking.status }, 'LOCATION_NOT_ALLOWED');
  }
};

const share = async ({ userId, bookingId, latitude, longitude }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const profile = await getProviderProfile(prisma, userId);
  const where = { id: BigInt(bookingId), providerId: profile.id };
  assertShareable(await prisma.serviceBooking.findFirst({ where }), now);
  const position = { latitude, longitude, updatedAt: now };
  const answer = { sharing: true, updateEverySeconds: UPDATE_EVERY_SECONDS };

  const updated = await prisma.serviceBookingLocation.updateMany({ where: { bookingId: where.id }, data: position });
  if (updated.count) return answer;

  // First position: locked, so two at once make one row and one notification.
  const { booking, isNew } = await prisma.$transaction(async (tx) => {
    await lockBooking(tx, where.id);
    const row = await tx.serviceBooking.findFirst({ where });
    assertShareable(row, now);
    await tx.serviceBookingLocation.deleteMany({ where: { updatedAt: { lt: new Date(now.getTime() - LEFTOVER_MS) } } });
    await tx.serviceBookingLocation.upsert({ where: { bookingId: row.id }, create: { bookingId: row.id, ...position }, update: position });
    // Once per acceptance: a moved booking is a new trip.
    const accepted = await tx.serviceBookingEvent.findFirst({ where: { bookingId: row.id, eventType: EVENT_TYPES.ACCEPTED }, orderBy: { id: 'desc' } });
    const before = await tx.serviceBookingEvent.findFirst({
      where: { bookingId: row.id, eventType: EVENT_TYPES.ON_THE_WAY, ...(accepted ? { id: { gt: accepted.id } } : {}) },
    });
    if (!before) {
      await tx.serviceBookingEvent.create({
        data: eventData({
          bookingId: row.id,
          eventType: EVENT_TYPES.ON_THE_WAY,
          fromStatus: row.status,
          toStatus: row.status,
          actorUserId: BigInt(userId),
          actorRole: 'SERVICE_PROVIDER',
        }),
      });
    }
    return { booking: row, isNew: !before };
  });
  if (isNew) await notifyBooking('ON_THE_WAY', booking, { ...deps, prisma });
  return answer;
};

const stop = async ({ userId, bookingId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  const booking = await prisma.serviceBooking.findFirst({ where: { id: BigInt(bookingId), providerId: profile.id } });
  if (!booking) throw bookingNotFound();
  await prisma.serviceBookingLocation.deleteMany({ where: { bookingId: booking.id } });
  return { sharing: false };
};

// location: null while the provider is not sharing (or the phone has been silent too long).
const getForCustomer = async ({ userId, bookingId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const booking = await prisma.serviceBooking.findFirst({ where: { id: BigInt(bookingId), customerId: BigInt(userId) } });
  if (!booking) throw bookingNotFound();
  const canTrack = rules.canShareLocation(booking, now);
  const row = canTrack ? await prisma.serviceBookingLocation.findUnique({ where: { bookingId: booking.id } }) : null;
  const age = row ? (now.getTime() - new Date(row.updatedAt).getTime()) / 1000 : Infinity;
  if (age > MAX_AGE_SECONDS) return { canTrack, location: null, eta: null, refreshAfterSeconds: UPDATE_EVERY_SECONDS };

  const latitude = Number(row.latitude);
  const longitude = Number(row.longitude);
  const address = rules.parseJson(booking.addressSnapshot);
  const known = Number.isFinite(address?.latitude) && Number.isFinite(address?.longitude);
  const isLive = age <= LIVE_SECONDS;
  return {
    canTrack,
    location: {
      latitude,
      longitude,
      updatedAt: new Date(row.updatedAt).toISOString(),
      isLive,
      // Straight line to the booked address, not the road distance.
      distanceKm: known ? Math.round(haversineKm(latitude, longitude, address.latitude, address.longitude) * 10) / 10 : null,
    },
    // By road; null without a live position, without a map key or when Google fails.
    eta: known && isLive ? await arrival({ bookingId: booking.id, from: { latitude, longitude }, to: address, now }, deps) : null,
    refreshAfterSeconds: UPDATE_EVERY_SECONDS,
  };
};

module.exports = { share, stop, getForCustomer };
