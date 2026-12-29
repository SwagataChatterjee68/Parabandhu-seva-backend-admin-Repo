// Service bookings (Phase 6.8): tables service_bookings + service_booking_events.
//
// Who is who: the customer is ALWAYS req.auth.userId; the provider is ALWAYS the signed-in
// user's own provider_profiles row. Ids, prices and owners in a request are never trusted.
//
// Create (customer) - every check runs on the server, at booking time:
//   1. scheduledAt inside the booking window (settings: minLeadMinutes .. maxAdvanceDays)
//   2. catalog service discoverable: ACTIVE, published, active SERVICE category (else 404)
//   3. provider (by public id) exists and has a provider profile (else 404)
//   4. provider bookable: account ACTIVE and not deleted, profile APPROVED, SERVICE_PROVIDER
//      role, own listing for THIS catalog service, listing PUBLISHED and Admin-approved
//      (else 409 PROVIDER_NOT_AVAILABLE - the reason is not shown to the customer)
//   5. the saved address belongs to the customer (else 404) and has a map location (else 400)
//   6. coverage: the SAME SQL as discovery (discovery/query.js, limited to this listing)
//      must accept the address (else 409 OUTSIDE_SERVICE_AREA)
//   7. ONE transaction, after locking the customer's users row: idempotency key replay,
//      duplicate open booking check, open-request limit, INSERT booking (with address and
//      service snapshots and the listing's price) and INSERT the BOOKING_CREATED event.
// Provider availability (online / busy) is NOT required: a booking is for a later time.
//
// Status changes use a conditional UPDATE (WHERE status = <status read>) inside a
// transaction, so two simultaneous decisions can never both succeed; the loser gets 409.
// Every change writes one service_booking_events row (who, role, from, to, reason) and, once
// committed, notifies the other side (bookingNotification.service.js; best effort).
const crypto = require('crypto');
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { findDiscoverableService } = require('./catalog.service');
const { getProviderProfile } = require('./providerListing.service');
const { catalogEligibility } = require('./serviceListing.rules');
const { getDiscoverySettings } = require('./discovery/settingsStore');
const { buildCandidatesSql } = require('./discovery/query');
const { boundingBox } = require('./discovery/geo');
const { isNullIsland } = require('../validators/geo');
const rules = require('./serviceBooking.rules');
const { assertWithinHours } = require('./providerHours.service');
const { notifyBooking } = require('./bookingNotification.service');

const SERVICE_PROVIDER = 'SERVICE_PROVIDER';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const CODE_ATTEMPTS = 3;

const toNum = (v) => (v === null || v === undefined ? null : Number(typeof v === 'object' && v.toString ? v.toString() : v));

// e.g. PBS-7K2M-Q9XA-4T (bookings are referenced by this code in the app and support)
const newBookingCode = () => {
  const bytes = crypto.randomBytes(10);
  const chars = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  return `PBS-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 10)}`;
};

const bookingNotFound = () => new ApiError(404, 'Booking not found', undefined, 'BOOKING_NOT_FOUND');

const invalidTransition = (status, action) =>
  new ApiError(409, `This booking is ${status} and cannot be changed with ${action}`, { status, action }, 'INVALID_BOOKING_TRANSITION');

const statusChanged = () =>
  new ApiError(409, 'The booking was changed by someone else just now. Refresh and try again.', undefined, 'BOOKING_STATUS_CHANGED');

const lockCustomer = (tx, userId) => tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;

const lockBooking = (tx, bookingId) => tx.$queryRaw`SELECT id FROM service_bookings WHERE id = ${bookingId} FOR UPDATE`;
// The provider's live position goes when the booking leaves ACCEPTED. Best effort, after the
// change is saved: a position left behind is never shown (rules.canShareLocation) and goes later.
const forgetLocation = async (prisma, bookingId) => {
  try {
    await prisma.serviceBookingLocation.deleteMany({ where: { bookingId } });
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error('[bookings] live location not deleted:', err.code || err.name);
  }
};
const lockProvider = (tx, providerId) => tx.$queryRaw`SELECT id FROM provider_profiles WHERE id = ${providerId} FOR UPDATE`;

// A provider's accepted bookings start at least settings.slotMinutes apart. There is no
// duration, so only the start times are compared.
const assertSlotFree = async (tx, { providerId, scheduledAt, bookingId = null }, settings, message) => {
  if (!settings.slotMinutes) return;
  const t = new Date(scheduledAt).getTime();
  const slot = settings.slotMinutes * 60 * 1000;
  const busy = await tx.serviceBooking.findFirst({
    where: {
      providerId,
      status: { in: ['ACCEPTED', 'IN_PROGRESS'] },
      scheduledAt: { gt: new Date(t - slot), lt: new Date(t + slot) },
      ...(bookingId ? { id: { not: bookingId } } : {}),
    },
    select: { id: true },
  });
  if (busy) throw new ApiError(409, message, undefined, 'SLOT_UNAVAILABLE');
};
const SLOT_TAKEN = 'The provider already has a booking around this time. Choose another time.';

