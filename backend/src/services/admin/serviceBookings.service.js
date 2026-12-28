// Admin service bookings (Phase 6.8A): list and detail. This file only reads; the admin
// actions are in bookingActions.service.js. Snapshots are never rewritten.
//
// Personal information is kept to what an admin needs to follow up a booking:
//   * customer / provider: public id, name and account / verification status. No account
//     phone, email or login data.
//   * the address snapshot: the contact name and phone the customer chose for the visit,
//     and the address itself (the provider receives the same after accepting).
// A deleted user account (users.deleted_at set) is shown as "deleted", without the name.
const { getPrisma } = require('../../config/prisma');
const ApiError = require('../../utils/ApiError');
const { BOOKING_STATUSES } = require('../../validators/serviceBooking.validators');
const { parseJson, money, paymentView, commissionView, reviewView } = require('../serviceBooking.rules');
const { loadPayments, loadReview } = require('../serviceBooking.service');

const iso = (d) => (d instanceof Date ? d.toISOString() : d ? new Date(d).toISOString() : null);
const numOrNull = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

const bookingNotFound = () => new ApiError(404, 'Booking not found', undefined, 'BOOKING_NOT_FOUND');

const personView = (user) => {
  if (!user) return null;
  if (user.deletedAt) return { publicId: user.publicId, fullName: null, deleted: true };
  return { publicId: user.publicId, fullName: user.fullName, deleted: false };
};

const providerView = (profile) => {
  if (!profile) return null;
  const person = personView(profile.user);
  return {
    ...(person || { publicId: null, fullName: null, deleted: false }),
    displayName: person && person.deleted ? null : profile.displayName ?? null,
    verificationStatus: profile.verificationStatus ?? null,
  };
};

const pricingView = (row) => ({
  pricingModel: row.pricingModel,
  listedPrice: money(row.listedPrice),
  currency: row.currency || 'INR',
  quotedAmount: money(row.quotedAmount),
  finalAmount: money(row.finalAmount),
});

// The service as it was booked (snapshot); falls back to the live catalog entry only for
// bookings made before snapshots existed (source: 'catalog').
const serviceSummary = (snap, live) => {
  if (snap && snap.catalog) {
    return {
      publicId: snap.catalog.publicId ?? null,
      name: snap.catalog.name ?? null,
      categoryName: snap.category?.name ?? null,
      listingTitle: snap.listing?.title ?? null,
      source: 'snapshot',
    };
  }
  const catalog = live && live.serviceCatalog;
  return catalog
    ? { publicId: catalog.publicId, name: catalog.name, categoryName: null, listingTitle: live.title ?? null, source: 'catalog' }
    : null;
};

const LIST_SELECT = {
  id: true,
  bookingCode: true,
  status: true,
  scheduledAt: true,
  createdAt: true,
  updatedAt: true,
  pricingModel: true,
  listedPrice: true,
  currency: true,
  quotedAmount: true,
  finalAmount: true,
  serviceSnapshot: true,
  customer: { select: { publicId: true, fullName: true, deletedAt: true } },
  provider: { select: { displayName: true, verificationStatus: true, user: { select: { publicId: true, fullName: true, deletedAt: true } } } },
  service: { select: { title: true, serviceCatalog: { select: { publicId: true, name: true } } } },
};

const toListItem = (row) => ({
  id: Number(row.id),
  bookingCode: row.bookingCode,
  status: row.status,
  scheduledAt: iso(row.scheduledAt),
  service: serviceSummary(parseJson(row.serviceSnapshot), row.service),
  customer: personView(row.customer),
  provider: providerView(row.provider),
  pricing: pricingView(row),
  createdAt: iso(row.createdAt),
  updatedAt: iso(row.updatedAt),
});

// Filters other than status (status counts use these, the list adds status).
const baseWhere = (q) => {
  const and = [];
  if (q.servicePublicId) and.push({ service: { serviceCatalog: { publicId: q.servicePublicId } } });
  if (q.fromDate || q.toDate) {
    and.push({ scheduledAt: { ...(q.fromDate ? { gte: q.fromDate } : {}), ...(q.toDate ? { lt: q.toDate } : {}) } });
  }
  if (q.search) {
    const s = q.search;
    and.push({
      OR: [
        { bookingCode: { contains: s } },
        { customer: { is: { fullName: { contains: s }, deletedAt: null } } },
        { provider: { is: { displayName: { contains: s } } } },
        { provider: { is: { user: { is: { fullName: { contains: s }, deletedAt: null } } } } },
      ],
    });
  }
  return and.length ? { AND: and } : {};
};

