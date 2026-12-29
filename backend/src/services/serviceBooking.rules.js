// Service booking rules (Phase 6.8): settings, status lifecycle, snapshots and the
// customer / provider views. Pure functions (no database) except loadBookingSettings.
//
// Status lifecycle (service_bookings.status; REQUESTED is the "pending" state):
//   create                      -> REQUESTED   (customer)
//   REQUESTED -> ACCEPTED                      (provider; listing still bookable, time not passed)
//   REQUESTED -> REJECTED                      (provider; optional reason)
//   REQUESTED -> CANCELLED                     (customer; any time)
//   ACCEPTED  -> CANCELLED                     (customer; until cancelCutoffMinutes before scheduledAt)
//   ACCEPTED  -> CANCELLED                     (provider; reason required)
//   ACCEPTED  -> IN_PROGRESS                   (provider)
//   IN_PROGRESS -> COMPLETED                   (provider; with the final amount, paid in cash)
//   Admin (support, services/admin/bookingActions.service.js; reason required):
//   REQUESTED | ACCEPTED | IN_PROGRESS -> CANCELLED, ACCEPTED | IN_PROGRESS -> COMPLETED,
//   and correcting the final amount of a COMPLETED booking
//   COMPLETED -> DISPUTED                      (customer; once, within 72 hours)
//   DISPUTED  -> COMPLETED                     (admin settles the complaint)
//   Rescheduling (customer; same time limit as cancelling) sets the new time and always
//   returns to REQUESTED: the provider has to accept the new time.
const { getPrisma } = require('../config/prisma');
const { formatAddress } = require('./customerAddress.service');
const { parseJsonArray } = require('./admin/serviceCatalog.service');

// ---- Settings: platform_settings row 'service_booking' (optional) ------------------
// No row -> these defaults. A stored value is used only when every field is valid.
const BOOKING_SETTINGS_KEY = 'service_booking';
const DEFAULT_BOOKING_SETTINGS = Object.freeze({
  minLeadMinutes: 30, // earliest booking: now + 30 minutes
  maxAdvanceDays: 30, // latest booking: now + 30 days
  cancelCutoffMinutes: 60, // an ACCEPTED booking can be cancelled until 60 min before it starts
  maxOpenRequests: 10, // REQUESTED bookings one customer may have at the same time
  slotMinutes: 60, // accepted bookings of one provider start at least this far apart (0 = no check)
});
const SETTING_LIMITS = {
  minLeadMinutes: [0, 7 * 24 * 60],
  maxAdvanceDays: [1, 365],
  cancelCutoffMinutes: [0, 7 * 24 * 60],
  maxOpenRequests: [1, 100],
  slotMinutes: [0, 24 * 60],
};
const CACHE_TTL_MS = 60 * 1000;
let settingsCache = null;

const resolveBookingSettings = (stored) => {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return { ...DEFAULT_BOOKING_SETTINGS };
  const out = { ...DEFAULT_BOOKING_SETTINGS };
  for (const [key, [min, max]] of Object.entries(SETTING_LIMITS)) {
    if (stored[key] === undefined) continue;
    const v = stored[key];
    if (!Number.isInteger(v) || v < min || v > max) return { ...DEFAULT_BOOKING_SETTINGS }; // invalid -> defaults
    out[key] = v;
  }
  return out;
};

const loadBookingSettings = async (deps = {}) => {
  if (deps.bookingSettings) return deps.bookingSettings;
  const now = Date.now();
  if (settingsCache && settingsCache.expiresAt > now) return settingsCache.value;
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.platformSetting.findUnique({ where: { settingKey: BOOKING_SETTINGS_KEY }, select: { settingValue: true } });
  let parsed = null;
  try {
    parsed = row ? JSON.parse(row.settingValue) : null;
  } catch {
    console.error('[booking-settings] stored value is not valid JSON; using defaults');
  }
  const value = resolveBookingSettings(parsed);
  settingsCache = { value, expiresAt: now + CACHE_TTL_MS };
  return value;
};
const clearBookingSettingsCache = () => {
  settingsCache = null;
};