// ---- Eligibility ------------------------------------------------------------------
const assertSchedule = (scheduledAt, now, settings) => {
  const earliest = now.getTime() + settings.minLeadMinutes * 60 * 1000;
  const latest = now.getTime() + settings.maxAdvanceDays * 24 * 60 * 60 * 1000;
  const t = scheduledAt.getTime();
  if (t < earliest) {
    throw new ApiError(
      400,
      `Choose a time at least ${settings.minLeadMinutes} minutes from now`,
      [{ field: 'scheduledAt', message: 'Too early' }],
      'BOOKING_TIME_TOO_SOON'
    );
  }
  if (t > latest) {
    throw new ApiError(
      400,
      `Bookings can be made at most ${settings.maxAdvanceDays} days ahead`,
      [{ field: 'scheduledAt', message: 'Too far ahead' }],
      'BOOKING_TIME_TOO_FAR'
    );
  }
};

// Why this provider's listing cannot be booked (empty = bookable). Internal only.
const bookabilityReasons = ({ providerUser, hasProviderRole, listing }) => {
  const reasons = [];
  if (providerUser.status !== 'ACTIVE' || providerUser.deletedAt) reasons.push('PROVIDER_ACCOUNT_INACTIVE');
  if (providerUser.providerProfile.verificationStatus !== 'APPROVED') reasons.push('PROVIDER_NOT_APPROVED');
  if (!hasProviderRole) reasons.push('PROVIDER_ROLE_MISSING');
  if (!listing) reasons.push('LISTING_NOT_FOUND');
  else {
    if (listing.status !== 'PUBLISHED') reasons.push(`LISTING_${listing.status}`);
    if (!listing.approvedAt) reasons.push('LISTING_NOT_APPROVED');
  }
  return reasons;
};

const LISTING_SELECT = {
  id: true,
  title: true,
  slug: true,
  serviceType: true,
  status: true,
  approvedAt: true,
  pricingModel: true,
  basePrice: true,
  currency: true,
};

const loadOwnAddressWithLocation = async (prisma, customerId, addressId) => {
  const address = await prisma.userAddress.findFirst({ where: { id: BigInt(addressId), userId: customerId } });
  if (!address) throw new ApiError(404, 'Saved address not found', undefined, 'ADDRESS_NOT_FOUND');
  const lat = toNum(address.latitude);
  const lng = toNum(address.longitude);
  if (lat === null || lng === null || isNullIsland(lat, lng)) {
    throw new ApiError(
      400,
      'This saved address has no map location. Add a location to the address first.',
      [{ field: 'addressId', message: 'Address has no coordinates' }],
      'ADDRESS_LOCATION_MISSING'
    );
  }
  return { address, lat, lng };
};

// ---- Events -----------------------------------------------------------------------
const eventData = ({ bookingId, eventType, fromStatus, toStatus, actorUserId, actorRole, reason = null, metadata = null }) => ({
  bookingId,
  eventType,
  fromStatus,
  toStatus,
  actorUserId,
  actorRole,
  reason,
  metadata: metadata ? JSON.stringify(metadata) : null,
});

// ---- Customer view ----------------------------------------------------------------
// provider_profiles.id -> phone, only for bookings whose status shares contact details.
const loadProviderPhones = async (prisma, rows) => {
  const ids = [...new Set(rows.filter((r) => rules.CONTACT_SHARED.has(r.status)).map((r) => r.providerId))];
  if (!ids.length) return new Map();
  const profiles = await prisma.providerProfile.findMany({
    where: { id: { in: ids } },
    select: { id: true, contactPhone: true, user: { select: { phone: true, deletedAt: true } } },
  });
  return new Map(profiles.map((p) => [p.id, p.user.deletedAt ? null : p.contactPhone || p.user.phone || null]));
};

// booking id -> its cash payment (table payments), only for bookings that can have one.
const loadPayments = async (prisma, rows) => {
  const ids = rows.filter((r) => rules.PAYABLE_STATUSES.includes(r.status)).map((r) => r.id);
  if (!ids.length) return new Map();
  const payments = await prisma.payment.findMany({
    where: { ...rules.CASH_PAYMENT, referenceId: { in: ids } },
    select: { referenceId: true, amount: true, paidAt: true, commission: { select: { commissionPercentSnapshot: true, commissionAmount: true, netAmount: true } } },
  });
  return new Map(payments.map((p) => [p.referenceId, p]));
};