const list = async (q, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const base = baseWhere(q);
  const where = q.status ? { AND: [...(base.AND || []), { status: q.status }] } : base;
  const orderBy = [{ [q.sortBy]: q.sortOrder }, { id: q.sortOrder }];

  const [rows, total, grouped] = await Promise.all([
    prisma.serviceBooking.findMany({ where, orderBy, skip: (q.page - 1) * q.pageSize, take: q.pageSize, select: LIST_SELECT }),
    prisma.serviceBooking.count({ where }),
    prisma.serviceBooking.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
  ]);

  // Real counts from the database (same filters, every status).
  const statusCounts = Object.fromEntries(BOOKING_STATUSES.map((s) => [s, 0]));
  for (const g of grouped) statusCounts[g.status] = Number(g._count?._all ?? 0);

  return {
    items: rows.map(toListItem),
    statusCounts,
    pagination: { page: q.page, pageSize: q.pageSize, total: Number(total) },
  };
};

const addressSnapshotView = (a) =>
  a
    ? {
        label: a.label ?? null,
        contactName: a.contactName ?? null,
        contactPhone: a.contactPhone ?? null,
        addressLine1: a.addressLine1 ?? null,
        addressLine2: a.addressLine2 ?? null, // locality / area
        landmark: a.landmark ?? null,
        city: a.city ?? null,
        district: a.district ?? null,
        state: a.state ?? null,
        postalCode: a.postalCode ?? null,
        countryCode: a.countryCode ?? null,
        latitude: numOrNull(a.latitude),
        longitude: numOrNull(a.longitude),
        formattedAddress: a.formattedAddress ?? null,
        capturedAt: a.capturedAt ?? null,
      }
    : null;

const serviceSnapshotView = (s) =>
  s
    ? {
        catalog: s.catalog ? { publicId: s.catalog.publicId ?? null, name: s.catalog.name ?? null, slug: s.catalog.slug ?? null } : null,
        category: s.category ? { name: s.category.name ?? null } : null,
        listing: s.listing ? { title: s.listing.title ?? null, serviceType: s.listing.serviceType ?? null } : null,
        provider: s.provider ? { publicId: s.provider.publicId ?? null, displayName: s.provider.displayName ?? null } : null,
        pricing: s.pricing
          ? { pricingModel: s.pricing.pricingModel ?? null, basePrice: s.pricing.basePrice ?? null, currency: s.pricing.currency ?? null }
          : null,
        capturedAt: s.capturedAt ?? null,
      }
    : null;

const eventView = (e) => {
  let actor = null;
  if (e.actorUser) {
    actor = e.actorUser.deletedAt
      ? { publicId: e.actorUser.publicId, fullName: null, deleted: true }
      : { publicId: e.actorUser.publicId, fullName: e.actorUser.fullName, deleted: false };
  } else if (e.actorRole && e.actorRole !== 'SYSTEM') {
    // actor_user_id was cleared (ON DELETE SET NULL): the account no longer exists.
    actor = { publicId: null, fullName: null, deleted: true };
  }
  return {
    id: Number(e.id),
    eventType: e.eventType,
    fromStatus: e.fromStatus ?? null,
    toStatus: e.toStatus,
    actorRole: e.actorRole ?? null,
    actor,
    reason: e.reason ?? null,
    createdAt: iso(e.createdAt),
  };
};

const get = async ({ bookingId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.serviceBooking.findUnique({
    where: { id: BigInt(bookingId) },
    select: {
      ...LIST_SELECT,
      addressSnapshot: true,
      customerNote: true,
      statusReason: true,
      respondedAt: true,
      cancelledAt: true,
      cancelledBy: true,
      customer: { select: { publicId: true, fullName: true, deletedAt: true, status: true } },
      events: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          eventType: true,
          fromStatus: true,
          toStatus: true,
          actorRole: true,
          reason: true,
          metadata: true, // only to find the review; never returned
          createdAt: true,
          actorUser: { select: { publicId: true, fullName: true, deletedAt: true } },
        },
      },
    },
  });
  if (!row) throw bookingNotFound();

  const serviceSnap = parseJson(row.serviceSnapshot);
  const customer = personView(row.customer);
  const [payments, review] = await Promise.all([loadPayments(prisma, [row]), loadReview(prisma, row.events)]);
  return {
    booking: {
      ...toListItem(row),
      customer: customer ? { ...customer, accountStatus: row.customer.deletedAt ? null : row.customer.status ?? null } : null,
      statusReason: row.statusReason ?? null,
      respondedAt: iso(row.respondedAt),
      cancelledAt: iso(row.cancelledAt),
      cancelledBy: row.cancelledBy ?? null,
      customerNote: row.customerNote ?? null,
      payment: paymentView(row, payments.get(row.id)),
      commission: commissionView(payments.get(row.id)),
      review: reviewView(review),
    },
    serviceSnapshot: serviceSnapshotView(serviceSnap),
    addressSnapshot: addressSnapshotView(parseJson(row.addressSnapshot)),
    events: row.events.map(eventView),
  };
};

module.exports = { list, get, baseWhere };