// ---- Lifecycle --------------------------------------------------------------------
const OPEN_STATUSES = ['REQUESTED', 'ACCEPTED'];
const EVENT_TYPES = Object.freeze({
  CREATED: 'BOOKING_CREATED',
  ACCEPTED: 'BOOKING_ACCEPTED',
  REJECTED: 'BOOKING_REJECTED',
  STARTED: 'BOOKING_STARTED',
  PROGRESS_UPDATED: 'BOOKING_PROGRESS_UPDATED',
  COMPLETED: 'BOOKING_COMPLETED',
  CANCELLED: 'BOOKING_CANCELLED',
  AMOUNT_CORRECTED: 'BOOKING_AMOUNT_CORRECTED',
  RESCHEDULED: 'BOOKING_RESCHEDULED',
  QUOTE_SENT: 'BOOKING_QUOTE_SENT',
  QUOTE_ACCEPTED: 'BOOKING_QUOTE_ACCEPTED',
  QUOTE_REJECTED: 'BOOKING_QUOTE_REJECTED',
  CASH_RECEIVED: 'BOOKING_CASH_RECEIVED',
  REVIEWED: 'BOOKING_REVIEWED',
  REVIEW_REMOVED: 'BOOKING_REVIEW_REMOVED',
  DISPUTED: 'BOOKING_DISPUTED',
  DISPUTE_RESOLVED: 'BOOKING_DISPUTE_RESOLVED',
  ON_THE_WAY: 'BOOKING_ON_THE_WAY',
  REMINDED: 'BOOKING_REMINDED', // bookingJobs.service.js; not shown in the app
  CHAT_STARTED: 'BOOKING_CHAT_STARTED', // links the chat (bookingChat.service.js); not shown in the app
});
const TRANSITIONS = Object.freeze({
  ACCEPT: { from: ['REQUESTED'], to: 'ACCEPTED', actorRole: 'SERVICE_PROVIDER', eventType: EVENT_TYPES.ACCEPTED },
  REJECT: { from: ['REQUESTED'], to: 'REJECTED', actorRole: 'SERVICE_PROVIDER', eventType: EVENT_TYPES.REJECTED },
  START: { from: ['ACCEPTED'], to: 'IN_PROGRESS', actorRole: 'SERVICE_PROVIDER', eventType: EVENT_TYPES.STARTED },
  COMPLETE: { from: ['IN_PROGRESS'], to: 'COMPLETED', actorRole: 'SERVICE_PROVIDER', eventType: EVENT_TYPES.COMPLETED },
  PROVIDER_CANCEL: { from: ['ACCEPTED'], to: 'CANCELLED', actorRole: 'SERVICE_PROVIDER', eventType: EVENT_TYPES.CANCELLED },
  CANCEL: { from: ['REQUESTED', 'ACCEPTED'], to: 'CANCELLED', actorRole: 'CUSTOMER', eventType: EVENT_TYPES.CANCELLED },
  ADMIN_CANCEL: { from: ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'], to: 'CANCELLED', actorRole: 'ADMIN', eventType: EVENT_TYPES.CANCELLED },
  SYSTEM_CANCEL: { from: ['REQUESTED'], to: 'CANCELLED', actorRole: 'SYSTEM', eventType: EVENT_TYPES.CANCELLED },
  ADMIN_COMPLETE: { from: ['ACCEPTED', 'IN_PROGRESS'], to: 'COMPLETED', actorRole: 'ADMIN', eventType: EVENT_TYPES.COMPLETED },
});

// Can the customer cancel now? { allowed, reason }
const cancellationCheck = (booking, now, settings) => {
  if (booking.status === 'REQUESTED') return { allowed: true };
  if (booking.status === 'ACCEPTED') {
    const deadline = new Date(new Date(booking.scheduledAt).getTime() - settings.cancelCutoffMinutes * 60 * 1000);
    if (now.getTime() <= deadline.getTime()) return { allowed: true, deadline };
    return { allowed: false, reason: 'CANCELLATION_WINDOW_CLOSED', deadline };
  }
  return { allowed: false, reason: 'INVALID_BOOKING_TRANSITION' };
};

// ---- After completion ---------------------------------------------------------------
const QUOTABLE_STATUSES = ['ACCEPTED', 'IN_PROGRESS']; // QUOTE bookings: when a price can be offered and accepted
const PAYABLE_STATUSES = ['COMPLETED', 'DISPUTED'];
const CASH_PAYMENT = Object.freeze({ purpose: 'SERVICE_BOOKING', gateway: 'CASH' }); // + referenceId = booking id
const DISPUTE_WINDOW_HOURS = 72;

// The tabs of "My Bookings". A booking with an open complaint is not settled yet: ongoing.
const BOOKING_GROUPS = {
  ongoing: ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS', 'DISPUTED'],
  completed: ['COMPLETED'],
  cancelled: ['CANCELLED', 'REJECTED'],
};

const hasEvent = (events, type) => events.some((e) => e.eventType === type);
const canReview = (booking, events) => booking.status === 'COMPLETED' && !hasEvent(events, EVENT_TYPES.REVIEWED);
const canDispute = (booking, events, now) => {
  if (booking.status !== 'COMPLETED' || hasEvent(events, EVENT_TYPES.DISPUTED)) return false;
  const completed = events.find((e) => e.eventType === EVENT_TYPES.COMPLETED);
  return Boolean(completed) && now.getTime() - new Date(completed.createdAt).getTime() <= DISPUTE_WINDOW_HOURS * 60 * 60 * 1000;
};

// ---- Chat (bookingChat.service.js) -----------------------------------------------------
const CHAT_AFTER_COMPLETION_HOURS = 72;

const canChat = (booking, events, now) => {
  if (['ACCEPTED', 'IN_PROGRESS', 'DISPUTED'].includes(booking.status)) return true;
  if (booking.status !== 'COMPLETED') return false;
  const completed = events.find((e) => e.eventType === EVENT_TYPES.COMPLETED);
  return Boolean(completed) && now.getTime() - new Date(completed.createdAt).getTime() <= CHAT_AFTER_COMPLETION_HOURS * 60 * 60 * 1000;
};

// conversations.id of the booking's chat, or null before the first message.
const conversationIdOf = (events) => {
  const event = events.find((e) => e.eventType === EVENT_TYPES.CHAT_STARTED);
  const id = event && parseJson(event.metadata)?.conversationId;
  return id ? BigInt(id) : null;
};

// ---- Live location (bookingLocation.service.js) ----------------------------------------
const LOCATION_WINDOW_HOURS = Object.freeze({ before: 2, after: 4 }); // around scheduledAt

const canShareLocation = (booking, now) => {
  const hours = (now.getTime() - new Date(booking.scheduledAt).getTime()) / (60 * 60 * 1000);
  return booking.status === 'ACCEPTED' && hours >= -LOCATION_WINDOW_HOURS.before && hours <= LOCATION_WINDOW_HOURS.after;
};

// ---- Money / numbers --------------------------------------------------------------
const money = (v) => {
  if (v === null || v === undefined) return null;
  const n = Number(typeof v === 'object' && v.toString ? v.toString() : v);
  return Number.isFinite(n) ? n.toFixed(2) : null;
};
const num = (v) => (v === null || v === undefined ? null : Number(typeof v === 'object' && v.toString ? v.toString() : v));
const iso = (d) => (d instanceof Date ? d.toISOString() : d ? new Date(d).toISOString() : null);

// The listing's price kept with the booking. Never a payable amount.
//   FIXED -> price, HOURLY -> hourly rate, FREE -> 0.00, QUOTE -> null (the quote comes later).
const listedPriceFor = (pricingModel, basePrice) => {
  if (pricingModel === 'FREE') return '0.00';
  if (pricingModel === 'QUOTE') return null;
  return money(basePrice);
};

// ---- Snapshots (written ONCE at creation; never regenerated) ----------------------
const buildAddressSnapshot = (address, customer, capturedAt) => ({
  version: 1,
  sourceAddressId: Number(address.id),
  label: address.label ? String(address.label).toUpperCase() : null,
  contactName: address.recipientName || customer.fullName,
  contactPhone: address.phone || customer.phone || null,
  recipientName: address.recipientName ?? null,
  phone: address.phone ?? null,
  addressLine1: address.addressLine1,
  addressLine2: address.addressLine2 ?? null,
  landmark: address.landmark ?? null,
  city: address.city,
  district: address.district ?? null,
  state: address.state,
  postalCode: address.postalCode ?? null,
  countryCode: address.countryCode || 'IN',
  latitude: num(address.latitude),
  longitude: num(address.longitude),
  formattedAddress: formatAddress(address),
  capturedAt: iso(capturedAt),
});

const buildServiceSnapshot = ({ catalog, listing, providerUser }, capturedAt) => ({
  version: 1,
  catalog: { publicId: catalog.publicId, name: catalog.name, slug: catalog.slug },
  category: catalog.category ? { id: Number(catalog.category.id), name: catalog.category.name } : null,
  listing: { id: Number(listing.id), title: listing.title, slug: listing.slug, serviceType: listing.serviceType },
  provider: { publicId: providerUser.publicId, displayName: providerUser.fullName },
  pricing: { pricingModel: listing.pricingModel, basePrice: money(listing.basePrice), currency: listing.currency },
  details: {
    description: catalog.description ?? null,
    includedServices: parseJsonArray(catalog.includedServices),
    excludedServices: parseJsonArray(catalog.excludedServices),
    additionalCharges: parseJsonArray(catalog.additionalCharges),
    termsAndConditions: catalog.termsAndConditions ?? null,
    serviceInstructions: catalog.serviceInstructions ?? null,
  },
  capturedAt: iso(capturedAt),
});

const parseJson = (text) => {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

// ---- Views ------------------------------------------------------------------------
const pricingView = (row) => ({
  pricingModel: row.pricingModel,
  listedPrice: money(row.listedPrice),
  currency: row.currency || 'INR',
  quotedAmount: money(row.quotedAmount),
  finalAmount: money(row.finalAmount),
  // What listedPrice means for this pricing model.
  note:
    row.pricingModel === 'HOURLY'
      ? 'Hourly rate at booking time; the total depends on the time worked.'
      : row.pricingModel === 'QUOTE'
        ? row.quotedAmount === null || row.quotedAmount === undefined
          ? 'The provider will send a quote; no price is fixed yet.'
          : 'Quoted price accepted by the customer.'
        : row.pricingModel === 'FREE'
          ? 'Free service.'
          : 'Listed price at booking time.',
});

// null until there is something to pay. payment: the CASH row of `payments`, if any.
const paymentView = (row, payment) => {
  if (payment) return { method: 'CASH', status: 'PAID', amount: money(payment.amount), paidAt: iso(payment.paidAt) };
  if (!PAYABLE_STATUSES.includes(row.status) || !(Number(row.finalAmount) > 0)) return null;
  return { method: 'CASH', status: 'PENDING', amount: money(row.finalAmount), paidAt: null };
};

// The platform's share of a recorded payment: for the provider and admins, never the customer.
const commissionView = (payment) =>
  payment?.commission
    ? {
        percent: money(payment.commission.commissionPercentSnapshot),
        amount: money(payment.commission.commissionAmount),
        netAmount: money(payment.commission.netAmount),
      }
    : null;

const reviewView = (r) => (r ? { rating: r.rating, comment: r.comment ?? null, createdAt: iso(r.createdAt) } : null);

// The booking shown next to a customer's own review.
const reviewedBookingView = (row) => {
  if (!row) return null;
  const service = parseJson(row.serviceSnapshot);
  return {
    id: Number(row.id),
    bookingCode: row.bookingCode,
    scheduledAt: iso(row.scheduledAt),
    service: serviceView(service),
    provider: service?.provider ? { publicId: service.provider.publicId, displayName: service.provider.displayName } : null,
  };
};

// The latest quote of a QUOTE booking (null before the first one).
const quoteView = (q) => (q ? { id: Number(q.id), amount: money(q.amount), details: q.details ?? null, status: q.status, createdAt: iso(q.createdAt) } : null);

const serviceView = (snap) =>
  snap
    ? {
        publicId: snap.catalog?.publicId ?? null,
        name: snap.catalog?.name ?? null,
        category: snap.category ? { name: snap.category.name } : null,
        listingTitle: snap.listing?.title ?? null,
      }
    : null;

const statusView = (row) => ({
  status: row.status,
  statusReason: row.statusReason ?? null,
  respondedAt: iso(row.respondedAt),
  cancelledAt: iso(row.cancelledAt),
  cancelledBy: row.cancelledBy ?? null,
});

const addressView = (a) =>
  a && {
    label: a.label,
    contactName: a.contactName,
    contactPhone: a.contactPhone,
    addressLine1: a.addressLine1,
    addressLine2: a.addressLine2,
    landmark: a.landmark,
    city: a.city,
    district: a.district,
    state: a.state,
    postalCode: a.postalCode,
    countryCode: a.countryCode,
    latitude: a.latitude,
    longitude: a.longitude,
    formattedAddress: a.formattedAddress,
  };

// Area only: what a provider sees before accepting (and after rejecting / cancellation).
const areaView = (a) =>
  a && {
    locality: a.addressLine2,
    city: a.city,
    district: a.district,
    state: a.state,
    postalCode: a.postalCode,
    countryCode: a.countryCode,
  };

// From acceptance on, both sides see each other's contact details: the provider the full
// address and the customer's phone, the customer the provider's phone.
const CONTACT_SHARED = new Set(['ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'DISPUTED']);

const eventView = (e) => ({
  id: Number(e.id),
  eventType: e.eventType,
  fromStatus: e.fromStatus ?? null,
  toStatus: e.toStatus,
  actorRole: e.actorRole,
  reason: e.reason ?? null,
  createdAt: iso(e.createdAt),
});
const HIDDEN_EVENTS = new Set([EVENT_TYPES.CHAT_STARTED, EVENT_TYPES.REMINDED]);
const historyView = (events) => events.filter((e) => !HIDDEN_EVENTS.has(e.eventType)).map(eventView);

// providerPhone: the provider's CURRENT number (not a snapshot), shown only once accepted.
const toCustomerBookingDto = (row, { now, settings, events, providerPhone = null, payment, review, quote, unreadMessages = 0 } = {}) => {
  const service = parseJson(row.serviceSnapshot);
  const address = parseJson(row.addressSnapshot);
  const cancel = cancellationCheck(row, now, settings);
  return {
    id: Number(row.id),
    bookingCode: row.bookingCode,
    ...statusView(row),
    scheduledAt: iso(row.scheduledAt),
    service: serviceView(service),
    provider: service?.provider
      ? {
          publicId: service.provider.publicId,
          displayName: service.provider.displayName,
          phone: CONTACT_SHARED.has(row.status) ? providerPhone : null,
        }
      : null,
    address: addressView(address),
    pricing: pricingView(row),
    customerNote: row.customerNote ?? null,
    payment: paymentView(row, payment),
    canTrackProvider: canShareLocation(row, now),
    canCancel: cancel.allowed,
    canReschedule: cancel.allowed, // same time limit
    cancelDeadline: row.status === 'ACCEPTED' && cancel.deadline ? iso(cancel.deadline) : null,
    // Detail only (needs the events).
    ...(Array.isArray(events)
      ? {
          canReview: canReview(row, events),
          canDispute: canDispute(row, events, now),
          canChat: canChat(row, events, now),
          unreadMessages,
          canDecideQuote: quote?.status === 'PENDING' && QUOTABLE_STATUSES.includes(row.status),
          quote: quoteView(quote),
          review: reviewView(review),
          events: historyView(events),
        }
      : {}),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
};

const firstName = (name) => (name ? String(name).trim().split(/\s+/)[0] : null);

const toProviderBookingDto = (row, { now, events, payment, review, quote, unreadMessages = 0 } = {}) => {
  const service = parseJson(row.serviceSnapshot);
  const address = parseJson(row.addressSnapshot);
  const full = CONTACT_SHARED.has(row.status);
  const open = row.status === 'REQUESTED' && new Date(row.scheduledAt).getTime() > now.getTime();
  return {
    id: Number(row.id),
    bookingCode: row.bookingCode,
    ...statusView(row),
    scheduledAt: iso(row.scheduledAt),
    service: serviceView(service),
    customer: full
      ? { name: address?.contactName ?? null, phone: address?.contactPhone ?? null }
      : { name: firstName(address?.contactName) },
    // Full address and map location only once the provider has accepted.
    address: full ? addressView(address) : null,
    area: full ? null : areaView(address),
    pricing: pricingView(row),
    customerNote: row.customerNote ?? null,
    payment: paymentView(row, payment),
    commission: commissionView(payment),
    canAccept: open,
    canReject: row.status === 'REQUESTED',
    canShareLocation: canShareLocation(row, now),
    canStart: row.status === 'ACCEPTED',
    canUpdateProgress: row.status === 'IN_PROGRESS',
    canSendQuote: row.pricingModel === 'QUOTE' && QUOTABLE_STATUSES.includes(row.status),
    canComplete: row.status === 'IN_PROGRESS' && (row.pricingModel !== 'QUOTE' || money(row.quotedAmount) !== null),
    canCancel: row.status === 'ACCEPTED',
    canMarkCashReceived: paymentView(row, payment)?.status === 'PENDING',
    ...(Array.isArray(events)
      ? { canChat: canChat(row, events, now), unreadMessages, quote: quoteView(quote), review: reviewView(review), events: historyView(events) }
      : {}),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
};

module.exports = {
  BOOKING_SETTINGS_KEY,
  DEFAULT_BOOKING_SETTINGS,
  SETTING_LIMITS,
  OPEN_STATUSES,
  EVENT_TYPES,
  TRANSITIONS,
  CONTACT_SHARED,
  QUOTABLE_STATUSES,
  PAYABLE_STATUSES,
  CASH_PAYMENT,
  DISPUTE_WINDOW_HOURS,
  canReview,
  canDispute,
  canChat,
  canShareLocation,
  conversationIdOf,
  paymentView,
  commissionView,
  reviewView,
  reviewedBookingView,
  BOOKING_GROUPS,
  resolveBookingSettings,
  loadBookingSettings,
  clearBookingSettingsCache,
  cancellationCheck,
  listedPriceFor,
  buildAddressSnapshot,
  buildServiceSnapshot,
  parseJson,
  toCustomerBookingDto,
  toProviderBookingDto,
  money,
};