const loadBookingEvents = (prisma, bookingId) =>
  prisma.serviceBookingEvent.findMany({ where: { bookingId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });

// The review of a booking, found through its BOOKING_REVIEWED event (null once removed).
const loadReview = async (prisma, events) => {
  const event = events.find((e) => e.eventType === rules.EVENT_TYPES.REVIEWED);
  const reviewId = event && rules.parseJson(event.metadata)?.reviewId;
  return reviewId ? prisma.review.findUnique({ where: { id: BigInt(reviewId) } }) : null;
};

const loadLatestQuote = async (prisma, row) =>
  row.pricingModel === 'QUOTE' ? prisma.serviceQuote.findFirst({ where: { bookingId: row.id }, orderBy: { id: 'desc' } }) : null;

// Messages from the other side that this user has not read yet.
const countUnread = async (prisma, conversationId, userId) => {
  if (!conversationId) return 0;
  const mine = await prisma.conversationParticipant.findFirst({ where: { conversationId, userId }, select: { lastReadAt: true } });
  return prisma.message.count({
    where: { conversationId, senderId: { not: userId }, ...(mine?.lastReadAt ? { createdAt: { gt: mine.lastReadAt } } : {}) },
  });
};

const customerView = async (prisma, row, options) => {
  const [phones, payments] = await Promise.all([loadProviderPhones(prisma, [row]), loadPayments(prisma, [row])]);
  return rules.toCustomerBookingDto(row, { ...options, providerPhone: phones.get(row.providerId), payment: payments.get(row.id) });
};

const customerDetail = async (prisma, row, { now, settings }) => {
  const events = await loadBookingEvents(prisma, row.id);
  const [review, quote, unreadMessages] = await Promise.all([
    loadReview(prisma, events),
    loadLatestQuote(prisma, row),
    countUnread(prisma, rules.conversationIdOf(events), row.customerId),
  ]);
  return customerView(prisma, row, { now, settings, events, review, quote, unreadMessages });
};

const providerDetail = async (prisma, row, { now }) => {
  const [events, payments, quote] = await Promise.all([loadBookingEvents(prisma, row.id), loadPayments(prisma, [row]), loadLatestQuote(prisma, row)]);
  const conversationId = rules.conversationIdOf(events);
  const profile = conversationId && (await prisma.providerProfile.findUnique({ where: { id: row.providerId }, select: { userId: true } }));
  const [review, unreadMessages] = await Promise.all([loadReview(prisma, events), profile ? countUnread(prisma, conversationId, profile.userId) : 0]);
  return rules.toProviderBookingDto(row, { now, events, payment: payments.get(row.id), review, quote, unreadMessages });
};

// ---- Create -----------------------------------------------------------------------
const create = async ({ userId, publicId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const settings = await rules.loadBookingSettings({ ...deps, prisma });
  const customerId = BigInt(userId);

  assertSchedule(data.scheduledAt, now, settings);

  const catalog = await findDiscoverableService(prisma, publicId);
  if (!catalog) throw new ApiError(404, 'Service not found', undefined, 'SERVICE_NOT_FOUND');

  const providerUser = await prisma.user.findUnique({
    where: { publicId: data.providerPublicId },
    select: { id: true, publicId: true, fullName: true, status: true, deletedAt: true, providerProfile: { select: { id: true, verificationStatus: true } } },
  });
  if (!providerUser || !providerUser.providerProfile) throw new ApiError(404, 'Provider not found', undefined, 'PROVIDER_NOT_FOUND');
  if (providerUser.id === customerId) {
    throw new ApiError(409, 'You cannot book your own service', undefined, 'CANNOT_BOOK_OWN_SERVICE');
  }

  const [listing, providerRole] = await Promise.all([
    prisma.serviceListing.findFirst({ where: { providerId: providerUser.providerProfile.id, serviceCatalogId: catalog.id }, select: LISTING_SELECT }),
    prisma.userRole.findFirst({ where: { userId: providerUser.id, role: { roleKey: SERVICE_PROVIDER } }, select: { roleId: true } }),
  ]);
  const reasons = bookabilityReasons({ providerUser, hasProviderRole: Boolean(providerRole), listing });
  if (reasons.length) {
    const err = new ApiError(409, 'This provider is not taking bookings for this service right now', undefined, 'PROVIDER_NOT_AVAILABLE');
    err.internalReasons = reasons; // for logs/tests only, never sent to the client
    throw err;
  }

  const { address, lat, lng } = await loadOwnAddressWithLocation(prisma, customerId, data.addressId);

  // Coverage: exactly the discovery rule, for this one listing.
  const { settings: discovery } = await (deps.getSettings || getDiscoverySettings)({ prisma });
  const radiusKm = discovery.technicalMaxRadiusKm;
  const covered = await prisma.$queryRaw(
    buildCandidatesSql({
      serviceCatalogId: catalog.id,
      listingId: listing.id,
      lat,
      lng,
      excludeUserId: customerId,
      searchRadiusKm: radiusKm,
      box: boundingBox(lat, lng, radiusKm),
      limit: 1,
    })
  );
  if (!covered.length) {
    throw new ApiError(409, 'This provider does not serve the selected address', undefined, 'OUTSIDE_SERVICE_AREA');
  }

  const customer = await prisma.user.findUnique({ where: { id: customerId }, select: { fullName: true, phone: true } });
  const addressSnapshot = JSON.stringify(rules.buildAddressSnapshot(address, customer || {}, now));
  const serviceSnapshot = JSON.stringify(rules.buildServiceSnapshot({ catalog, listing, providerUser }, now));
  const key = data.idempotencyKey ?? null;

  const attempt = () =>
    prisma.$transaction(async (tx) => {
      await lockCustomer(tx, customerId);

      if (key) {
        const previous = await tx.serviceBooking.findFirst({ where: { customerId, idempotencyKey: key } });
        if (previous) {
          const same =
            previous.serviceId === listing.id &&
            previous.addressId === address.id &&
            new Date(previous.scheduledAt).getTime() === data.scheduledAt.getTime();
          if (!same) {
            throw new ApiError(409, 'This idempotencyKey was already used for a different booking request', undefined, 'IDEMPOTENCY_KEY_REUSED');
          }
          return { row: previous, created: false };
        }
      }

      const duplicate = await tx.serviceBooking.findFirst({
        where: { customerId, serviceId: listing.id, scheduledAt: data.scheduledAt, status: { in: rules.OPEN_STATUSES } },
        select: { id: true, bookingCode: true },
      });
      if (duplicate) {
        throw new ApiError(
          409,
          'You already have a booking with this provider at this time',
          { bookingId: Number(duplicate.id), bookingCode: duplicate.bookingCode },
          'DUPLICATE_BOOKING'
        );
      }

      await assertWithinHours(tx, { providerId: providerUser.providerProfile.id, scheduledAt: data.scheduledAt });
      await assertSlotFree(tx, { providerId: providerUser.providerProfile.id, scheduledAt: data.scheduledAt }, settings, SLOT_TAKEN);

      const open = await tx.serviceBooking.count({ where: { customerId, status: 'REQUESTED' } });
      if (open >= settings.maxOpenRequests) {
        throw new ApiError(
          409,
          `You can have at most ${settings.maxOpenRequests} booking requests waiting for a provider`,
          undefined,
          'BOOKING_LIMIT'
        );
      }

      const row = await tx.serviceBooking.create({
        data: {
          bookingCode: newBookingCode(),
          serviceId: listing.id,
          customerId,
          providerId: providerUser.providerProfile.id,
          scheduledAt: data.scheduledAt,
          addressId: address.id,
          addressSnapshot,
          serviceSnapshot,
          pricingModel: listing.pricingModel,
          listedPrice: rules.listedPriceFor(listing.pricingModel, listing.basePrice),
          currency: listing.currency || 'INR',
          status: 'REQUESTED',
          customerNote: data.customerNote ?? null,
          idempotencyKey: key,
        },
      });
      await tx.serviceBookingEvent.create({
        data: eventData({
          bookingId: row.id,
          eventType: rules.EVENT_TYPES.CREATED,
          fromStatus: null,
          toStatus: 'REQUESTED',
          actorUserId: customerId,
          actorRole: 'CUSTOMER',
          metadata: { bookingCode: row.bookingCode, pricingModel: row.pricingModel, scheduledAt: data.scheduledAt.toISOString() },
        }),
      });
      return { row, created: true };
    });

  let result;
  for (let i = 1; ; i += 1) {
    try {
      result = await attempt();
      break;
    } catch (err) {
      // Unique-key race: same idempotency key sent twice at once (the second sees the first
      // after a retry), or - practically never - a booking code collision.
      if (err.code === 'P2002' && i < CODE_ATTEMPTS) continue;
      throw err;
    }
  }
  if (result.created) await notifyBooking('REQUESTED', result.row, { ...deps, prisma });
  return { booking: await customerView(prisma, result.row, { now, settings }), created: result.created };
};

// ---- Lists ------------------------------------------------------------------------
const listWhere = (owner, query) => {
  const where = { ...owner };
  if (query.status) where.status = query.status;
  if (query.group) where.status = { in: rules.BOOKING_GROUPS[query.group] };
  if (query.needsReview) Object.assign(where, { AND: [{ status: 'COMPLETED' }], events: { none: { eventType: rules.EVENT_TYPES.REVIEWED } } });
  if (query.scheduledFrom || query.scheduledTo) {
    where.scheduledAt = {};
    if (query.scheduledFrom) where.scheduledAt.gte = query.scheduledFrom;
    if (query.scheduledTo) where.scheduledAt.lte = query.scheduledTo;
  }
  return where;
};

const page = async (prisma, where, query) => {
  const { page: p = 1, pageSize = 20 } = query;
  const [rows, total] = await Promise.all([
    prisma.serviceBooking.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (p - 1) * pageSize, take: pageSize }),
    prisma.serviceBooking.count({ where }),
  ]);
  return { rows, pagination: { page: p, pageSize, total } };
};

const listForCustomer = async ({ userId, query }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const settings = await rules.loadBookingSettings({ ...deps, prisma });
  const { rows, pagination } = await page(prisma, listWhere({ customerId: BigInt(userId) }, query), query);
  const [phones, payments] = await Promise.all([loadProviderPhones(prisma, rows), loadPayments(prisma, rows)]);
  return {
    items: rows.map((r) => rules.toCustomerBookingDto(r, { now, settings, providerPhone: phones.get(r.providerId), payment: payments.get(r.id) })),
    pagination,
  };
};

const getForCustomer = async ({ userId, bookingId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const settings = await rules.loadBookingSettings({ ...deps, prisma });
  const row = await prisma.serviceBooking.findFirst({ where: { id: BigInt(bookingId), customerId: BigInt(userId) } });
  if (!row) throw bookingNotFound();
  return customerDetail(prisma, row, { now, settings });
};

const listForProvider = async ({ userId, query }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const profile = await getProviderProfile(prisma, userId);
  const { rows, pagination } = await page(prisma, listWhere({ providerId: profile.id }, query), query);
  const payments = await loadPayments(prisma, rows);
  return { items: rows.map((r) => rules.toProviderBookingDto(r, { now, payment: payments.get(r.id) })), pagination };
};

const getForProvider = async ({ userId, bookingId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const profile = await getProviderProfile(prisma, userId);
  const row = await prisma.serviceBooking.findFirst({ where: { id: BigInt(bookingId), providerId: profile.id } });
  if (!row) throw bookingNotFound();
  return providerDetail(prisma, row, { now });
};

// ---- Provider decisions & execution -----------------------------------------------
const assertProviderEligible = async (prisma, userId, profile) => {
  if (profile.verificationStatus !== 'APPROVED') {
    throw new ApiError(403, 'Your service provider profile must be approved to manage bookings', undefined, 'PROVIDER_NOT_APPROVED');
  }
  const uid = BigInt(userId);
  const [user, role] = await Promise.all([
    prisma.user.findUnique({ where: { id: uid }, select: { status: true, deletedAt: true } }),
    prisma.userRole.findFirst({ where: { userId: uid, role: { roleKey: SERVICE_PROVIDER } }, select: { roleId: true } }),
  ]);
  if (!user || user.status !== 'ACTIVE' || user.deletedAt || !role) {
    throw new ApiError(403, 'An active service provider account is required', undefined, 'PROVIDER_NOT_ACTIVE');
  }
};

const assertStillBookable = async (tx, booking, profileId) => {
  const listing = await tx.serviceListing.findUnique({
    where: { id: booking.serviceId },
    select: {
      id: true,
      providerId: true,
      serviceCatalogId: true,
      status: true,
      approvedAt: true,
      serviceCatalog: { select: { id: true, status: true, isPublished: true, category: { select: { isActive: true, categoryType: true } } } },
    },
  });
  const owned = listing && (listing.providerId === undefined || listing.providerId === profileId);
  const ok = owned && listing.status === 'PUBLISHED' && listing.approvedAt && catalogEligibility(listing.serviceCatalog).eligible;
  if (!ok) {
    throw new ApiError(
      409,
      'This service listing is not bookable any more (paused, rejected or the service was withdrawn). Reject the request instead.',
      undefined,
      'BOOKING_NO_LONGER_ELIGIBLE'
    );
  }
  return listing;
};

const assertCoverageValid = async (prisma, booking, listing, deps) => {
  const snap = rules.parseJson(booking.addressSnapshot);
  const lat = toNum(snap?.latitude);
  const lng = toNum(snap?.longitude);
  if (lat === null || lng === null || isNullIsland(lat, lng)) return;
  const { settings: discovery } = await (deps.getSettings || getDiscoverySettings)({ prisma });
  const radiusKm = discovery.technicalMaxRadiusKm;
  const covered = await prisma.$queryRaw(
    buildCandidatesSql({
      serviceCatalogId: listing.serviceCatalogId ?? listing.serviceCatalog?.id,
      listingId: listing.id ?? booking.serviceId,
      lat,
      lng,
      excludeUserId: booking.customerId,
      searchRadiusKm: radiusKm,
      box: boundingBox(lat, lng, radiusKm),
      limit: 1,
    })
  );
  if (!covered.length) {
    throw new ApiError(
      409,
      'This booking address is no longer inside your service coverage area. Reject the request instead.',
      undefined,
      'OUTSIDE_SERVICE_AREA'
    );
  }
};

// seenScheduledAt (accept, optional): the time the provider saw. If the customer moved the
// booking in the meantime, the provider must not accept the new time unknowingly.
const decide = async ({ userId, bookingId, action, reason = null, seenScheduledAt = null }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const rule = rules.TRANSITIONS[action];
  const profile = await getProviderProfile(prisma, userId);
  const actorUserId = BigInt(userId);
  if (action === 'ACCEPT') await assertProviderEligible(prisma, userId, profile);
  const settings = await rules.loadBookingSettings({ ...deps, prisma });

  const row = await prisma.$transaction(async (tx) => {
    // Two accepts of one provider run one after another, so the slot check cannot be passed twice.
    if (action === 'ACCEPT') await lockProvider(tx, profile.id);
    const booking = await tx.serviceBooking.findFirst({ where: { id: BigInt(bookingId), providerId: profile.id } });
    if (!booking) throw bookingNotFound();
    if (!rule.from.includes(booking.status)) throw invalidTransition(booking.status, action);
    if (action === 'ACCEPT') {
      if (seenScheduledAt && seenScheduledAt.getTime() !== new Date(booking.scheduledAt).getTime()) throw statusChanged();
      if (new Date(booking.scheduledAt).getTime() <= now.getTime()) {
        throw new ApiError(409, 'The booking time has passed; it can no longer be accepted', undefined, 'BOOKING_EXPIRED');
      }
      await assertSlotFree(
        tx,
        { providerId: profile.id, scheduledAt: booking.scheduledAt, bookingId: booking.id },
        settings,
        'You already have an accepted booking around this time'
      );
      const listing = await assertStillBookable(tx, booking, profile.id);
      await assertCoverageValid(prisma, booking, listing, deps);
    }
    const updated = await tx.serviceBooking.updateMany({
      where: { id: booking.id, providerId: profile.id, status: booking.status, scheduledAt: booking.scheduledAt },
      data: { status: rule.to, respondedAt: now, statusReason: action === 'REJECT' ? reason : null },
    });
    if (updated.count !== 1) throw statusChanged();
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: booking.id,
        eventType: rule.eventType,
        fromStatus: booking.status,
        toStatus: rule.to,
        actorUserId,
        actorRole: rule.actorRole,
        reason: action === 'REJECT' ? reason : null,
      }),
    });
    return tx.serviceBooking.findFirst({ where: { id: booking.id, providerId: profile.id } });
  });
  await notifyBooking(rule.to, row, { ...deps, prisma });
  return providerDetail(prisma, row, { now });
};

const accept = (args, deps) => decide({ ...args, action: 'ACCEPT' }, deps);
const reject = (args, deps) => decide({ ...args, action: 'REJECT' }, deps);

// fields(booking, now): extra columns to set; it may throw to refuse the change.
const transitionExecution = async ({ userId, bookingId, action, note = null, fields = () => ({}), notification }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const rule = rules.TRANSITIONS[action];
  const profile = await getProviderProfile(prisma, userId);
  // Giving a booking back stays possible for a provider whose approval was withdrawn.
  if (action !== 'PROVIDER_CANCEL') await assertProviderEligible(prisma, userId, profile);
  const actorUserId = BigInt(userId);

  const row = await prisma.$transaction(async (tx) => {
    const booking = await tx.serviceBooking.findFirst({ where: { id: BigInt(bookingId), providerId: profile.id } });
    if (!booking) throw bookingNotFound();
    if (!rule.from.includes(booking.status)) throw invalidTransition(booking.status, action.replace('PROVIDER_', ''));

    const updated = await tx.serviceBooking.updateMany({
      where: { id: booking.id, providerId: profile.id, status: booking.status, quotedAmount: booking.quotedAmount },
      data: { status: rule.to, statusReason: note, ...fields(booking, now) },
    });
    if (updated.count !== 1) throw statusChanged();
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: booking.id,
        eventType: rule.eventType,
        fromStatus: booking.status,
        toStatus: rule.to,
        actorUserId,
        actorRole: rule.actorRole,
        reason: note,
      }),
    });
    return tx.serviceBooking.findFirst({ where: { id: booking.id, providerId: profile.id } });
  });
  await forgetLocation(prisma, row.id);
  await notifyBooking(notification, row, { ...deps, prisma });
  return providerDetail(prisma, row, { now });
};

const start = ({ userId, bookingId }, deps) => transitionExecution({ userId, bookingId, action: 'START', notification: 'STARTED' }, deps);

// The provider writes the total the customer pays in cash. No online payment or commission yet.
const finalAmountFor = (booking, finalAmount) => {
  const free = booking.pricingModel === 'FREE';
  const refuse = (message) => new ApiError(400, message, [{ field: 'finalAmount', message }], 'INVALID_FINAL_AMOUNT');
  if (free) {
    if (finalAmount && Number(finalAmount) !== 0) throw refuse('This is a free service; the final amount must be 0');
    return '0.00';
  }
  if (!finalAmount || Number(finalAmount) <= 0) throw refuse('Enter the final amount (more than 0)');
  return finalAmount;
};

// A QUOTE booking: the accepted quote, or less when the provider asks for less.
const completionAmount = (booking, finalAmount) => {
  if (booking.pricingModel !== 'QUOTE') return finalAmountFor(booking, finalAmount);
  const quoted = rules.money(booking.quotedAmount);
  if (quoted === null) throw new ApiError(409, 'The customer has not accepted a quote yet', undefined, 'QUOTE_NOT_ACCEPTED');
  const amount = finalAmountFor(booking, finalAmount || quoted);
  if (Number(amount) > Number(quoted)) {
    const message = `The accepted quote is ${quoted}. Send a new quote for a higher amount.`;
    throw new ApiError(400, message, [{ field: 'finalAmount', message }], 'INVALID_FINAL_AMOUNT');
  }
  return amount;
};

const complete = ({ userId, bookingId, finalAmount, note = null }, deps) =>
  transitionExecution(
    { userId, bookingId, note, action: 'COMPLETE', notification: 'COMPLETED', fields: (b) => ({ finalAmount: completionAmount(b, finalAmount) }) },
    deps
  );

const cancelByProvider = ({ userId, bookingId, reason }, deps) =>
  transitionExecution(
    {
      userId,
      bookingId,
      note: reason,
      action: 'PROVIDER_CANCEL',
      notification: 'CANCELLED_BY_PROVIDER',
      fields: (b, now) => ({ cancelledAt: now, cancelledBy: 'PROVIDER' }),
    },
    deps
  );

const updateProgress = async ({ userId, bookingId, note }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const profile = await getProviderProfile(prisma, userId);
  await assertProviderEligible(prisma, userId, profile);
  const actorUserId = BigInt(userId);

  const row = await prisma.$transaction(async (tx) => {
    const booking = await tx.serviceBooking.findFirst({ where: { id: BigInt(bookingId), providerId: profile.id } });
    if (!booking) throw bookingNotFound();
    if (booking.status !== 'IN_PROGRESS') throw invalidTransition(booking.status, 'PROGRESS');

    const updated = await tx.serviceBooking.updateMany({
      where: { id: booking.id, providerId: profile.id, status: 'IN_PROGRESS' },
      data: { statusReason: note },
    });
    if (updated.count !== 1) throw statusChanged();
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: booking.id,
        eventType: rules.EVENT_TYPES.PROGRESS_UPDATED,
        fromStatus: 'IN_PROGRESS',
        toStatus: 'IN_PROGRESS',
        actorUserId,
        actorRole: 'SERVICE_PROVIDER',
        reason: note,
      }),
    });
    return tx.serviceBooking.findFirst({ where: { id: booking.id, providerId: profile.id } });
  });
  return providerDetail(prisma, row, { now });
};

// ---- Customer: another time ---------------------------------------------------------
const assertCustomerCanChange = (booking, now, settings, action) => {
  const check = rules.cancellationCheck(booking, now, settings);
  if (check.allowed) return;
  if (check.reason === 'CANCELLATION_WINDOW_CLOSED') {
    throw new ApiError(
      409,
      `An accepted booking can be ${action === 'CANCEL' ? 'cancelled' : 'moved'} until ${settings.cancelCutoffMinutes} minutes before its start time`,
      { cancelDeadline: check.deadline.toISOString() },
      'CANCELLATION_WINDOW_CLOSED'
    );
  }
  throw invalidTransition(booking.status, action);
};

const reschedule = async ({ userId, bookingId, scheduledAt }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const settings = await rules.loadBookingSettings({ ...deps, prisma });
  const customerId = BigInt(userId);

  const row = await prisma.$transaction(async (tx) => {
    await lockCustomer(tx, customerId);
    const booking = await tx.serviceBooking.findFirst({ where: { id: BigInt(bookingId), customerId } });
    if (!booking) throw bookingNotFound();
    assertCustomerCanChange(booking, now, settings, 'RESCHEDULE');
    assertSchedule(scheduledAt, now, settings);
    const previous = new Date(booking.scheduledAt);
    if (previous.getTime() === scheduledAt.getTime()) {
      throw new ApiError(400, 'Choose a different time', [{ field: 'scheduledAt', message: 'Same time as now' }], 'SAME_BOOKING_TIME');
    }
    const duplicate = await tx.serviceBooking.findFirst({
      where: { customerId, serviceId: booking.serviceId, scheduledAt, status: { in: rules.OPEN_STATUSES } },
      select: { id: true },
    });
    if (duplicate) throw new ApiError(409, 'You already have a booking with this provider at this time', undefined, 'DUPLICATE_BOOKING');
    await assertWithinHours(tx, { providerId: booking.providerId, scheduledAt });
    await assertSlotFree(tx, { providerId: booking.providerId, scheduledAt, bookingId: booking.id }, settings, SLOT_TAKEN);

    const updated = await tx.serviceBooking.updateMany({
      where: { id: booking.id, customerId, status: booking.status, scheduledAt: booking.scheduledAt },
      data: { scheduledAt, status: 'REQUESTED', respondedAt: null, statusReason: null },
    });
    if (updated.count !== 1) throw statusChanged();
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: booking.id,
        eventType: rules.EVENT_TYPES.RESCHEDULED,
        fromStatus: booking.status,
        toStatus: 'REQUESTED',
        actorUserId: customerId,
        actorRole: 'CUSTOMER',
        metadata: { previousScheduledAt: previous.toISOString(), scheduledAt: scheduledAt.toISOString() },
      }),
    });
    return tx.serviceBooking.findFirst({ where: { id: booking.id, customerId } });
  });
  await forgetLocation(prisma, row.id);
  await notifyBooking('RESCHEDULED', row, { ...deps, prisma });
  return customerDetail(prisma, row, { now, settings });
};

// ---- Customer cancellation --------------------------------------------------------
const cancel = async ({ userId, bookingId, reason = null }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();
  const settings = await rules.loadBookingSettings({ ...deps, prisma });
  const customerId = BigInt(userId);
  const rule = rules.TRANSITIONS.CANCEL;

  const result = await prisma.$transaction(async (tx) => {
    const booking = await tx.serviceBooking.findFirst({ where: { id: BigInt(bookingId), customerId } });
    if (!booking) throw bookingNotFound();
    // Repeated cancel (e.g. a network retry): nothing changes, no second event.
    if (booking.status === 'CANCELLED') return { row: booking, alreadyCancelled: true };
    assertCustomerCanChange(booking, now, settings, 'CANCEL');
    const updated = await tx.serviceBooking.updateMany({
      where: { id: booking.id, customerId, status: booking.status },
      data: { status: rule.to, cancelledAt: now, cancelledBy: 'CUSTOMER', statusReason: reason },
    });
    if (updated.count !== 1) throw statusChanged();
    await tx.serviceBookingEvent.create({
      data: eventData({
        bookingId: booking.id,
        eventType: rule.eventType,
        fromStatus: booking.status,
        toStatus: rule.to,
        actorUserId: customerId,
        actorRole: rule.actorRole,
        reason,
      }),
    });
    return { row: await tx.serviceBooking.findFirst({ where: { id: booking.id, customerId } }), alreadyCancelled: false };
  });
  if (!result.alreadyCancelled) {
    await forgetLocation(prisma, result.row.id);
    await notifyBooking('CANCELLED_BY_CUSTOMER', result.row, { ...deps, prisma });
  }
  return { booking: await customerView(prisma, result.row, { now, settings }), alreadyCancelled: result.alreadyCancelled };
};

module.exports = {
  create,
  listForCustomer,
  getForCustomer,
  cancel,
  listForProvider,
  getForProvider,
  accept,
  reject,
  start,
  updateProgress,
  complete,
  cancelByProvider,
  reschedule,
  customerDetail,
  providerDetail,
  loadPayments,
  loadReview,
  loadBookingEvents,
  countUnread,
  forgetLocation,
  lockBooking,
  lockProvider,
  eventData,
  finalAmountFor,
  bookingNotFound,
  invalidTransition,
  statusChanged,
  bookabilityReasons,
  assertSchedule,
  newBookingCode,
};
