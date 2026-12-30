// Phase 6.8 - Service booking management.
// NO DATABASE: runs under NODE_ENV=test, where every database entry point refuses to
// connect (single-database policy). Prisma is replaced by an in-memory store that also
// imitates the two database behaviours the service relies on:
//   * SELECT ... FROM users ... FOR UPDATE  -> a per-customer lock held until the
//     transaction ends (so simultaneous requests of one customer run one after another)
//   * a failed transaction undoes ONLY its own writes (so interleaved transactions behave
//     like InnoDB transactions under the conditional-UPDATE pattern).
// For the HTTP tests the login check is replaced by a header stub (X-Test-User /
// X-Test-Roles / X-Active-Role); the real routers, validators, requireRole, controllers,
// services and error handler are used. No real database integration test ran.
//
//   node --test tests/serviceBookings.test.js      (part of `npm run test:safe`)
const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');

const dec = (v) => ({ toString: () => String(v) });
const NOW = new Date('2026-12-16T12:00:00Z');
const LATER = '2026-12-18T10:00:00+05:30'; // 2026-12-18T04:30:00Z
const SETTINGS = { minLeadMinutes: 30, maxAdvanceDays: 30, cancelCutoffMinutes: 60, maxOpenRequests: 10, slotMinutes: 60 };

// ---- Fixtures -------------------------------------------------------------------
const SVC = '22222222-2222-4222-8222-000000000001'; // AC Repair (bookable)
const SVC2 = '22222222-2222-4222-8222-000000000002'; // Plumbing (bookable)
const SVC3 = '22222222-2222-4222-8222-000000000003'; // category inactive
const SVC4 = '22222222-2222-4222-8222-000000000004'; // unpublished
const pub = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;

const A = 501n; // customer A
const B = 502n; // customer B

const fixtures = () => {
  const cat = { id: 2n, name: 'Home Appliances', slug: 'home-appliances', isActive: true, categoryType: 'SERVICE' };
  const catalogs = [
    { id: 7n, publicId: SVC, name: 'AC Repair', slug: 'ac-repair', description: null, imageUrl: null, status: 'ACTIVE', isPublished: true, category: cat },
    { id: 8n, publicId: SVC2, name: 'Plumbing', slug: 'plumbing', description: null, imageUrl: null, status: 'ACTIVE', isPublished: true, category: cat },
    { id: 9n, publicId: SVC3, name: 'Old', slug: 'old', description: null, imageUrl: null, status: 'ACTIVE', isPublished: true, category: { ...cat, id: 3n, isActive: false } },
    { id: 10n, publicId: SVC4, name: 'Draft', slug: 'draft', description: null, imageUrl: null, status: 'ACTIVE', isPublished: false, category: cat },
  ];
  // providers: n -> users.id 600+n, provider_profiles.id 70+n, public id pub(n)
  const providers = [];
  const listings = [];
  const roles = [];
  const addProvider = (n, { userStatus = 'ACTIVE', verification = 'APPROVED', role = true, deletedAt = null } = {}) => {
    providers.push({
      id: BigInt(600 + n),
      publicId: pub(n),
      fullName: `Provider ${n}`,
      phone: `+91900000000${n}`,
      status: userStatus,
      deletedAt,
      providerProfile: { id: BigInt(70 + n), userId: BigInt(600 + n), verificationStatus: verification, contactPhone: n === 2 ? '+918888888882' : null },
    });
    if (role) roles.push({ userId: BigInt(600 + n), roleId: 4n, role: { roleKey: 'SERVICE_PROVIDER' } });
  };
  const addListing = (id, n, catalogId, over = {}) =>
    listings.push({
      id: BigInt(id),
      providerId: BigInt(70 + n),
      serviceCatalogId: BigInt(catalogId),
      title: `Listing ${id}`,
      slug: `listing-${id}`,
      serviceType: 'LOCAL',
      status: 'PUBLISHED',
      approvedAt: new Date('2026-12-01T00:00:00Z'),
      pricingModel: 'FIXED',
      basePrice: dec('500.00'),
      currency: 'INR',
      ...over,
    });
  addProvider(1);
  addListing(81, 1, 7);
  addListing(91, 1, 8);
  addProvider(2);
  addListing(82, 2, 7, { pricingModel: 'HOURLY', basePrice: dec('300.00') });
  addProvider(3, { verification: 'PENDING' });
  addListing(83, 3, 7);
  addProvider(4, { userStatus: 'SUSPENDED' });
  addListing(84, 4, 7);
  addProvider(5);
  addListing(85, 5, 7, { status: 'PAUSED' });
  addProvider(6);
  addListing(86, 6, 7, { pricingModel: 'QUOTE', basePrice: dec('199.00') });
  addProvider(7);
  addListing(87, 7, 7, { pricingModel: 'FREE', basePrice: null });
  addProvider(8, { role: false });
  addListing(88, 8, 7);
  addProvider(9); // approved provider WITHOUT a listing for SVC
  addListing(99, 9, 8);
  addProvider(10, { userStatus: 'ACTIVE', deletedAt: new Date('2026-12-02T00:00:00Z') });
  addListing(100, 10, 7);
  addListing(101, 1, 9); // provider 1 also lists the inactive-category service

  const users = [
    { id: A, publicId: 'cust-a', fullName: 'Asha Roy', phone: '+919811111111', status: 'ACTIVE', deletedAt: null, providerProfile: null },
    { id: B, publicId: 'cust-b', fullName: 'Bikram Das', phone: null, status: 'ACTIVE', deletedAt: null, providerProfile: null },
    ...providers,
  ];
  const address = (id, userId, over = {}) => ({
    id: BigInt(id),
    userId,
    label: 'HOME',
    recipientName: null,
    phone: null,
    addressLine1: `House ${id}, Lake Road`,
    addressLine2: 'Salt Lake',
    landmark: 'City Centre',
    city: 'Kolkata',
    district: 'North 24 Parganas',
    state: 'West Bengal',
    postalCode: '700091',
    countryCode: 'IN',
    latitude: dec('22.5726'),
    longitude: dec('88.3639'),
    isDefault: false,
    ...over,
  });
  const addresses = [
    address(1, A, { isDefault: true }),
    address(2, A, { latitude: null, longitude: null }),
    address(3, B, { isDefault: true, recipientName: 'B Home', phone: '+919822222222' }),
  ];
  return { catalogs, users, listings, roles, addresses };
};

// ---- In-memory Prisma -----------------------------------------------------------
const isOp = (c) => c && typeof c === 'object' && !(c instanceof Date) && ['in', 'gte', 'lte', 'gt', 'lt', 'not'].some((k) => k in c);
const same = (a, b) => (a instanceof Date || b instanceof Date ? new Date(a).getTime() === new Date(b).getTime() : a === b);
const match = (row, where = {}) =>
  Object.entries(where).every(([k, cond]) => {
    if (k === 'OR') return cond.some((c) => match(row, c));
    if (k === 'AND') return cond.every((c) => match(row, c));
    const v = row ? row[k] : undefined;
    if (isOp(cond)) {
      if (typeof v === 'bigint' && (('gt' in cond && !(v > cond.gt)) || ('lt' in cond && !(v < cond.lt)))) return false;
      if (typeof v === 'bigint' && ('gt' in cond || 'lt' in cond)) return true;
      if ('in' in cond && !cond.in.some((c) => same(v, c))) return false;
      if ('gte' in cond && !(new Date(v) >= cond.gte)) return false;
      if ('gt' in cond && !(new Date(v) > cond.gt)) return false;
      if ('lt' in cond && !(new Date(v) < cond.lt)) return false;
      if ('not' in cond && same(v, cond.not)) return false;
      if ('lte' in cond && !(new Date(v) <= cond.lte)) return false;
      return true;
    }
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) return match(v, cond);
    return same(v, cond);
  });
const sortRows = (rows, orderBy) => {
  const order = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
  return [...rows].sort((a, b) => {
    for (const o of order) {
      const [k, dir] = Object.entries(o)[0];
      const av = a[k] instanceof Date ? a[k].getTime() : a[k];
      const bv = b[k] instanceof Date ? b[k].getTime() : b[k];
      if (av !== bv) return (av < bv ? -1 : 1) * (dir === 'desc' ? -1 : 1);
    }
    return 0;
  });
};
const tick = () => new Promise((r) => setImmediate(r));

const makeDb = (over = {}) => {
  const data = { ...fixtures(), bookings: [], events: [], notifications: [], payments: [], reviews: [], quotes: [], hours: [], participants: [], messages: [], locations: [], ...over };
  let clock = NOW.getTime(); // each message one second after the previous one
  const uncovered = new Set(); // listing ids whose coverage does not include the address
  const rawQueries = [];
  const lockWaiters = new Map(); // user id -> promise chain
  let nextBookingId = 9000n;
  let nextEventId = 1n;
  let createHook = null;

  const readers = {
    serviceCatalog: {
      findFirst: async ({ where }) => data.catalogs.find((c) => match(c, where)) || null,
    },
    user: {
      findUnique: async ({ where }) => data.users.find((u) => match(u, where)) || null,
    },
    providerProfile: {
      findUnique: async ({ where }) => {
        const u = data.users.find((x) => x.providerProfile && match(x.providerProfile, where));
        return u ? u.providerProfile : null;
      },
      findMany: async ({ where }) =>
        data.users.filter((x) => x.providerProfile && match(x.providerProfile, where)).map((x) => ({ ...x.providerProfile, user: { phone: x.phone, deletedAt: x.deletedAt } })),
      update: async ({ where, data: d }) => Object.assign(data.users.find((x) => x.providerProfile?.id === where.id).providerProfile, d),
    },
    payment: {
      findFirst: async ({ where }) => data.payments.find((p) => match(p, where)) || null,
      findMany: async ({ where }) => data.payments.filter((p) => match(p, where)),
      create: async ({ data: d }) => {
        const row = { id: BigInt(data.payments.length + 1), ...d };
        data.payments.push(row);
        return row;
      },
    },
    commissionRule: { findFirst: async () => data.commissionRule || null },
    commission: { create: async ({ data: d }) => (data.payments.find((p) => p.id === d.paymentId).commission = d) },
    providerWorkingHour: {
      findMany: async ({ where, orderBy }) => sortRows(data.hours.filter((h) => match(h, where)), orderBy),
      deleteMany: async ({ where }) => (data.hours = data.hours.filter((h) => !match(h, where))),
      createMany: async ({ data: rows }) => data.hours.push(...rows),
    },
    serviceQuote: {
      findFirst: async ({ where, orderBy }) => sortRows(data.quotes.filter((q) => match(q, where)), orderBy)[0] || null,
      create: async ({ data: d }) => {
        const row = { id: BigInt(data.quotes.length + 1), createdAt: new Date(NOW), ...d };
        data.quotes.push(row);
        return { ...row };
      },
      updateMany: async ({ where, data: d }) => data.quotes.filter((q) => match(q, where)).forEach((q) => Object.assign(q, d)),
    },
    review: {
      findUnique: async ({ where }) => data.reviews.find((r) => match(r, where)) || null,
      create: async ({ data: d }) => {
        const row = { id: BigInt(data.reviews.length + 1), createdAt: new Date(NOW), ...d };
        data.reviews.push(row);
        return row;
      },
      aggregate: async ({ where }) => {
        const rows = data.reviews.filter((r) => match(r, where));
        return { _count: { _all: rows.length }, _avg: { rating: rows.length ? rows.reduce((s, r) => s + r.rating, 0) / rows.length : null } };
      },
      count: async ({ where }) => data.reviews.filter((r) => match(r, where)).length,
      findMany: async ({ where, orderBy, skip, take }) =>
        sortRows(data.reviews.filter((r) => match(r, where)), orderBy)
          .slice(skip, skip + take)
          .map((r) => ({ ...r, reviewerUser: data.users.find((u) => u.id === r.reviewerUserId) })),
    },
    serviceBookingLocation: {
      findUnique: async ({ where }) => data.locations.find((l) => match(l, where)) || null,
      updateMany: async ({ where, data: d }) => {
        const rows = data.locations.filter((l) => match(l, where));
        rows.forEach((l) => Object.assign(l, d));
        return { count: rows.length };
      },
      upsert: async ({ where, create, update }) => {
        const row = data.locations.find((l) => match(l, where));
        if (row) Object.assign(row, update);
        else data.locations.push({ ...create });
      },
      deleteMany: async ({ where }) => (data.locations = data.locations.filter((l) => !match(l, where))),
    },
    conversation: {
      create: async ({ data: d }) => {
        const id = BigInt(300 + data.participants.length);
        data.participants.push(...d.conversationParticipants.create.map((p) => ({ conversationId: id, lastReadAt: null, ...p })));
        return { id };
      },
    },
    conversationParticipant: {
      findFirst: async ({ where }) => data.participants.find((p) => match(p, where)) || null,
      updateMany: async ({ where, data: d }) => data.participants.filter((p) => match(p, where)).forEach((p) => Object.assign(p, d)),
    },
    message: {
      findFirst: async ({ where }) => data.messages.find((m) => match(m, where)) || null,
      findMany: async ({ where, orderBy, take }) => sortRows(data.messages.filter((m) => match(m, where)), orderBy).slice(0, take),
      count: async ({ where }) => data.messages.filter((m) => match(m, where)).length,
      create: async ({ data: d }) => {
        const row = { id: BigInt(data.messages.length + 1), createdAt: new Date((clock += 1000)), deletedAt: null, ...d };
        data.messages.push(row);
        return row;
      },
    },
    notification: {
      create: async ({ data: d }) => {
        data.notifications.push(d);
        return d;
      },
    },
    userRole: { findFirst: async ({ where }) => data.roles.find((r) => match(r, where)) || null },
    userAddress: { findFirst: async ({ where }) => (data.addresses.find((a) => match(a, where)) ? { ...data.addresses.find((a) => match(a, where)) } : null) },
    serviceListing: {
      findFirst: async ({ where }) => data.listings.find((l) => match(l, where)) || null,
      findUnique: async ({ where }) => {
        const l = data.listings.find((x) => match(x, where));
        return l ? { ...l, serviceCatalog: data.catalogs.find((c) => c.id === l.serviceCatalogId) } : null;
      },
    },
    platformSetting: { findUnique: async () => null },
  };

  // Bookings with their events, for the `events: { none }` filter.
  const bookingMatch = (b, { events, ...where }) => match(b, where) && !(events && data.events.some((e) => e.bookingId === b.id && match(e, events.none)));
  const bookingApi = (journal) => ({
    findFirst: async ({ where }) => {
      await tick();
      const r = data.bookings.find((b) => match(b, where));
      return r ? { ...r } : null;
    },
    findMany: async ({ where, orderBy, skip = 0, take = Infinity }) =>
      sortRows(data.bookings.filter((b) => bookingMatch(b, where)), orderBy)
        .slice(skip, skip + take)
        .map((r) => ({ ...r })),
    count: async ({ where }) => data.bookings.filter((b) => bookingMatch(b, where)).length,
    create: async ({ data: d }) => {
      if (!journal) throw new Error('booking created outside a transaction');
      if (createHook) await createHook(d);
      await tick();
      if (d.idempotencyKey && data.bookings.some((b) => b.customerId === d.customerId && b.idempotencyKey === d.idempotencyKey)) {
        const err = new Error('Unique constraint failed');
        err.code = 'P2002';
        throw err;
      }
      const row = { id: nextBookingId++, quotedAmount: null, finalAmount: null, statusReason: null, respondedAt: null, cancelledAt: null, cancelledBy: null, createdAt: new Date(NOW), updatedAt: new Date(NOW), ...d };
      data.bookings.push(row);
      journal.push(() => (data.bookings = data.bookings.filter((b) => b !== row)));
      return { ...row };
    },
    updateMany: async ({ where, data: d }) => {
      if (!journal) throw new Error('booking updated outside a transaction');
      await tick();
      const rows = data.bookings.filter((b) => match(b, where));
      for (const r of rows) {
        const before = { ...r };
        Object.assign(r, d, { updatedAt: new Date(NOW) });
        journal.push(() => Object.assign(r, before));
      }
      return { count: rows.length };
    },
  });
  const eventApi = (journal) => ({
    findFirst: async ({ where, orderBy }) => sortRows(data.events.filter((e) => match(e, where)), orderBy)[0] || null,
    findMany: async ({ where, orderBy }) =>
      sortRows(
        data.events.map((e) => ({ ...e, booking: data.bookings.find((b) => b.id === e.bookingId) })).filter((e) => match(e, where)),
        orderBy
      ),
    create: async ({ data: d }) => {
      if (!journal) throw new Error('event written outside a transaction');
      const row = { id: nextEventId++, createdAt: new Date(NOW), ...d };
      data.events.push(row);
      journal.push(() => (data.events = data.events.filter((e) => e !== row)));
      return row;
    },
  });

  const prisma = {
    ...readers,
    serviceBooking: bookingApi(null),
    serviceBookingEvent: eventApi(null),
    // Coverage query (Prisma.sql object) from discovery/query.js.
    $queryRaw: async (sql) => {
      rawQueries.push(sql);
      const listingId = sql.values.find((v) => typeof v === 'bigint' && data.listings.some((l) => l.id === v));
      return listingId && !uncovered.has(listingId) ? [{ listing_id: listingId, distance_m: 1500, area_id: null }] : [];
    },
    $transaction: async (fn) => {
      const journal = [];
      const held = [];
      const tx = {
        ...readers,
        serviceBooking: bookingApi(journal),
        serviceBookingEvent: eventApi(journal),
        // SELECT id FROM users WHERE id = ? FOR UPDATE  -> wait for the customer's lock.
        $queryRaw: async (strings, ...values) => {
          const key = String(values[0]);
          const previous = lockWaiters.get(key) || Promise.resolve();
          let release;
          const mine = new Promise((r) => (release = r));
          lockWaiters.set(key, previous.then(() => mine));
          await previous;
          held.push(release);
          return [];
        },
      };
      try {
        return await fn(tx);
      } catch (err) {
        journal.reverse().forEach((undo) => undo());
        throw err;
      } finally {
        held.forEach((r) => r());
      }
    },
  };
  return {
    prisma,
    data,
    uncovered,
    rawQueries,
    setCreateHook: (fn) => (createHook = fn),
  };
};

const rejectsWith = async (promise, statusCode, errorCode) => {
  let caught;
  await assert.rejects(promise, (err) => {
    caught = err;
    assert.equal(err.statusCode, statusCode, `status ${err.statusCode} (${err.errorCode}): ${err.message}`);
    if (errorCode) assert.equal(err.errorCode, errorCode);
    return true;
  });
  return caught;
};

// ---- Wire the stubs BEFORE the router / service modules are loaded ---------------
let currentDb = makeDb();
const prismaConfig = require('../src/config/prisma');
prismaConfig.getPrisma = () => currentDb.prisma;

// Discovery settings (radius cap) and booking settings without a database.
const settingsStore = require('../src/services/discovery/settingsStore');
const discoverySettings = require('../src/services/discovery/settings');
settingsStore.getDiscoverySettings = async () => ({ settings: discoverySettings.DEFAULT_DISCOVERY_SETTINGS });

const authMiddleware = require('../src/middleware/auth');
const realAuthenticateUser = authMiddleware.authenticateUser;
authMiddleware.authenticateUser = async (req, res, next) => {
  const user = req.get('X-Test-User');
  if (!user) return realAuthenticateUser(req, res, next); // the real check: 401 before any lookup
  req.auth = { userId: user, userPublicId: `u-${user}`, sessionId: 1, sessionPublicId: 's', sessionType: 'APP' };
  req.activeRoles = (req.get('X-Test-Roles') || 'CUSTOMER').split(',').filter(Boolean);
  const selected = req.get('X-Active-Role');
  if (selected) req.selectedRole = selected.toUpperCase();
  return next();
};

const config = require('../src/config/env');
const { signAccessToken } = require('../src/utils/tokens');
const validators = require('../src/validators/serviceBooking.validators');
const service = require('../src/services/serviceBooking.service');
const rules = require('../src/services/serviceBooking.rules');
const followUp = require('../src/services/bookingFollowUp.service');
const { calculate } = require('../src/services/commission.service');
const jobs = require('../src/services/bookingJobs.service');
const quotes = require('../src/services/bookingQuote.service');
const hours = require('../src/services/providerHours.service');
const chat = require('../src/services/bookingChat.service');
const location = require('../src/services/bookingLocation.service');
const errorHandler = require('../src/middleware/errorHandler');

const deps = (db, over = {}) => ({ prisma: db.prisma, now: () => NOW, bookingSettings: SETTINGS, ...over });
const body = (over = {}) => validators.createBookingBody.parse({ providerPublicId: pub(1), addressId: '1', scheduledAt: LATER, ...over });
const book = (db, over = {}, userId = A, publicId = SVC) => service.create({ userId, publicId, data: body(over) }, deps(db));
const provider = (n) => BigInt(600 + n); // provider n's users.id
const json = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? String(x) : x));

// =================================================================================
describe('Validators', () => {
  const create = (b) => validators.createBookingBody.safeParse({ providerPublicId: pub(1), addressId: 1, scheduledAt: LATER, ...b });
  const fields = (r) => r.error.issues.map((i) => i.path.join('.') || i.code);

  test('valid body; scheduledAt needs a time zone; note trimmed', () => {
    const r = create({ customerNote: '  AC not cooling  ' });
    assert.equal(r.success, true);
    assert.equal(r.data.scheduledAt.toISOString(), '2026-12-18T04:30:00.000Z');
    assert.equal(r.data.customerNote, 'AC not cooling');
    assert.deepEqual(fields(create({ scheduledAt: '2026-12-18T10:00:00' })), ['scheduledAt'], 'no time zone');
    assert.deepEqual(fields(create({ scheduledAt: 'tomorrow' })), ['scheduledAt']);
    assert.deepEqual(fields(create({ customerNote: 'x'.repeat(1001) })), ['customerNote']);
  });

  test('client cannot send price, customer, listing, status or commission', () => {
    for (const extra of [
      { price: 1 },
      { listedPrice: '1.00' },
      { finalAmount: 0 },
      { currency: 'USD' },
      { customerId: 502 },
      { userId: 502 },
      { listingId: 81 },
      { serviceId: 81 },
      { status: 'ACCEPTED' },
      { commission: 0 },
    ]) {
      const r = create(extra);
      assert.equal(r.success, false, json(extra));
      assert.equal(r.error.issues[0].code, 'unrecognized_keys');
    }
  });

  test('providerPublicId, addressId and idempotencyKey formats', () => {
    assert.deepEqual(fields(create({ providerPublicId: '81' })), ['providerPublicId']);
    assert.deepEqual(fields(create({ addressId: 0 })), ['addressId']);
    assert.deepEqual(fields(create({ addressId: 'abc' })), ['addressId']);
    assert.equal(create({ idempotencyKey: 'tap-123456' }).success, true);
    for (const bad of ['short', 'has space 123', 'x'.repeat(65), 'semi;colon1']) assert.deepEqual(fields(create({ idempotencyKey: bad })), ['idempotencyKey'], bad);
  });

  test('list query: status, dates, pagination limits', () => {
    const q = (x) => validators.bookingListQuery.safeParse(x);
    assert.deepEqual(q({}).data, { page: 1, pageSize: 20 });
    assert.equal(q({ status: 'REQUESTED', pageSize: '50' }).success, true);
    assert.equal(q({ pageSize: '51' }).success, false, 'max 50 per page');
    assert.equal(q({ pageSize: '0' }).success, false);
    assert.equal(q({ status: 'PENDING' }).success, false, 'REQUESTED is the pending status');
    assert.equal(q({ scheduledFrom: '2026-12-20T00:00:00Z', scheduledTo: '2026-12-19T00:00:00Z' }).success, false);
    assert.equal(q({ customerId: '5' }).success, false);
    assert.equal(q({ group: 'ongoing' }).success, true);
    assert.equal(q({ group: 'open' }).success, false);
    assert.equal(q({ group: 'ongoing', status: 'REQUESTED' }).success, false, 'one or the other');
    assert.equal(q({ needsReview: 'true' }).success, false, 'customers only');
    assert.equal(validators.customerBookingListQuery.parse({ needsReview: 'true' }).needsReview, true);
  });

  test('reasons are optional, trimmed, max 500; bookingId must be a positive integer', () => {
    assert.equal(validators.rejectBookingBody.parse({}).reason, null);
    assert.equal(validators.cancelBookingBody.parse({ reason: '  Plans changed ' }).reason, 'Plans changed');
    assert.equal(validators.rejectBookingBody.safeParse({ reason: 'x'.repeat(501) }).success, false);
    assert.equal(validators.rejectBookingBody.safeParse({ reason: 'busy', status: 'X' }).success, false);
    for (const bad of ['0', '-2', '1.5', 'abc', '']) assert.equal(validators.bookingParams.safeParse({ bookingId: bad }).success, false, bad);
  });
});

// =================================================================================
describe('Booking creation (in-memory Prisma)', () => {
  test('valid booking: REQUESTED, server-side price, snapshots, event, coverage checked', async () => {
    const db = makeDb();
    const { booking, created } = await book(db, { customerNote: 'Not cooling', idempotencyKey: 'tap-0001' });
    assert.equal(created, true);
    assert.equal(booking.status, 'REQUESTED');
    assert.match(booking.bookingCode, /^PBS-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{2}$/);
    assert.equal(booking.scheduledAt, '2026-12-18T04:30:00.000Z');
    assert.deepEqual(booking.pricing, { pricingModel: 'FIXED', listedPrice: '500.00', currency: 'INR', quotedAmount: null, finalAmount: null, note: 'Listed price at booking time.' });
    assert.deepEqual(booking.service, { publicId: SVC, name: 'AC Repair', category: { name: 'Home Appliances' }, listingTitle: 'Listing 81' });
    assert.deepEqual(booking.provider, { publicId: pub(1), displayName: 'Provider 1', phone: null });
    assert.equal(booking.canCancel, true);

    const [row] = db.data.bookings;
    assert.equal(row.customerId, A, 'customer from the login');
    assert.equal(row.providerId, 71n);
    assert.equal(row.serviceId, 81n, 'listing resolved by the server');
    assert.equal(row.addressId, 1n);
    assert.equal(row.listedPrice, '500.00');
    assert.equal(row.quotedAmount, null);
    assert.equal(row.finalAmount, null);
    assert.deepEqual(db.data.events.map((e) => [e.eventType, e.fromStatus, e.toStatus, e.actorUserId, e.actorRole]), [['BOOKING_CREATED', null, 'REQUESTED', A, 'CUSTOMER']]);
    assert.equal(JSON.parse(db.data.events[0].metadata).bookingCode, row.bookingCode);
    assert.equal(db.data.events[0].metadata.includes('Lake Road'), false, 'no address in the event');

    // The coverage query is the discovery query, limited to this listing and excluding the customer.
    const sql = db.rawQueries[0];
    assert.match(sql.sql, /AND l\.id = \?/);
    assert.ok(sql.values.includes(81n) && sql.values.includes(A));
    assert.ok(sql.values.includes(22.5726) && sql.values.includes(88.3639), 'saved coordinates are used');
  });

  test('address snapshot: copy of the saved address with contact fallback to the account', async () => {
    const db = makeDb();
    await book(db);
    const snap = JSON.parse(db.data.bookings[0].addressSnapshot);
    assert.deepEqual(snap, {
      version: 1,
      sourceAddressId: 1,
      label: 'HOME',
      contactName: 'Asha Roy',
      contactPhone: '+919811111111',
      recipientName: null,
      phone: null,
      addressLine1: 'House 1, Lake Road',
      addressLine2: 'Salt Lake',
      landmark: 'City Centre',
      city: 'Kolkata',
      district: 'North 24 Parganas',
      state: 'West Bengal',
      postalCode: '700091',
      countryCode: 'IN',
      latitude: 22.5726,
      longitude: 88.3639,
      formattedAddress: 'House 1, Lake Road, Salt Lake, Near City Centre, Kolkata, North 24 Parganas, West Bengal 700091',
      capturedAt: NOW.toISOString(),
    });
  });

  test('service snapshot: catalog, category, listing, provider name and pricing', async () => {
    const db = makeDb();
    await book(db, { providerPublicId: pub(2) });
    assert.deepEqual(JSON.parse(db.data.bookings[0].serviceSnapshot), {
      version: 1,
      catalog: { publicId: SVC, name: 'AC Repair', slug: 'ac-repair' },
      category: { id: 2, name: 'Home Appliances' },
      listing: { id: 82, title: 'Listing 82', slug: 'listing-82', serviceType: 'LOCAL' },
      provider: { publicId: pub(2), displayName: 'Provider 2' },
      pricing: { pricingModel: 'HOURLY', basePrice: '300.00', currency: 'INR' },
      details: {
        description: null,
        includedServices: [],
        excludedServices: [],
        additionalCharges: [],
        termsAndConditions: null,
        serviceInstructions: null,
      },
      capturedAt: NOW.toISOString(),
    });
  });

  test('pricing models: HOURLY rate, QUOTE without amount, FREE as 0.00', async () => {
    const db = makeDb();
    const hourly = (await book(db, { providerPublicId: pub(2) })).booking.pricing;
    assert.deepEqual([hourly.pricingModel, hourly.listedPrice], ['HOURLY', '300.00']);
    const quote = (await book(db, { providerPublicId: pub(6) })).booking.pricing;
    assert.deepEqual([quote.pricingModel, quote.listedPrice, quote.quotedAmount, quote.finalAmount], ['QUOTE', null, null, null]);
    const free = (await book(db, { providerPublicId: pub(7) })).booking.pricing;
    assert.deepEqual([free.pricingModel, free.listedPrice], ['FREE', '0.00']);
  });

  test('catalog service: unknown, inactive category, unpublished -> 404, nothing written', async () => {
    const db = makeDb();
    await rejectsWith(book(db, {}, A, '22222222-2222-4222-8222-0000000000ff'), 404, 'SERVICE_NOT_FOUND');
    await rejectsWith(book(db, {}, A, SVC3), 404, 'SERVICE_NOT_FOUND');
    await rejectsWith(book(db, {}, A, SVC4), 404, 'SERVICE_NOT_FOUND');
    assert.equal(db.data.bookings.length, 0);
  });

  test('provider not bookable -> 404 / 409 PROVIDER_NOT_AVAILABLE (reason kept internal)', async () => {
    const db = makeDb();
    await rejectsWith(book(db, { providerPublicId: pub(99) }), 404, 'PROVIDER_NOT_FOUND');
    await rejectsWith(book(db, { providerPublicId: '33333333-3333-4333-8333-333333333333' }), 404, 'PROVIDER_NOT_FOUND');
    const cases = [
      [3, 'PROVIDER_NOT_APPROVED'],
      [4, 'PROVIDER_ACCOUNT_INACTIVE'],
      [10, 'PROVIDER_ACCOUNT_INACTIVE'],
      [5, 'LISTING_PAUSED'],
      [8, 'PROVIDER_ROLE_MISSING'],
      [9, 'LISTING_NOT_FOUND'], // listing belongs to another service only
    ];
    for (const [n, reason] of cases) {
      const err = await rejectsWith(book(db, { providerPublicId: pub(n) }), 409, 'PROVIDER_NOT_AVAILABLE');
      assert.ok(err.internalReasons.includes(reason), `${n}: ${err.internalReasons}`);
      assert.equal(err.details, undefined, 'no reason sent to the customer');
    }
    // A listing that was never Admin-approved.
    db.data.listings.find((l) => l.id === 81n).approvedAt = null;
    const err = await rejectsWith(book(db), 409, 'PROVIDER_NOT_AVAILABLE');
    assert.deepEqual(err.internalReasons, ['LISTING_NOT_APPROVED']);
    // Rejected listing.
    Object.assign(db.data.listings.find((l) => l.id === 81n), { approvedAt: NOW, status: 'REJECTED' });
    assert.deepEqual((await rejectsWith(book(db), 409, 'PROVIDER_NOT_AVAILABLE')).internalReasons, ['LISTING_REJECTED']);
    assert.equal(db.data.bookings.length, 0);
  });

  test('listing of another service: provider 1 is booked for SVC2 with ITS listing, never SVC\'s', async () => {
    const db = makeDb();
    await book(db, {}, A, SVC2);
    assert.equal(db.data.bookings[0].serviceId, 91n);
  });

  test('address: another customer\'s, unknown, no coordinates; outside the service area', async () => {
    const db = makeDb();
    await rejectsWith(book(db, { addressId: '3' }), 404, 'ADDRESS_NOT_FOUND');
    await rejectsWith(book(db, { addressId: '404' }), 404, 'ADDRESS_NOT_FOUND');
    await rejectsWith(book(db, { addressId: '2' }), 400, 'ADDRESS_LOCATION_MISSING');
    db.uncovered.add(81n);
    await rejectsWith(book(db), 409, 'OUTSIDE_SERVICE_AREA');
    assert.equal(db.data.bookings.length, 0);
  });

  test('cannot book your own service', async () => {
    const db = makeDb();
    db.data.addresses.push({ ...db.data.addresses[0], id: 50n, userId: provider(1) });
    await rejectsWith(service.create({ userId: provider(1), publicId: SVC, data: body({ addressId: '50' }) }, deps(db)), 409, 'CANNOT_BOOK_OWN_SERVICE');
  });

  test('scheduling: at least 30 minutes ahead, at most 30 days ahead', async () => {
    const db = makeDb();
    await rejectsWith(book(db, { scheduledAt: '2026-12-16T12:29:00Z' }), 400, 'BOOKING_TIME_TOO_SOON');
    await rejectsWith(book(db, { scheduledAt: '2026-12-15T12:00:00Z' }), 400, 'BOOKING_TIME_TOO_SOON');
    await rejectsWith(book(db, { scheduledAt: '2027-01-15T12:00:01Z' }), 400, 'BOOKING_TIME_TOO_FAR');
    assert.equal((await book(db, { scheduledAt: '2026-12-16T12:30:00Z' })).created, true);
    assert.equal((await book(db, { scheduledAt: '2027-01-15T12:00:00Z' })).created, true);
  });

  test('duplicates: same provider + time is refused; idempotencyKey replays; reused key for another request', async () => {
    const db = makeDb();
    const first = await book(db, { idempotencyKey: 'tap-0001' });
    const replay = await book(db, { idempotencyKey: 'tap-0001' });
    assert.equal(replay.created, false);
    assert.equal(replay.booking.id, first.booking.id);
    await rejectsWith(book(db), 409, 'DUPLICATE_BOOKING');
    await rejectsWith(book(db, { idempotencyKey: 'tap-0001', scheduledAt: '2026-12-19T10:00:00+05:30' }), 409, 'IDEMPOTENCY_KEY_REUSED');
    assert.equal(db.data.bookings.length, 1);
    assert.equal(db.data.events.length, 1, 'a replay writes no event');
    // Same time with another provider is fine; customer B may use the same key.
    await book(db, { providerPublicId: pub(2) });
    await book(db, { addressId: '3', idempotencyKey: 'tap-0001' }, B);
    assert.equal(db.data.bookings.length, 3);
  });

  test('double tap: two simultaneous identical requests create ONE booking', async () => {
    const db = makeDb();
    const [x, y] = await Promise.all([book(db, { idempotencyKey: 'tap-race-1' }), book(db, { idempotencyKey: 'tap-race-1' })]);
    assert.equal(db.data.bookings.length, 1);
    assert.deepEqual([x.created, y.created].sort(), [false, true]);
    assert.equal(x.booking.id, y.booking.id);
    // Without a key the duplicate check (same provider + time) still stops the second.
    const db2 = makeDb();
    const results = await Promise.allSettled([book(db2), book(db2)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(results.find((r) => r.status === 'rejected').reason.errorCode, 'DUPLICATE_BOOKING');
    assert.equal(db2.data.bookings.length, 1);
  });

  test('open request limit per customer', async () => {
    const db = makeDb();
    const limited = { ...SETTINGS, maxOpenRequests: 2 };
    const at = (d) => ({ scheduledAt: `2026-12-${d}T10:00:00+05:30` });
    await service.create({ userId: A, publicId: SVC, data: body(at(18)) }, deps(db, { bookingSettings: limited }));
    await service.create({ userId: A, publicId: SVC, data: body(at(19)) }, deps(db, { bookingSettings: limited }));
    await rejectsWith(service.create({ userId: A, publicId: SVC, data: body(at(20)) }, deps(db, { bookingSettings: limited })), 409, 'BOOKING_LIMIT');
  });

  test('a failure inside the transaction leaves no booking and no event', async () => {
    const db = makeDb();
    const failing = {
      ...db.prisma,
      $transaction: (fn) =>
        db.prisma.$transaction((tx) =>
          fn({
            ...tx,
            serviceBookingEvent: {
              create: async () => {
                throw new Error('event insert failed');
              },
            },
          })
        ),
    };
    await assert.rejects(service.create({ userId: A, publicId: SVC, data: body() }, deps(db, { prisma: failing })), /event insert failed/);
    assert.equal(db.data.bookings.length, 0);
    assert.equal(db.data.events.length, 0);
  });
});

// =================================================================================
describe('Snapshot integrity (in-memory Prisma)', () => {
  test('editing or deleting the saved address does not change the booking', async () => {
    const db = makeDb();
    const { booking } = await book(db);
    const address = db.data.addresses.find((a) => a.id === 1n);
    Object.assign(address, { addressLine1: 'Moved away', city: 'Howrah', latitude: dec('22.6'), longitude: dec('88.2') });
    const afterEdit = await service.getForCustomer({ userId: A, bookingId: booking.id }, deps(db));
    assert.deepEqual(afterEdit.address, booking.address);
    db.data.addresses = db.data.addresses.filter((a) => a.id !== 1n);
    db.data.bookings[0].addressId = null; // what ON DELETE SET NULL does
    const afterDelete = await service.getForCustomer({ userId: A, bookingId: booking.id }, deps(db));
    assert.deepEqual(afterDelete.address, booking.address);
    assert.equal(afterDelete.address.city, 'Kolkata');
  });

  test('pausing / repricing the listing or renaming the service keeps the booking history', async () => {
    const db = makeDb();
    const { booking } = await book(db);
    Object.assign(db.data.listings.find((l) => l.id === 81n), { status: 'PAUSED', basePrice: dec('900.00'), title: 'Renamed' });
    db.data.catalogs[0].name = 'AC Service (new name)';
    const later = await service.getForCustomer({ userId: A, bookingId: booking.id }, deps(db));
    assert.deepEqual(later.service, booking.service);
    assert.deepEqual(later.pricing, booking.pricing);
    assert.equal(later.pricing.listedPrice, '500.00');
    const forProvider = await service.getForProvider({ userId: provider(1), bookingId: booking.id }, deps(db));
    assert.equal(forProvider.service.listingTitle, 'Listing 81');
  });
});

// =================================================================================
describe('Provider decisions (in-memory Prisma)', () => {
  const seeded = async () => {
    const db = makeDb();
    const a1 = (await book(db)).booking; // provider 1, customer A
    const a2 = (await book(db, { providerPublicId: pub(2) })).booking; // provider 2
    const b1 = (await book(db, { addressId: '3', scheduledAt: '2026-12-19T10:00:00+05:30' }, B)).booking; // provider 1, customer B
    return { db, a1, a2, b1 };
  };

  test('provider sees only their own bookings; area only until accepted', async () => {
    const { db, a1, b1 } = await seeded();
    const list = await service.listForProvider({ userId: provider(1), query: { page: 1, pageSize: 20 } }, deps(db));
    assert.deepEqual(list.items.map((b) => b.id).sort(), [a1.id, b1.id].sort());
    assert.equal(list.pagination.total, 2);
    const item = list.items.find((b) => b.id === a1.id);
    assert.equal(item.address, null);
    assert.deepEqual(item.area, { locality: 'Salt Lake', city: 'Kolkata', district: 'North 24 Parganas', state: 'West Bengal', postalCode: '700091', countryCode: 'IN' });
    assert.deepEqual(item.customer, { name: 'Asha' });
    assert.equal(json(item).includes('Lake Road'), false);
    assert.equal(json(item).includes('22.5726'), false);
    assert.equal(json(item).includes('9811111111'), false);
    assert.deepEqual([item.canAccept, item.canReject], [true, true]);
    // Provider 2 sees only its one booking; status filter.
    const p2 = await service.listForProvider({ userId: provider(2), query: { status: 'ACCEPTED', page: 1, pageSize: 20 } }, deps(db));
    assert.equal(p2.items.length, 0);
  });

  test('accept own pending booking: full address visible, event recorded', async () => {
    const { db, a1 } = await seeded();
    const out = await service.accept({ userId: provider(1), bookingId: a1.id }, deps(db));
    assert.equal(out.status, 'ACCEPTED');
    assert.equal(out.respondedAt, NOW.toISOString());
    assert.equal(out.address.addressLine1, 'House 1, Lake Road');
    assert.equal(out.address.latitude, 22.5726);
    assert.deepEqual(out.customer, { name: 'Asha Roy', phone: '+919811111111' });
    assert.deepEqual([out.canAccept, out.canReject], [false, false]);
    const ev = db.data.events.at(-1);
    assert.deepEqual([ev.eventType, ev.fromStatus, ev.toStatus, ev.actorUserId, ev.actorRole], ['BOOKING_ACCEPTED', 'REQUESTED', 'ACCEPTED', provider(1), 'SERVICE_PROVIDER']);
    // Price and snapshot did not change.
    const row = db.data.bookings.find((b) => b.id === BigInt(a1.id));
    assert.equal(row.listedPrice, '500.00');
    assert.equal(JSON.parse(row.addressSnapshot).city, 'Kolkata');
  });

  test('reject own pending booking with a reason', async () => {
    const { db, a1 } = await seeded();
    const out = await service.reject({ userId: provider(1), bookingId: a1.id, reason: 'Fully booked that day' }, deps(db));
    assert.deepEqual([out.status, out.statusReason], ['REJECTED', 'Fully booked that day']);
    assert.equal(out.address, null, 'a rejected booking never reveals the full address');
    assert.equal(db.data.events.at(-1).reason, 'Fully booked that day');
  });

  test('another provider\'s booking is 404 (accept, reject, details) and untouched', async () => {
    const { db, a2 } = await seeded();
    const before = json(db.data.bookings);
    await rejectsWith(service.accept({ userId: provider(1), bookingId: a2.id }, deps(db)), 404, 'BOOKING_NOT_FOUND');
    await rejectsWith(service.reject({ userId: provider(1), bookingId: a2.id }, deps(db)), 404, 'BOOKING_NOT_FOUND');
    await rejectsWith(service.getForProvider({ userId: provider(1), bookingId: a2.id }, deps(db)), 404, 'BOOKING_NOT_FOUND');
    await rejectsWith(service.accept({ userId: provider(1), bookingId: 123456 }, deps(db)), 404, 'BOOKING_NOT_FOUND');
    assert.equal(json(db.data.bookings), before);
  });

  test('no duplicate or late decisions: accepted / rejected / cancelled -> 409', async () => {
    const { db, a1, a2, b1 } = await seeded();
    await service.accept({ userId: provider(1), bookingId: a1.id }, deps(db));
    await rejectsWith(service.accept({ userId: provider(1), bookingId: a1.id }, deps(db)), 409, 'INVALID_BOOKING_TRANSITION');
    await rejectsWith(service.reject({ userId: provider(1), bookingId: a1.id }, deps(db)), 409, 'INVALID_BOOKING_TRANSITION');
    await service.reject({ userId: provider(2), bookingId: a2.id }, deps(db));
    await rejectsWith(service.accept({ userId: provider(2), bookingId: a2.id }, deps(db)), 409, 'INVALID_BOOKING_TRANSITION');
    await service.cancel({ userId: B, bookingId: b1.id }, deps(db));
    await rejectsWith(service.accept({ userId: provider(1), bookingId: b1.id }, deps(db)), 409, 'INVALID_BOOKING_TRANSITION');
    assert.equal(db.data.events.filter((e) => e.eventType !== 'BOOKING_CREATED').length, 3, 'only the 3 real changes were recorded');
  });

  test('accept re-checks eligibility and time; reject still allowed', async () => {
    const { db, a1, b1 } = await seeded();
    db.data.listings.find((l) => l.id === 81n).status = 'PAUSED';
    await rejectsWith(service.accept({ userId: provider(1), bookingId: a1.id }, deps(db)), 409, 'BOOKING_NO_LONGER_ELIGIBLE');
    db.data.listings.find((l) => l.id === 81n).status = 'PUBLISHED';
    db.data.catalogs[0].isPublished = false;
    await rejectsWith(service.accept({ userId: provider(1), bookingId: a1.id }, deps(db)), 409, 'BOOKING_NO_LONGER_ELIGIBLE');
    assert.equal((await service.reject({ userId: provider(1), bookingId: a1.id }, deps(db))).status, 'REJECTED');
    db.data.catalogs[0].isPublished = true;
    const afterStart = () => new Date('2026-12-19T05:00:00Z');
    await rejectsWith(service.accept({ userId: provider(1), bookingId: b1.id }, deps(db, { now: afterStart })), 409, 'BOOKING_EXPIRED');
  });

  test('simultaneous accept + reject: exactly one wins, one event, consistent row', async () => {
    for (let i = 0; i < 20; i += 1) {
      const { db, a1 } = await seeded();
      const results = await Promise.allSettled([
        service.accept({ userId: provider(1), bookingId: a1.id }, deps(db)),
        service.reject({ userId: provider(1), bookingId: a1.id, reason: 'no' }, deps(db)),
      ]);
      const ok = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter((r) => r.status === 'rejected');
      assert.equal(ok.length, 1, `round ${i}`);
      assert.ok(['BOOKING_STATUS_CHANGED', 'INVALID_BOOKING_TRANSITION'].includes(failed[0].reason.errorCode));
      const row = db.data.bookings.find((b) => b.id === BigInt(a1.id));
      assert.equal(row.status, ok[0].value.status);
      assert.equal(row.statusReason, ok[0].value.status === 'REJECTED' ? 'no' : null);
      assert.equal(db.data.events.filter((e) => e.bookingId === row.id && e.eventType !== 'BOOKING_CREATED').length, 1);
    }
  });

  test('a provider account without a provider profile gets 403', async () => {
    const db = makeDb();
    await rejectsWith(service.listForProvider({ userId: A, query: { page: 1, pageSize: 20 } }, deps(db)), 403, 'PROVIDER_PROFILE_REQUIRED');
  });
});

// =================================================================================
describe('Customer bookings and cancellation (in-memory Prisma)', () => {
  test('customer sees only own bookings, newest first, with filters and paging', async () => {
    const db = makeDb();
    const x = (await book(db)).booking;
    const y = (await book(db, { providerPublicId: pub(2), scheduledAt: '2026-12-20T10:00:00+05:30' })).booking;
    db.data.bookings.find((b) => b.id === BigInt(y.id)).createdAt = new Date('2026-12-16T12:05:00Z');
    await book(db, { addressId: '3' }, B);
    const list = await service.listForCustomer({ userId: A, query: { page: 1, pageSize: 20 } }, deps(db));
    assert.deepEqual(list.items.map((b) => b.id), [y.id, x.id]);
    assert.equal(list.pagination.total, 2);
    const paged = await service.listForCustomer({ userId: A, query: { page: 2, pageSize: 1 } }, deps(db));
    assert.deepEqual(paged.items.map((b) => b.id), [x.id]);
    const ranged = await service.listForCustomer({ userId: A, query: { scheduledFrom: new Date('2026-12-19T00:00:00Z'), page: 1, pageSize: 20 } }, deps(db));
    assert.deepEqual(ranged.items.map((b) => b.id), [y.id]);
    assert.equal(json(list).includes('Bikram'), false);
    await rejectsWith(service.getForCustomer({ userId: B, bookingId: x.id }, deps(db)), 404, 'BOOKING_NOT_FOUND');
  });

  test('customer view: own full address, provider public name only, no internal ids', async () => {
    const db = makeDb();
    const { booking } = await book(db);
    const out = await service.getForCustomer({ userId: A, bookingId: booking.id }, deps(db));
    assert.equal(out.address.formattedAddress.startsWith('House 1, Lake Road'), true);
    assert.equal(out.provider.phone, null);
    const text = json(out);
    for (const forbidden of ['+919000000001', 'providerId', 'customerId', 'serviceId', 'idempotency', '"listing"', 'verification']) {
      assert.equal(text.includes(forbidden), false, forbidden);
    }
  });

  test('cancel: pending any time; accepted until 60 min before; repeated cancel is safe', async () => {
    const db = makeDb();
    const x = (await book(db)).booking;
    const out = await service.cancel({ userId: A, bookingId: x.id, reason: 'Plans changed' }, deps(db));
    assert.deepEqual([out.alreadyCancelled, out.booking.status, out.booking.cancelledBy, out.booking.statusReason], [false, 'CANCELLED', 'CUSTOMER', 'Plans changed']);
    const again = await service.cancel({ userId: A, bookingId: x.id }, deps(db));
    assert.equal(again.alreadyCancelled, true);
    assert.equal(db.data.events.filter((e) => e.eventType === 'BOOKING_CANCELLED').length, 1, 'no second event');
    const ev = db.data.events.find((e) => e.eventType === 'BOOKING_CANCELLED');
    assert.deepEqual([ev.fromStatus, ev.toStatus, ev.actorUserId, ev.actorRole], ['REQUESTED', 'CANCELLED', A, 'CUSTOMER']);

    const y = (await book(db, { scheduledAt: '2026-12-16T14:00:00Z' })).booking; // starts in 2 h
    await service.accept({ userId: provider(1), bookingId: y.id }, deps(db));
    const accepted = await service.getForCustomer({ userId: A, bookingId: y.id }, deps(db));
    assert.equal(accepted.cancelDeadline, '2026-12-16T13:00:00.000Z');
    const tooLate = () => new Date('2026-12-16T13:00:01Z');
    await rejectsWith(service.cancel({ userId: A, bookingId: y.id }, deps(db, { now: tooLate })), 409, 'CANCELLATION_WINDOW_CLOSED');
    const inTime = () => new Date('2026-12-16T13:00:00Z');
    assert.equal((await service.cancel({ userId: A, bookingId: y.id }, deps(db, { now: inTime }))).booking.status, 'CANCELLED');
    // Snapshots untouched by cancellation.
    const row = db.data.bookings.find((b) => b.id === BigInt(y.id));
    assert.equal(JSON.parse(row.addressSnapshot).city, 'Kolkata');
    assert.equal(row.listedPrice, '500.00');
  });

  test('cancel: rejected booking -> 409; another customer\'s booking -> 404 and untouched', async () => {
    const db = makeDb();
    const x = (await book(db)).booking;
    await rejectsWith(service.cancel({ userId: B, bookingId: x.id }, deps(db)), 404, 'BOOKING_NOT_FOUND');
    assert.equal(db.data.bookings[0].status, 'REQUESTED');
    await service.reject({ userId: provider(1), bookingId: x.id }, deps(db));
    await rejectsWith(service.cancel({ userId: A, bookingId: x.id }, deps(db)), 409, 'INVALID_BOOKING_TRANSITION');
    db.data.bookings[0].status = 'COMPLETED';
    await rejectsWith(service.cancel({ userId: A, bookingId: x.id }, deps(db)), 409, 'INVALID_BOOKING_TRANSITION');
  });

  test('simultaneous cancel + accept: one wins, the other gets 409', async () => {
    for (let i = 0; i < 20; i += 1) {
      const db = makeDb();
      const x = (await book(db)).booking;
      const results = await Promise.allSettled([
        service.cancel({ userId: A, bookingId: x.id }, deps(db)),
        service.accept({ userId: provider(1), bookingId: x.id }, deps(db)),
      ]);
      const ok = results.filter((r) => r.status === 'fulfilled');
      // Both may succeed only in the order accept -> cancel (allowed: accepted, >60 min ahead).
      const row = db.data.bookings[0];
      const changes = db.data.events.filter((e) => e.eventType !== 'BOOKING_CREATED');
      assert.equal(changes.length, ok.length, `round ${i}`);
      assert.equal(changes.at(-1).toStatus, row.status);
      if (ok.length === 2) assert.deepEqual(changes.map((e) => e.toStatus), ['ACCEPTED', 'CANCELLED']);
    }
  });

  test('lifecycle rules table: ACCEPT, REJECT, START, COMPLETE and the cancels (DISPUTED reserved)', () => {
    assert.deepEqual(Object.keys(rules.TRANSITIONS).sort(), ['ACCEPT', 'ADMIN_CANCEL', 'ADMIN_COMPLETE', 'CANCEL', 'COMPLETE', 'PROVIDER_CANCEL', 'REJECT', 'START', 'SYSTEM_CANCEL']);
    const targets = Object.values(rules.TRANSITIONS).map((t) => t.to);
    assert.equal(targets.includes('IN_PROGRESS'), true);
    assert.deepEqual(rules.TRANSITIONS.COMPLETE.from, ['IN_PROGRESS']);
    assert.deepEqual(rules.TRANSITIONS.PROVIDER_CANCEL.from, ['ACCEPTED']);
    assert.equal(targets.includes('DISPUTED'), false);
  });

  test('settings: defaults, stored overrides, invalid stored value -> defaults', () => {
    assert.deepEqual(rules.resolveBookingSettings(null), rules.DEFAULT_BOOKING_SETTINGS);
    assert.deepEqual(rules.resolveBookingSettings({ cancelCutoffMinutes: 120 }), { ...rules.DEFAULT_BOOKING_SETTINGS, cancelCutoffMinutes: 120 });
    assert.deepEqual(rules.resolveBookingSettings({ cancelCutoffMinutes: -1 }), rules.DEFAULT_BOOKING_SETTINGS);
    assert.deepEqual(rules.resolveBookingSettings({ maxAdvanceDays: '30' }), rules.DEFAULT_BOOKING_SETTINGS);
  });
});

// =================================================================================
describe('Completion, provider cancellation, contact details and notifications', () => {
  const notes = (db) => db.data.notifications.map((n) => [n.userId, n.notificationType]);

  test('final amount: free service is 0, other models need more than 0', async () => {
    const db = makeDb();
    const run = async (n, finalAmount) => {
      const { booking } = await book(db, { providerPublicId: pub(n) });
      const args = { userId: provider(n), bookingId: booking.id };
      await service.accept(args, deps(db));
      await service.start(args, deps(db));
      return { args, result: service.complete({ ...args, finalAmount }, deps(db)) };
    };
    assert.equal((await (await run(7)).result).pricing.finalAmount, '0.00');
    const zero = await run(1, '0.00');
    await rejectsWith(zero.result, 400, 'INVALID_FINAL_AMOUNT');
    assert.equal(db.data.bookings.at(-1).status, 'IN_PROGRESS', 'a refused amount changes nothing');
    assert.equal((await service.complete({ ...zero.args, finalAmount: '1200.00' }, deps(db))).pricing.finalAmount, '1200.00');
    const paidFree = await run(2, null);
    await rejectsWith(paidFree.result, 400, 'INVALID_FINAL_AMOUNT');
  });

  test('provider cancels an accepted booking, also after approval was withdrawn', async () => {
    const db = makeDb();
    const { booking } = await book(db);
    const args = { userId: provider(1), bookingId: booking.id, reason: 'Vehicle broke down' };
    await rejectsWith(service.cancelByProvider(args, deps(db)), 409, 'INVALID_BOOKING_TRANSITION'); // still REQUESTED: use reject
    assert.equal((await service.accept(args, deps(db))).canCancel, true);
    db.data.users.find((u) => u.id === provider(1)).providerProfile.verificationStatus = 'SUSPENDED';
    const out = await service.cancelByProvider(args, deps(db));
    assert.deepEqual([out.status, out.cancelledBy, out.statusReason, out.address, out.customer.phone], ['CANCELLED', 'PROVIDER', 'Vehicle broke down', null, undefined]);
    const ev = db.data.events.at(-1);
    assert.deepEqual([ev.eventType, ev.fromStatus, ev.toStatus, ev.actorRole], ['BOOKING_CANCELLED', 'ACCEPTED', 'CANCELLED', 'SERVICE_PROVIDER']);
    const seen = await service.getForCustomer({ userId: A, bookingId: booking.id }, deps(db));
    assert.deepEqual([seen.cancelledBy, seen.provider.phone], ['PROVIDER', null]);
  });

  test('customer sees the provider phone only once accepted (profile phone first, else account phone)', async () => {
    const db = makeDb();
    const one = (await book(db)).booking;
    const two = (await book(db, { providerPublicId: pub(2) })).booking;
    const phones = async () => {
      const { items } = await service.listForCustomer({ userId: A, query: { page: 1, pageSize: 20 } }, deps(db));
      return [one, two].map((b) => items.find((i) => i.id === b.id).provider.phone);
    };
    assert.deepEqual(await phones(), [null, null]);
    await service.accept({ userId: provider(1), bookingId: one.id }, deps(db));
    assert.deepEqual(await phones(), ['+919000000001', null]);
    await service.accept({ userId: provider(2), bookingId: two.id }, deps(db));
    assert.deepEqual(await phones(), ['+919000000001', '+918888888882']);
    db.data.users.find((u) => u.id === provider(1)).deletedAt = NOW;
    assert.deepEqual(await phones(), [null, '+918888888882']);
  });

  test('every step notifies the other side once, in the app and by push', async () => {
    const db = makeDb();
    const pushes = [];
    const d = deps(db, { pushToUser: (m) => pushes.push(m) });
    const make = (over = {}) => service.create({ userId: A, publicId: SVC, data: body({ idempotencyKey: 'notify-0001', ...over }) }, d);
    const { booking } = await make();
    await make(); // replay: no second notification
    const args = { userId: provider(1), bookingId: booking.id };
    await service.accept(args, d);
    await service.start(args, d);
    await service.updateProgress({ ...args, note: 'Half done' }, d); // no notification
    await service.complete({ ...args, finalAmount: '650.00' }, d);
    assert.deepEqual(notes(db), [
      [provider(1), 'BOOKING_REQUESTED'],
      [A, 'BOOKING_ACCEPTED'],
      [A, 'BOOKING_STARTED'],
      [A, 'BOOKING_COMPLETED'],
    ]);
    assert.match(db.data.notifications[0].body, /^AC Repair on 18 Dec, 10:00/);
    assert.match(db.data.notifications.at(-1).body, /cash: INR 650\.00/);
    assert.deepEqual(pushes.map((p) => [p.userId, p.data.type, p.channelId]), notes(db).map(([u, t]) => [u, t, 'bookings']));
    assert.equal(/Lake Road|\+91|Asha/.test(json(pushes.map((p) => [p.title, p.body, p.data]))), false, 'no personal details');

    db.data.notifications.length = 0;
    const second = (await make({ idempotencyKey: 'notify-0002', scheduledAt: '2026-12-19T10:00:00+05:30' })).booking;
    await service.cancel({ userId: A, bookingId: second.id }, d);
    await service.cancel({ userId: A, bookingId: second.id }, d);
    const third = (await make({ idempotencyKey: 'notify-0003', scheduledAt: '2026-12-20T10:00:00+05:30' })).booking;
    await service.reject({ userId: provider(1), bookingId: third.id, reason: 'Busy' }, d);
    assert.deepEqual(notes(db), [
      [provider(1), 'BOOKING_REQUESTED'],
      [provider(1), 'BOOKING_CANCELLED_BY_CUSTOMER'],
      [provider(1), 'BOOKING_REQUESTED'],
      [A, 'BOOKING_REJECTED'],
    ]);
  });

  test('a notification failure never breaks the booking', async () => {
    const db = makeDb();
    db.prisma.notification = { create: async () => Promise.reject(new Error('down')) };
    const throwing = () => {
      throw new Error('push down');
    };
    const { created } = await service.create({ userId: A, publicId: SVC, data: body() }, deps(db, { pushToUser: throwing }));
    assert.equal(created, true);
  });
});

// =================================================================================
describe('Time slots, rescheduling, cash, reviews and complaints', () => {
  const HOUR = 60 * 60 * 1000;
  const at = (iso) => ({ scheduledAt: iso });
  const finish = async (db, { n = 1, over = {}, user = A, finalAmount = '500.00' } = {}) => {
    const { booking } = await book(db, { providerPublicId: pub(n), ...over }, user);
    const args = { userId: provider(n), bookingId: booking.id };
    await service.accept(args, deps(db));
    await service.start(args, deps(db));
    await service.complete({ ...args, finalAmount }, deps(db));
    return { id: booking.id, asProviderUser: args, asCustomer: { userId: user, bookingId: booking.id } };
  };

  test('one provider cannot have two accepted bookings within the slot (default 60 minutes)', async () => {
    const db = makeDb();
    const first = (await book(db, at('2026-12-18T10:00:00+05:30'))).booking;
    const second = (await book(db, { ...at('2026-12-18T10:30:00+05:30'), addressId: '3' }, B)).booking;
    const results = await Promise.allSettled([first, second].map((b) => service.accept({ userId: provider(1), bookingId: b.id }, deps(db))));
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.equal(results.find((r) => r.status === 'rejected').reason.errorCode, 'SLOT_UNAVAILABLE');
    await rejectsWith(book(db, at('2026-12-18T10:45:00+05:30')), 409, 'SLOT_UNAVAILABLE');
    await book(db, at('2026-12-18T12:00:00+05:30')); // far enough
    await book(db, { ...at('2026-12-18T10:15:00+05:30'), providerPublicId: pub(2) }); // another provider
    await service.create({ userId: A, publicId: SVC, data: body(at('2026-12-18T10:46:00+05:30')) }, deps(db, { bookingSettings: { ...SETTINGS, slotMinutes: 0 } }));
  });

  test('reschedule: back to REQUESTED, provider told; provider cannot accept a time not seen', async () => {
    const db = makeDb();
    const { booking } = await book(db);
    const args = { userId: provider(1), bookingId: booking.id };
    await service.accept(args, deps(db));
    const newTime = new Date('2026-12-19T09:00:00Z');
    const moved = await service.reschedule({ userId: A, bookingId: booking.id, scheduledAt: newTime }, deps(db));
    assert.deepEqual([moved.status, moved.scheduledAt, moved.respondedAt, moved.provider.phone], ['REQUESTED', newTime.toISOString(), null, null]);
    const ev = db.data.events.at(-1);
    assert.deepEqual([ev.eventType, ev.fromStatus, ev.toStatus, JSON.parse(ev.metadata).previousScheduledAt], ['BOOKING_RESCHEDULED', 'ACCEPTED', 'REQUESTED', new Date(LATER).toISOString()]);
    assert.deepEqual([db.data.notifications.at(-1).userId, db.data.notifications.at(-1).notificationType], [provider(1), 'BOOKING_RESCHEDULED']);
    await rejectsWith(service.accept({ ...args, seenScheduledAt: new Date(LATER) }, deps(db)), 409, 'BOOKING_STATUS_CHANGED');
    assert.equal((await service.accept({ ...args, seenScheduledAt: newTime }, deps(db))).status, 'ACCEPTED');

    const move = (iso, over) => service.reschedule({ userId: A, bookingId: booking.id, scheduledAt: new Date(iso) }, deps(db, over));
    await rejectsWith(move(newTime), 400, 'SAME_BOOKING_TIME');
    await rejectsWith(move('2026-12-16T12:05:00Z'), 400, 'BOOKING_TIME_TOO_SOON');
    await rejectsWith(move('2026-12-20T09:00:00Z', { now: () => new Date(newTime.getTime() - 30 * 60 * 1000) }), 409, 'CANCELLATION_WINDOW_CLOSED');
    await service.start(args, deps(db));
    await rejectsWith(move('2026-12-20T09:00:00Z'), 409, 'INVALID_BOOKING_TRANSITION');
  });

  test('working hours: saved as a whole week, checked in India time, free times listed', async () => {
    const db = makeDb();
    const parse = (days) => validators.workingHoursBody.parse({ days }).days;
    const me = { userId: provider(1) };
    assert.deepEqual(await hours.getOwn(me, deps(db)), { timeZone: 'Asia/Kolkata', anyTime: true, days: [] });
    const week = [{ weekday: 5, start: '09:00', end: '13:00' }]; // Fridays only; 2026-12-18 is a Friday
    assert.deepEqual((await hours.replaceOwn({ ...me, days: parse(week) }, deps(db))).days, week);
    const friday = (t) => ({ scheduledAt: `2026-12-18T${t}:00+05:30` });
    await rejectsWith(book(db, friday('08:59')), 409, 'OUTSIDE_WORKING_HOURS');
    await rejectsWith(book(db, friday('13:00')), 409, 'OUTSIDE_WORKING_HOURS');
    await rejectsWith(book(db, { scheduledAt: '2026-12-19T10:00:00+05:30' }), 409, 'OUTSIDE_WORKING_HOURS'); // day off
    const { booking } = await book(db, friday('10:00'));
    await rejectsWith(service.reschedule({ userId: A, bookingId: booking.id, scheduledAt: new Date('2026-12-18T20:00:00+05:30') }, deps(db)), 409, 'OUTSIDE_WORKING_HOURS');

    const times = async (date, over) => (await hours.availableTimes({ publicId: pub(1), date }, deps(db, over))).times.map((t) => new Date(t).getUTCHours() * 60 + new Date(t).getUTCMinutes() + 330);
    assert.deepEqual(await times('2026-12-18'), [540, 600, 660, 720]); // a request alone blocks nothing
    await service.accept({ ...me, bookingId: booking.id }, deps(db));
    assert.deepEqual(await times('2026-12-18'), [540, 660, 720]);
    assert.deepEqual(await times('2026-12-18', { now: () => new Date('2026-12-18T10:45:00+05:30') }), [720]);
    assert.deepEqual(await hours.availableTimes({ publicId: pub(1), date: '2026-12-19' }, deps(db)), { date: '2026-12-19', dayOff: true, times: [] });

    assert.equal((await hours.replaceOwn({ ...me, days: [] }, deps(db))).anyTime, true);
    assert.equal(db.data.hours.length, 0);
    for (const bad of [[{ weekday: 7, start: '09:00', end: '10:00' }], [{ weekday: 1, start: '10:00', end: '10:00' }], [{ weekday: 1, start: '9:00', end: '10:00' }], [week[0], week[0]]]) {
      assert.throws(() => parse(bad));
    }
  });

  test('quote: offered, refused, offered again, accepted; caps the final amount', async () => {
    const db = makeDb();
    const { booking } = await book(db, { providerPublicId: pub(6) });
    const p = { userId: provider(6), bookingId: booking.id };
    const c = { userId: A, bookingId: booking.id };
    await rejectsWith(quotes.sendQuote({ ...p, amount: '900.00' }, deps(db)), 409, 'INVALID_BOOKING_TRANSITION'); // not accepted yet
    assert.equal((await service.accept(p, deps(db))).canSendQuote, true);
    const first = (await quotes.sendQuote({ ...p, amount: '900.00', details: 'New pipe' }, deps(db))).quote;
    const second = (await quotes.sendQuote({ ...p, amount: '800.00' }, deps(db))).quote;
    await rejectsWith(quotes.decideQuote({ ...c, quoteId: first.id, decision: 'ACCEPT' }, deps(db)), 409, 'QUOTE_NOT_OPEN');
    await rejectsWith(quotes.decideQuote({ ...c, userId: B, quoteId: second.id, decision: 'ACCEPT' }, deps(db)), 404, 'BOOKING_NOT_FOUND');
    const refused = await quotes.decideQuote({ ...c, quoteId: second.id, decision: 'REJECT' }, deps(db));
    assert.deepEqual([refused.quote.status, refused.pricing.quotedAmount, refused.canDecideQuote], ['REJECTED', null, false]);
    assert.equal((await service.start(p, deps(db))).canComplete, false);
    await rejectsWith(service.complete({ ...p, finalAmount: '700.00' }, deps(db)), 409, 'QUOTE_NOT_ACCEPTED');

    const third = (await quotes.sendQuote({ ...p, amount: '700.00' }, deps(db))).quote;
    assert.equal((await service.getForCustomer(c, deps(db))).canDecideQuote, true);
    const ok = await quotes.decideQuote({ ...c, quoteId: third.id, decision: 'ACCEPT' }, deps(db));
    assert.equal(ok.pricing.quotedAmount, '700.00');
    await rejectsWith(service.complete({ ...p, finalAmount: '701.00' }, deps(db)), 400, 'INVALID_FINAL_AMOUNT');
    assert.equal((await service.complete({ ...p, finalAmount: null }, deps(db))).pricing.finalAmount, '700.00');
    assert.deepEqual(db.data.quotes.map((q) => q.status), ['WITHDRAWN', 'REJECTED', 'ACCEPTED']);
    assert.deepEqual(db.data.notifications.filter((n) => n.notificationType.includes('QUOTE')).map((n) => n.userId), [A, A, provider(6), A, provider(6)]);
    assert.match(db.data.notifications.find((n) => n.notificationType === 'BOOKING_QUOTE_SENT').body, /INR 900\.00/);

    const fixed = (await book(db)).booking;
    await service.accept({ userId: provider(1), bookingId: fixed.id }, deps(db));
    await rejectsWith(quotes.sendQuote({ userId: provider(1), bookingId: fixed.id, amount: '1.00' }, deps(db)), 409, 'NOT_QUOTE_BOOKING');
  });

  test('jobs: an unanswered request is closed once its time has passed, by the system, both sides told', async () => {
    const db = makeDb();
    const open = (await book(db, at('2026-12-18T10:00:00+05:30'))).booking;
    const later = (await book(db, { ...at('2026-12-19T10:00:00+05:30'), addressId: '3' }, B)).booking;
    const jobDeps = (iso) => deps(db, { now: () => new Date(iso) });
    assert.equal(await jobs.closeUnanswered(jobDeps('2026-12-18T09:59:00+05:30')), 0);
    db.data.notifications.length = 0;
    const both = await Promise.all([1, 2].map(() => jobs.closeUnanswered(jobDeps('2026-12-18T10:00:00+05:30'))));
    assert.deepEqual(both.sort(), [0, 1], 'two servers at once: only one closes it');
    const seen = await service.getForCustomer({ userId: A, bookingId: open.id }, deps(db));
    assert.deepEqual([seen.status, seen.cancelledBy, seen.events.at(-1).actorRole], ['CANCELLED', 'SYSTEM', 'SYSTEM']);
    assert.deepEqual(db.data.notifications.map((n) => [n.userId, n.notificationType]), [[A, 'BOOKING_UNANSWERED'], [provider(1), 'BOOKING_UNANSWERED']]);
    assert.equal((await service.getForCustomer({ userId: B, bookingId: later.id }, deps(db))).status, 'REQUESTED');
  });

  test('jobs: one reminder in the hour before an accepted booking, a new one after it was moved', async () => {
    const db = makeDb();
    const b = (await book(db, at('2026-12-18T10:00:00+05:30'))).booking;
    const accept = () => service.accept({ userId: provider(1), bookingId: b.id }, deps(db));
    const remind = (iso) => jobs.remindUpcoming(deps(db, { now: () => new Date(iso) }));
    assert.equal(await remind('2026-12-18T09:30:00+05:30'), 0, 'not accepted yet');
    await accept();
    assert.equal(await remind('2026-12-18T08:59:00+05:30'), 0, 'too early');
    assert.deepEqual((await Promise.all([1, 2].map(() => remind('2026-12-18T09:05:00+05:30')))).sort(), [0, 1]);
    assert.equal(await remind('2026-12-18T09:10:00+05:30'), 0, 'only once');
    assert.equal(db.data.notifications.filter((n) => n.notificationType === 'BOOKING_REMINDER').length, 2);
    const row = db.data.bookings.find((x) => Number(x.id) === b.id);
    row.scheduledAt = new Date('2026-12-19T10:00:00+05:30');
    assert.equal(await remind('2026-12-19T09:30:00+05:30'), 1, 'moved to another day');
    row.scheduledAt = new Date('2026-12-20T10:00:00+05:30');
    row.respondedAt = new Date('2026-12-20T09:40:00+05:30');
    assert.equal(await remind('2026-12-20T09:45:00+05:30'), 0, 'accepted just now');
    const seen = await service.getForCustomer({ userId: A, bookingId: b.id }, deps(db));
    assert.equal(seen.events.some((e) => e.eventType === 'BOOKING_REMINDED'), false);
  });

  test('commission: taken from the rate in force when the cash is confirmed, hidden from the customer', async () => {
    const db = makeDb();
    const early = await finish(db, { n: 2 });
    assert.equal((await followUp.markCashReceived(early.asProviderUser, deps(db))).booking.commission, null, 'no rate set');
    db.data.commissionRule = { id: 1n, commissionPercent: '12.50' };
    const b = await finish(db);
    const { booking } = await followUp.markCashReceived(b.asProviderUser, deps(db));
    assert.deepEqual(booking.commission, { percent: '12.50', amount: '62.50', netAmount: '437.50' });
    db.data.commissionRule = { id: 2n, commissionPercent: '20.00' };
    assert.deepEqual((await followUp.markCashReceived(b.asProviderUser, deps(db))).booking.commission, booking.commission, 'a new rate changes nothing');
    assert.equal('commission' in (await service.getForCustomer(b.asCustomer, deps(db))), false);
    assert.deepEqual(calculate('333.33', '7.25'), { grossAmount: '333.33', commissionAmount: '24.17', netAmount: '309.16' });
    assert.deepEqual(calculate('0.10', '5'), { grossAmount: '0.10', commissionAmount: '0.01', netAmount: '0.09' });
  });

  test('cash: pending after completion, recorded once, customer told', async () => {
    const db = makeDb();
    const b = await finish(db);
    const before = await service.getForCustomer(b.asCustomer, deps(db));
    assert.deepEqual(before.payment, { method: 'CASH', status: 'PENDING', amount: '500.00', paidAt: null });
    const first = await followUp.markCashReceived(b.asProviderUser, deps(db));
    assert.deepEqual([first.alreadyReceived, first.booking.payment.status, first.booking.canMarkCashReceived], [false, 'PAID', false]);
    assert.equal((await followUp.markCashReceived(b.asProviderUser, deps(db))).alreadyReceived, true);
    assert.equal(db.data.payments.length, 1);
    const p = db.data.payments[0];
    assert.deepEqual([p.purpose, p.gateway, p.status, p.referenceId, p.userId, p.amount], ['SERVICE_BOOKING', 'CASH', 'SUCCESS', BigInt(b.id), A, '500.00']);
    assert.ok(p.paymentCode.length <= 40);
    assert.equal(db.data.notifications.filter((n) => n.notificationType === 'BOOKING_CASH_RECEIVED').length, 1);
    const { items } = await service.listForCustomer({ userId: A, query: { page: 1, pageSize: 20 } }, deps(db));
    assert.equal(items[0].payment.status, 'PAID');

    const free = await finish(db, { n: 7, finalAmount: null });
    assert.equal((await service.getForCustomer(free.asCustomer, deps(db))).payment, null);
    await rejectsWith(followUp.markCashReceived(free.asProviderUser, deps(db)), 409, 'NOTHING_TO_PAY');
    const open = (await book(db, { providerPublicId: pub(2) })).booking;
    await rejectsWith(followUp.markCashReceived({ userId: provider(2), bookingId: open.id }, deps(db)), 409, 'INVALID_BOOKING_TRANSITION');
  });

  test('review: once per completed booking, updates the provider rating, listed with first name only', async () => {
    const db = makeDb();
    const one = await finish(db);
    const two = await finish(db, { user: B, over: { addressId: '3', scheduledAt: '2026-12-19T10:00:00+05:30' } });
    assert.equal((await service.getForCustomer(one.asCustomer, deps(db))).canReview, true);
    const out = await followUp.createReview({ ...one.asCustomer, rating: 5, comment: 'Very good' }, deps(db));
    assert.deepEqual([out.canReview, out.review.rating, out.review.comment], [false, 5, 'Very good']);
    await rejectsWith(followUp.createReview({ ...one.asCustomer, rating: 1 }, deps(db)), 409, 'REVIEW_EXISTS');
    await followUp.createReview({ ...two.asCustomer, rating: 4 }, deps(db));
    const profile = db.data.users.find((u) => u.id === provider(1)).providerProfile;
    assert.deepEqual([profile.averageRating, profile.ratingCount], ['4.50', 2]);
    assert.equal((await service.getForProvider(one.asProviderUser, deps(db))).review.rating, 5);

    db.data.users.find((u) => u.id === B).deletedAt = NOW;
    const list = await followUp.listProviderReviews({ publicId: pub(1) }, deps(db));
    assert.deepEqual(list.items.map((r) => [r.rating, r.reviewerName]), [[4, null], [5, 'Asha']]);
    assert.deepEqual(list.summary, { average: 4.5, count: 2 });
    assert.equal(json(list).includes('Roy'), false);
    await rejectsWith(followUp.listProviderReviews({ publicId: pub(3) }, deps(db)), 404, 'PROVIDER_NOT_FOUND'); // not approved
    const open = (await book(db, { providerPublicId: pub(2) })).booking;
    await rejectsWith(followUp.createReview({ userId: A, bookingId: open.id, rating: 5 }, deps(db)), 409, 'INVALID_BOOKING_TRANSITION');
  });

  test('booking tabs, bookings still to rate, own reviews', async () => {
    const db = makeDb();
    const rated = await finish(db);
    const unrated = await finish(db, { over: { scheduledAt: '2026-12-19T10:00:00+05:30' } });
    const other = await finish(db, { user: B, over: { addressId: '3', scheduledAt: '2026-12-20T10:00:00+05:30' } });
    const open = (await book(db, { providerPublicId: pub(2) })).booking;
    await followUp.createReview({ ...rated.asCustomer, rating: 5, comment: 'Very good' }, deps(db));
    await followUp.createReview({ ...other.asCustomer, rating: 2 }, deps(db));
    const ids = async (query) => (await service.listForCustomer({ userId: A, query }, deps(db))).items.map((b) => b.id).sort();
    const id = (x) => Number(x.asCustomer.bookingId);

    assert.deepEqual(await ids({ group: 'ongoing' }), [open.id]);
    assert.deepEqual(await ids({ group: 'completed' }), [id(rated), id(unrated)].sort());
    assert.deepEqual(await ids({ group: 'cancelled' }), []);
    assert.deepEqual(await ids({ needsReview: true }), [id(unrated)]);
    await service.cancel({ userId: A, bookingId: open.id, reason: null }, deps(db));
    await followUp.openDispute({ ...unrated.asCustomer, reason: 'The work was not finished properly' }, deps(db));
    assert.deepEqual(await ids({ group: 'cancelled' }), [open.id]);
    assert.deepEqual(await ids({ group: 'ongoing' }), [id(unrated)], 'an open complaint is still ongoing');
    assert.deepEqual(await ids({ needsReview: true }), []);

    const mine = await followUp.listOwnReviews({ userId: A }, deps(db));
    assert.equal(mine.pagination.total, 1);
    assert.deepEqual([mine.items[0].rating, mine.items[0].comment, mine.items[0].booking.id], [5, 'Very good', id(rated)]);
    assert.deepEqual([mine.items[0].booking.service.name, mine.items[0].booking.provider.displayName], ['AC Repair', 'Provider 1']);
    assert.deepEqual((await followUp.listOwnReviews({ userId: 999 }, deps(db))).items, []);
  });

  test('complaint: within 72 hours, once; no review while it is open', async () => {
    const db = makeDb();
    const b = await finish(db);
    const reason = 'The AC stopped again';
    const late = () => new Date(NOW.getTime() + 72 * HOUR + 1);
    assert.equal((await service.getForCustomer(b.asCustomer, deps(db, { now: late }))).canDispute, false);
    await rejectsWith(followUp.openDispute({ ...b.asCustomer, reason }, deps(db, { now: late })), 409, 'DISPUTE_NOT_ALLOWED');
    const out = await followUp.openDispute({ ...b.asCustomer, reason }, deps(db));
    assert.deepEqual([out.status, out.statusReason, out.canDispute, out.canReview], ['DISPUTED', reason, false, false]);
    assert.equal(db.data.notifications.at(-1).notificationType, 'BOOKING_DISPUTED');
    await rejectsWith(followUp.createReview({ ...b.asCustomer, rating: 1 }, deps(db)), 409, 'INVALID_BOOKING_TRANSITION');
    db.data.bookings[0].status = 'COMPLETED'; // settled by an admin
    await rejectsWith(followUp.openDispute({ ...b.asCustomer, reason }, deps(db)), 409, 'DISPUTE_NOT_ALLOWED');
  });
});

// =================================================================================
describe('Booking chat', () => {
  const setup = async () => {
    const db = makeDb();
    const { booking } = await book(db);
    const pushes = [];
    const d = deps(db, { pushToUser: (m) => pushes.push(m) });
    const C = { userId: A, bookingId: booking.id, side: 'CUSTOMER' };
    const P = { userId: provider(1), bookingId: booking.id, side: 'PROVIDER' };
    return { db, d, pushes, C, P };
  };

  test('closed until accepted, only for the two sides, read-only after cancellation', async () => {
    const { db, d, C, P } = await setup();
    assert.deepEqual(await chat.list(C, d), { items: [], hasMore: false, canSend: false, unreadCount: 0, otherLastReadAt: null });
    await rejectsWith(chat.send({ ...C, body: 'Hi' }, d), 409, 'CHAT_CLOSED');
    await service.accept(P, d);
    await chat.send({ ...C, body: 'Which floor?' }, d);
    for (const stranger of [{ ...C, userId: B }, { ...P, userId: provider(2) }, { ...C, userId: provider(1) }]) {
      await rejectsWith(chat.list(stranger, d), 404, 'BOOKING_NOT_FOUND');
      await rejectsWith(chat.send({ ...stranger, body: 'x' }, d), 404, 'BOOKING_NOT_FOUND');
      await rejectsWith(chat.markRead({ ...stranger, messageId: 1 }, d), 404, 'BOOKING_NOT_FOUND');
    }
    await service.cancelByProvider({ ...P, reason: 'Ill' }, d);
    const after = await chat.list(C, d);
    assert.deepEqual([after.canSend, after.items.length], [false, 1]);
    await rejectsWith(chat.send({ ...P, body: 'Sorry' }, d), 409, 'CHAT_CLOSED');
    assert.equal(db.data.messages.length, 1);
  });

  test('unread counts, read marks and cursors', async () => {
    const { d, C, P } = await setup();
    await service.accept(P, d);
    for (const [who, text] of [[C, 'one'], [C, 'two'], [P, 'three'], [C, 'four']]) await chat.send({ ...who, body: text }, d);
    const seen = await chat.list(P, d);
    assert.deepEqual(seen.items.map((m) => [m.id, m.isMine, m.body]), [[1, false, 'one'], [2, false, 'two'], [3, true, 'three'], [4, false, 'four']]);
    assert.equal(seen.unreadCount, 3);
    assert.equal((await service.getForProvider(P, d)).unreadMessages, 3);
    assert.equal((await service.getForCustomer(C, d)).unreadMessages, 1);
    assert.deepEqual(await chat.markRead({ ...P, messageId: 2 }, d), { unreadCount: 1 });
    assert.deepEqual(await chat.markRead({ ...P, messageId: 1 }, d), { unreadCount: 1 }, 'never moves back');
    assert.equal((await chat.list(C, d)).otherLastReadAt, seen.items[1].createdAt);
    await rejectsWith(chat.markRead({ ...P, messageId: 99 }, d), 404, 'MESSAGE_NOT_FOUND');
    const ids = async (q) => { const r = await chat.list({ ...C, ...q }, d); return [r.items.map((m) => m.id), r.hasMore]; };
    assert.deepEqual(await ids({ limit: 2 }), [[3, 4], true]);
    assert.deepEqual(await ids({ limit: 2, beforeId: 3 }), [[1, 2], false]);
    assert.deepEqual(await ids({ limit: 2, afterId: 1 }), [[2, 3], true]);
    assert.deepEqual(await ids({ afterId: 4 }), [[], false]);
  });

  test('two first messages at once make one chat; push has no text; history does not show the chat', async () => {
    const { db, d, pushes, C, P } = await setup();
    await service.accept(P, d);
    pushes.length = 0;
    const saved = db.data.notifications.length;
    await Promise.all([chat.send({ ...C, body: 'My secret address' }, d), chat.send({ ...P, body: 'On my way' }, d)]);
    assert.equal(db.data.participants.length, 2);
    assert.equal(db.data.events.filter((e) => e.eventType === 'BOOKING_CHAT_STARTED').length, 1);
    assert.deepEqual(pushes.map((p) => [p.userId, p.data.type, p.data.recipient]).sort(), [[A, 'BOOKING_MESSAGE', 'CUSTOMER'], [provider(1), 'BOOKING_MESSAGE', 'PROVIDER']].sort());
    assert.doesNotMatch(json(pushes), /secret|On my way/);
    assert.equal(db.data.notifications.length, saved, 'no in-app notification per message');
    for (const view of [await service.getForCustomer(C, d), await service.getForProvider(P, d)]) {
      assert.equal(view.canChat, true);
      assert.equal(view.events.some((e) => e.eventType === 'BOOKING_CHAT_STARTED'), false);
    }
  });

  test('open for 72 hours after completion; a deleted sender leaves an empty message', async () => {
    const { db, d, C, P } = await setup();
    await service.accept(P, d);
    await service.start(P, d);
    await service.complete({ ...P, finalAmount: '500.00' }, d);
    await chat.send({ ...C, body: 'Thanks' }, d);
    const at = (h) => ({ ...d, now: () => new Date(NOW.getTime() + h * 3600 * 1000) });
    assert.equal((await chat.list(C, at(72))).canSend, true);
    await rejectsWith(chat.send({ ...C, body: 'Late' }, at(73)), 409, 'CHAT_CLOSED');
    Object.assign(db.data.messages[0], { body: null, deletedAt: NOW });
    assert.equal((await chat.list(P, d)).items[0].body, null);
  });

  test('validators', () => {
    const { sendMessageBody: s, messageListQuery: q } = validators;
    assert.equal(s.parse({ body: '  hi ' }).body, 'hi');
    for (const bad of [{}, { body: '  ' }, { body: 'x'.repeat(1001) }, { body: 'x', senderId: 5 }]) assert.equal(s.safeParse(bad).success, false);
    assert.equal(q.parse({}).limit, 50);
    for (const bad of [{ limit: '101' }, { afterId: '1', beforeId: '9' }, { afterId: 'x' }]) assert.equal(q.safeParse(bad).success, false);
  });
});

// =================================================================================
describe('Live location of the provider', () => {
  const TIME = new Date(LATER).getTime();
  const POS = { latitude: 22.58, longitude: 88.37 };
  const setup = async () => {
    const db = makeDb();
    const { booking } = await book(db);
    const pushes = [];
    // minutes: relative to the booked time
    const at = (minutes) => deps(db, { now: () => new Date(TIME + minutes * 60000), pushToUser: (m) => pushes.push(m.data.type) });
    return { db, at, pushes, C: { userId: A, bookingId: booking.id }, P: { userId: provider(1), bookingId: booking.id } };
  };

  test('only for the accepted booking of this provider, close to its time', async () => {
    const { db, at, C, P } = await setup();
    await rejectsWith(location.share({ ...P, ...POS }, at(-30)), 409, 'LOCATION_NOT_ALLOWED');
    await service.accept(P, deps(db));
    for (const m of [-121, 241]) await rejectsWith(location.share({ ...P, ...POS }, at(m)), 409, 'LOCATION_NOT_ALLOWED');
    await rejectsWith(location.share({ ...P, ...POS, userId: provider(2) }, at(-30)), 404, 'BOOKING_NOT_FOUND');
    assert.equal(db.data.locations.length, 0);
    await location.share({ ...P, ...POS }, at(-30));
    await rejectsWith(location.getForCustomer({ ...C, userId: B }, at(-30)), 404, 'BOOKING_NOT_FOUND');
    await rejectsWith(location.stop({ ...P, userId: provider(2) }, at(-30)), 404, 'BOOKING_NOT_FOUND');
    assert.equal((await service.getForCustomer(C, at(-30))).canTrackProvider, true);
    assert.equal((await service.getForProvider(P, at(-300))).canShareLocation, false);
  });

  test('customer sees the latest position; one row, one notification; old positions are hidden', async () => {
    const { db, at, pushes, C, P } = await setup();
    await service.accept(P, at(-1000));
    pushes.length = 0;
    assert.equal((await location.getForCustomer(C, at(-30))).location, null);
    await Promise.all([location.share({ ...P, ...POS }, at(-30)), location.share({ ...P, ...POS }, at(-30))]);
    await location.share({ ...P, latitude: 22.5726, longitude: 88.3639 }, at(-29));
    assert.equal(db.data.locations.length, 1);
    assert.deepEqual(pushes, ['BOOKING_ON_THE_WAY']);
    const seen = (await location.getForCustomer(C, at(-29))).location;
    assert.deepEqual([seen.latitude, seen.isLive, seen.distanceKm], [22.5726, true, 0]);
    assert.equal((await location.getForCustomer(C, at(-25))).location.isLive, false);
    assert.equal((await location.getForCustomer(C, at(-18))).location, null, 'older than 10 minutes');
    await location.stop(P, at(-18));
    assert.equal(db.data.locations.length, 0);
    await location.share({ ...P, ...POS }, at(-17));
    assert.deepEqual(pushes, ['BOOKING_ON_THE_WAY'], 'sharing again does not notify again');
  });

  test('arrival time: by road, asked at most once in 2 minutes; never breaks the position', async () => {
    const { at, C, P } = await setup();
    await service.accept(P, at(-1000));
    await location.share({ ...P, ...POS }, at(-30));
    const calls = [];
    let trip = { distanceMeters: 4230, seconds: 600 };
    const maps = { ready: true, route: async (x) => (calls.push(x), trip || Promise.reject(new Error('down'))) };
    const see = async (minutes, m = maps) => location.getForCustomer(C, { ...at(minutes), maps: m });
    assert.equal((await see(-30, { ready: false })).eta, null, 'no map key');
    const first = (await see(-30)).eta;
    assert.deepEqual([first.minutes, first.roadDistanceKm, first.arrivesAt], [10, 4.2, new Date(TIME - 20 * 60000).toISOString()]);
    assert.deepEqual([calls[0].from.latitude, calls[0].to.latitude], [POS.latitude, 22.5726]);
    await location.share({ ...P, ...POS }, at(-29));
    assert.equal((await see(-29)).eta.minutes, 9, 'counts down without a new request');
    assert.equal(calls.length, 1);
    trip = null;
    await location.share({ ...P, ...POS }, at(-28));
    const failed = await see(-28);
    assert.deepEqual([failed.eta, failed.location.isLive, calls.length], [null, true, 2]);
    assert.equal((await see(-26)).eta, null, 'position is not live');
    assert.equal(calls.length, 2);
  });

  test('the position is deleted when the work starts, on cancellation and when the booking moves', async () => {
    const move = { scheduledAt: new Date(TIME + 24 * 3600 * 1000) };
    for (const leave of [
      ({ P, at }) => service.start(P, at(-70)),
      ({ P, at }) => service.cancelByProvider({ ...P, reason: 'Ill' }, at(-70)),
      ({ C, at }) => service.cancel(C, at(-70)),
      ({ C, at }) => service.reschedule({ ...C, ...move }, at(-70)),
    ]) {
      const s = await setup();
      await service.accept(s.P, s.at(-1000));
      await location.share({ ...s.P, ...POS }, s.at(-75));
      await leave(s);
      assert.equal(s.db.data.locations.length, 0);
      assert.deepEqual([(await location.getForCustomer(s.C, s.at(-70))).canTrack], [false]);
    }
  });

  test('a cleanup failure never breaks the booking; validator refuses bad positions', async () => {
    const { db, at, P } = await setup();
    await service.accept(P, at(-1000));
    db.prisma.serviceBookingLocation = undefined;
    assert.equal((await service.start(P, at(-10))).status, 'IN_PROGRESS');
    for (const bad of [{}, { latitude: 0, longitude: 0 }, { latitude: 91, longitude: 1 }, { latitude: '22.5', longitude: 88 }, { ...POS, bookingId: 2 }]) {
      assert.equal(validators.locationBody.safeParse(bad).success, false);
    }
  });
});

// =================================================================================
describe('HTTP routes (stubbed login, in-memory Prisma)', () => {
  const withServer = async (fn, { limiter } = {}) => {
    const app = express();
    if (limiter) app.use('/api', limiter);
    app.use(express.json());
    app.use('/api', require('../src/routes'));
    app.use(errorHandler);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      await fn(server);
    } finally {
      await new Promise((r) => server.close(r));
    }
  };
  const call = (server, method, path, { body: b, headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const payload = b === undefined ? undefined : JSON.stringify(b);
      const h = { ...headers, ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) };
      const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path, headers: h, agent: false }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = null;
          }
          resolve({ status: res.statusCode, json: parsed });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  const as = (userId, extra = {}) => ({ 'X-Test-User': String(userId), ...extra });
  const asProvider = (n) => as(provider(n), { 'X-Test-Roles': 'CUSTOMER,SERVICE_PROVIDER', 'X-Active-Role': 'SERVICE_PROVIDER' });
  // The HTTP layer uses the real clock: book a time safely inside the window.
  const soon = () => new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  const createBody = (over = {}) => ({ providerPublicId: pub(1), addressId: 1, scheduledAt: soon(), ...over });
  const ROUTES = [
    ['POST', `/api/services/${SVC}/bookings`, createBody()],
    ['GET', '/api/customer/bookings'],
    ['GET', '/api/customer/bookings/1'],
    ['POST', '/api/customer/bookings/1/cancel', {}],
    ['GET', '/api/provider/bookings'],
    ['GET', '/api/provider/bookings/1'],
    ['POST', '/api/provider/bookings/1/accept', {}],
    ['POST', '/api/provider/bookings/1/reject', {}],
    ['POST', '/api/provider/bookings/1/start', {}],
    ['POST', '/api/provider/bookings/1/progress', { note: 'Arrived' }],
    ['POST', '/api/provider/bookings/1/complete', { finalAmount: 500 }],
    ['POST', '/api/provider/bookings/1/cancel', { reason: 'Ill' }],
    ['POST', '/api/provider/bookings/1/cash-received', {}],
    ['GET', '/api/provider/cash-summary'],
    ['GET', '/api/provider/working-hours'],
    ['PUT', '/api/provider/working-hours', { days: [] }],
    ['POST', '/api/provider/bookings/1/quote', { amount: 700 }],
    ['POST', '/api/customer/bookings/1/quote-decision', { quoteId: 1, decision: 'ACCEPT' }],
    ['POST', '/api/customer/bookings/1/reschedule', { scheduledAt: soon() }],
    ['POST', '/api/customer/bookings/1/review', { rating: 5 }],
    ['GET', '/api/customer/reviews'],
    ['POST', '/api/customer/bookings/1/dispute', { reason: 'The leak is still there' }],
    ['PUT', '/api/provider/bookings/1/location', { latitude: 22.58, longitude: 88.37 }],
    ['DELETE', '/api/provider/bookings/1/location'],
    ['GET', '/api/customer/bookings/1/provider-location'],
    ...['customer', 'provider'].flatMap((side) => [
      ['GET', `/api/${side}/bookings/1/messages`],
      ['POST', `/api/${side}/bookings/1/messages`, { body: 'Hello' }],
      ['POST', `/api/${side}/bookings/1/messages/read`, { messageId: 1 }],
    ]),
  ];

  test('every booking route rejects missing, admin and forged tokens (401)', async () => {
    const adminToken = signAccessToken({ userPublicId: 'u-admin', sessionPublicId: 's-admin', audience: config.auth.adminAudience });
    await withServer(async (server) => {
      for (const [method, path, b] of ROUTES) {
        for (const headers of [{}, { authorization: `Bearer ${adminToken}` }, { authorization: 'Bearer not-a-jwt' }]) {
          const res = await call(server, method, path, { body: b, headers });
          assert.equal(res.status, 401, `${method} ${path}`);
          assert.equal(res.json.success, false);
        }
      }
    });
  });

  test('wrong role or active role: 403 (customer routes vs provider routes)', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      for (const [method, path, b] of ROUTES.filter(([, p]) => !p.startsWith('/api/provider'))) {
        const noRole = await call(server, method, path, { body: b, headers: as(A, { 'X-Test-Roles': 'SERVICE_PROVIDER' }) });
        assert.equal(noRole.status, 403, `${method} ${path}`);
        assert.equal(noRole.json.code, 'ROLE_REQUIRED');
        const acting = await call(server, method, path, { body: b, headers: asProvider(1) });
        assert.equal(acting.json.code, 'ACTIVE_ROLE_MISMATCH', `${method} ${path}`);
      }
      for (const [method, path, b] of ROUTES.filter(([, p]) => p.startsWith('/api/provider'))) {
        const customerOnly = await call(server, method, path, { body: b, headers: as(A) });
        assert.equal(customerOnly.status, 403, `${method} ${path}`);
        assert.equal(customerOnly.json.code, 'ROLE_REQUIRED');
        const acting = await call(server, method, path, { body: b, headers: as(provider(1), { 'X-Test-Roles': 'CUSTOMER,SERVICE_PROVIDER', 'X-Active-Role': 'CUSTOMER' }) });
        assert.equal(acting.json.code, 'ACTIVE_ROLE_MISMATCH', `${method} ${path}`);
      }
    });
    assert.equal(currentDb.data.bookings.length, 0);
  });

  test('full flow: book, replay, list, provider accepts, customer cancels', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      const created = await call(server, 'POST', `/api/services/${SVC}/bookings`, { body: createBody({ idempotencyKey: 'flow-0001', customerNote: 'Leaking' }), headers: as(A) });
      assert.equal(created.status, 201, json(created.json));
      assert.equal(created.json.data.created, true);
      const id = created.json.data.booking.id;
      const replay = await call(server, 'POST', `/api/services/${SVC}/bookings`, { body: { ...createBody({ idempotencyKey: 'flow-0001', customerNote: 'Leaking' }), scheduledAt: created.json.data.booking.scheduledAt }, headers: as(A) });
      assert.equal(replay.status, 200);
      assert.equal(replay.json.data.booking.id, id);

      const mine = await call(server, 'GET', '/api/customer/bookings?status=REQUESTED', { headers: as(A) });
      assert.deepEqual(mine.json.data.items.map((b) => b.id), [id]);
      const incoming = await call(server, 'GET', '/api/provider/bookings', { headers: asProvider(1) });
      assert.deepEqual(incoming.json.data.items.map((b) => b.id), [id]);
      assert.equal(incoming.json.data.items[0].address, null);

      const accepted = await call(server, 'POST', `/api/provider/bookings/${id}/accept`, { body: {}, headers: asProvider(1) });
      assert.equal(accepted.status, 200, json(accepted.json));
      assert.equal(accepted.json.data.booking.status, 'ACCEPTED');
      const twice = await call(server, 'POST', `/api/provider/bookings/${id}/accept`, { body: {}, headers: asProvider(1) });
      assert.equal(twice.status, 409);
      assert.equal(twice.json.code, 'INVALID_BOOKING_TRANSITION');

      const detail = await call(server, 'GET', `/api/customer/bookings/${id}`, { headers: as(A) });
      assert.equal(detail.json.data.booking.status, 'ACCEPTED');
      assert.equal(detail.json.data.booking.canCancel, true);
      assert.deepEqual(
        detail.json.data.booking.events.map((e) => e.eventType),
        ['BOOKING_CREATED', 'BOOKING_ACCEPTED']
      );

      const cancelled = await call(server, 'POST', `/api/customer/bookings/${id}/cancel`, { body: { reason: 'Fixed it myself' }, headers: as(A) });
      assert.equal(cancelled.status, 200);
      assert.equal(cancelled.json.data.booking.status, 'CANCELLED');
      const again = await call(server, 'POST', `/api/customer/bookings/${id}/cancel`, { body: {}, headers: as(A) });
      assert.deepEqual([again.status, again.json.data.alreadyCancelled], [200, true]);
    });
  });

  test('IDOR: other customers and providers get 404 and change nothing', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      const created = await call(server, 'POST', `/api/services/${SVC}/bookings`, { body: createBody(), headers: as(A) });
      const id = created.json.data.booking.id;
      const before = json(currentDb.data.bookings);
      for (const [method, path, headers, b] of [
        ['GET', `/api/customer/bookings/${id}`, as(B)],
        ['POST', `/api/customer/bookings/${id}/cancel`, as(B), {}],
        ['GET', `/api/provider/bookings/${id}`, asProvider(2)],
        ['POST', `/api/provider/bookings/${id}/accept`, asProvider(2), {}],
        ['POST', `/api/provider/bookings/${id}/reject`, asProvider(2), {}],
        ['POST', `/api/provider/bookings/${id}/start`, asProvider(2), {}],
        ['POST', `/api/provider/bookings/${id}/progress`, asProvider(2), { note: 'x' }],
        ['POST', `/api/provider/bookings/${id}/complete`, asProvider(2), { finalAmount: 1 }],
        ['POST', `/api/provider/bookings/${id}/cancel`, asProvider(2), { reason: 'x' }],
        ['POST', `/api/provider/bookings/${id}/cash-received`, asProvider(2), {}],
        ['POST', `/api/customer/bookings/${id}/reschedule`, as(B), { scheduledAt: new Date(Date.now() + 3 * 86400000).toISOString() }],
        ['POST', `/api/customer/bookings/${id}/review`, as(B), { rating: 1 }],
        ['POST', `/api/customer/bookings/${id}/dispute`, as(B), { reason: 'Not my booking' }],
      ]) {
        const res = await call(server, method, path, { body: b, headers });
        assert.equal(res.status, 404, `${method} ${path}`);
        assert.equal(res.json.code, 'BOOKING_NOT_FOUND');
      }
      assert.equal(json(currentDb.data.bookings), before);
      const otherList = await call(server, 'GET', '/api/customer/bookings', { headers: as(B) });
      assert.deepEqual(otherList.json.data.items, []);
      // A customer id or price in the body never reaches the service.
      const forged = await call(server, 'POST', `/api/services/${SVC}/bookings`, { body: createBody({ customerId: 501, listedPrice: '1.00' }), headers: as(B) });
      assert.equal(forged.status, 400);
      assert.equal(forged.json.code, 'VALIDATION_ERROR');
    });
  });

  test('invalid ids, bodies and queries: 400 before any lookup; page size capped', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      for (const [method, path, b, headers] of [
        ['POST', `/api/services/not-a-uuid/bookings`, createBody(), as(A)],
        ['POST', `/api/services/${SVC}/bookings`, createBody({ scheduledAt: '2026-12-20 10:00' }), as(A)],
        ['POST', `/api/services/${SVC}/bookings`, { addressId: 1 }, as(A)],
        ['GET', '/api/customer/bookings/abc', undefined, as(A)],
        ['GET', '/api/customer/bookings?pageSize=500', undefined, as(A)],
        ['GET', '/api/customer/bookings?status=PENDING', undefined, as(A)],
        ['POST', '/api/customer/bookings/1/cancel', { reason: 'x'.repeat(501) }, as(A)],
        ['GET', '/api/provider/bookings?pageSize=51', undefined, asProvider(1)],
        ['POST', '/api/provider/bookings/0/accept', {}, asProvider(1)],
        ['POST', '/api/provider/bookings/1/accept', { status: 'COMPLETED' }, asProvider(1)],
        ['POST', '/api/provider/bookings/1/reject', { reason: 5 }, asProvider(1)],
        ['POST', '/api/provider/bookings/1/progress', {}, asProvider(1)],
        ['POST', '/api/provider/bookings/1/progress', { note: '   ' }, asProvider(1)],
        ['POST', '/api/provider/bookings/1/complete', { finalAmount: -1 }, asProvider(1)],
        ['POST', '/api/provider/bookings/1/complete', { finalAmount: '10.555' }, asProvider(1)],
        ['POST', '/api/provider/bookings/1/complete', { finalAmount: 10, status: 'PAID' }, asProvider(1)],
        ['POST', '/api/provider/bookings/1/cancel', {}, asProvider(1)],
        ['POST', '/api/customer/bookings/1/review', { rating: 6 }, as(A)],
        ['POST', '/api/provider/bookings/1/quote', { amount: 0 }, asProvider(1)],
        ['POST', '/api/provider/bookings/1/quote', {}, asProvider(1)],
        ['POST', '/api/customer/bookings/1/quote-decision', { quoteId: 1, decision: 'YES' }, as(A)],
        ['POST', '/api/customer/bookings/1/review', { rating: 4.5 }, as(A)],
        ['POST', '/api/customer/bookings/1/dispute', { reason: 'bad' }, as(A)],
        ['POST', '/api/customer/bookings/1/reschedule', {}, as(A)],
        ['GET', '/api/providers/abc/reviews', undefined, as(A)],
        ['POST', '/api/provider/bookings/1/cancel', { reason: ' ' }, asProvider(1)],
      ]) {
        const res = await call(server, method, path, { body: b, headers });
        assert.equal(res.status, 400, `${method} ${path}`);
        assert.equal(res.json.code, 'VALIDATION_ERROR');
      }
    });
    assert.equal(currentDb.data.bookings.length, 0);
  });

  test('rate limit: booking routes use the general /api limiter (no dedicated exception)', async () => {
    const { createRateLimiters, dedicatedLimiterFor } = require('../src/middleware/rateLimiters');
    for (const [method, path] of ROUTES) {
      const [p] = path.split('?');
      assert.equal(dedicatedLimiterFor({ method, baseUrl: '', path: p, headers: {}, get: () => undefined }), null, `${method} ${path}`);
    }
    const { apiRateLimiter } = createRateLimiters({ ...config.rateLimit, globalMax: 2 });
    currentDb = makeDb();
    await withServer(
      async (server) => {
        const statuses = [];
        for (let i = 0; i < 3; i += 1) statuses.push((await call(server, 'GET', '/api/customer/bookings', { headers: as(A) })).status);
        assert.deepEqual(statuses, [200, 200, 429]);
      },
      { limiter: apiRateLimiter }
    );
  });

  test('Phase 6.13 execution lifecycle: accept -> start -> progress -> complete + concurrency', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      const created = await call(server, 'POST', `/api/services/${SVC}/bookings`, { body: createBody(), headers: as(A) });
      const id = created.json.data.booking.id;

      // Cannot start before accept
      assert.equal((await call(server, 'POST', `/api/provider/bookings/${id}/start`, { body: {}, headers: asProvider(1) })).status, 409);

      // Coverage revalidation on accept: outside service area is refused (409 OUTSIDE_SERVICE_AREA)
      currentDb.uncovered.add(81n);
      const uncoveredRes = await call(server, 'POST', `/api/provider/bookings/${id}/accept`, { body: {}, headers: asProvider(1) });
      assert.equal(uncoveredRes.status, 409);
      assert.equal(uncoveredRes.json.code, 'OUTSIDE_SERVICE_AREA');
      currentDb.uncovered.delete(81n);

      // Accept -> Start -> Progress
      assert.equal((await call(server, 'POST', `/api/provider/bookings/${id}/accept`, { body: {}, headers: asProvider(1) })).status, 200);
      assert.equal((await call(server, 'POST', `/api/provider/bookings/${id}/progress`, { body: { note: 'Too early' }, headers: asProvider(1) })).status, 409);

      // Not started yet: cannot be completed
      assert.equal((await call(server, 'POST', `/api/provider/bookings/${id}/complete`, { body: { finalAmount: 500 }, headers: asProvider(1) })).status, 409);

      const started = await call(server, 'POST', `/api/provider/bookings/${id}/start`, { body: {}, headers: asProvider(1) });
      assert.equal(started.status, 200);
      assert.equal(started.json.data.booking.status, 'IN_PROGRESS');
      assert.equal(started.json.data.booking.canUpdateProgress, true);
      assert.equal(started.json.data.booking.canComplete, true);
      assert.equal(started.json.data.booking.canCancel, false);

      // Customer cannot cancel once IN_PROGRESS
      assert.equal((await call(server, 'POST', `/api/customer/bookings/${id}/cancel`, { body: {}, headers: as(A) })).status, 409);

      const prog = await call(server, 'POST', `/api/provider/bookings/${id}/progress`, { body: { note: 'Replaced capacitor' }, headers: asProvider(1) });
      assert.equal(prog.status, 200);
      assert.equal(prog.json.data.booking.statusReason, 'Replaced capacitor');

      // Work has started: the provider can no longer cancel; completing needs an amount.
      assert.equal((await call(server, 'POST', `/api/provider/bookings/${id}/cancel`, { body: { reason: 'x' }, headers: asProvider(1) })).status, 409);
      const noAmount = await call(server, 'POST', `/api/provider/bookings/${id}/complete`, { body: {}, headers: asProvider(1) });
      assert.deepEqual([noAmount.status, noAmount.json.code], [400, 'INVALID_FINAL_AMOUNT']);
      const done = await call(server, 'POST', `/api/provider/bookings/${id}/complete`, { body: { finalAmount: 650.5, note: 'Gas refilled' }, headers: asProvider(1) });
      assert.equal(done.status, 200, json(done.json));
      assert.deepEqual([done.json.data.booking.status, done.json.data.booking.pricing.finalAmount], ['COMPLETED', '650.50']);
      const twice = await call(server, 'POST', `/api/provider/bookings/${id}/complete`, { body: { finalAmount: 900 }, headers: asProvider(1) });
      assert.equal(twice.status, 409);
      assert.equal(currentDb.data.bookings[0].finalAmount, '650.50');

      // Customer and provider details return sanitized event history
      const custDetail = await call(server, 'GET', `/api/customer/bookings/${id}`, { headers: as(A) });
      const provDetail = await call(server, 'GET', `/api/provider/bookings/${id}`, { headers: asProvider(1) });
      assert.deepEqual(
        custDetail.json.data.booking.events.map((e) => e.eventType),
        ['BOOKING_CREATED', 'BOOKING_ACCEPTED', 'BOOKING_STARTED', 'BOOKING_PROGRESS_UPDATED', 'BOOKING_COMPLETED']
      );
      assert.deepEqual(
        provDetail.json.data.booking.events.map((e) => e.eventType),
        ['BOOKING_CREATED', 'BOOKING_ACCEPTED', 'BOOKING_STARTED', 'BOOKING_PROGRESS_UPDATED', 'BOOKING_COMPLETED']
      );
      assert.equal(JSON.stringify(custDetail.json.data.booking.events).includes('actorUserId'), false);
    });

    // Simultaneous start + cancel on ACCEPTED booking: exactly one wins
    for (let i = 0; i < 10; i += 1) {
      const db = makeDb();
      const created = await book(db);
      await service.accept({ userId: provider(1), bookingId: created.booking.id }, deps(db));
      const results = await Promise.allSettled([
        service.start({ userId: provider(1), bookingId: created.booking.id }, deps(db)),
        service.cancel({ userId: A, bookingId: created.booking.id, reason: 'Cancel' }, deps(db)),
      ]);
      const ok = results.filter((r) => r.status === 'fulfilled');
      const failed = results.filter((r) => r.status === 'rejected');
      assert.equal(ok.length, 1, `round ${i}`);
      assert.ok(['BOOKING_STATUS_CHANGED', 'INVALID_BOOKING_TRANSITION'].includes(failed[0].reason.errorCode));
    }
  });

  test('Phase 6.14 snapshot immutability: service details captured at booking creation never change when catalog is edited later', async () => {
    const db = makeDb();
    const catalog = db.data.catalogs.find((c) => c.publicId === SVC);
    catalog.description = 'Initial AC description';
    catalog.includedServices = JSON.stringify(['AC inspection', 'Basic servicing']);
    catalog.excludedServices = JSON.stringify(['Spare parts']);
    catalog.additionalCharges = JSON.stringify([{ title: 'Gas Refill', description: 'Charged separately' }]);
    catalog.termsAndConditions = '15 days warranty';
    catalog.serviceInstructions = 'Keep power on';

    const created = await book(db);
    const row = db.data.bookings.find((b) => b.id === BigInt(created.booking.id));
    const snapBefore = JSON.parse(row.serviceSnapshot);
    assert.deepEqual(snapBefore.details, {
      description: 'Initial AC description',
      includedServices: ['AC inspection', 'Basic servicing'],
      excludedServices: ['Spare parts'],
      additionalCharges: [{ title: 'Gas Refill', description: 'Charged separately' }],
      termsAndConditions: '15 days warranty',
      serviceInstructions: 'Keep power on',
    });

    // Mutate catalog after booking is created
    catalog.includedServices = JSON.stringify(['Something else']);
    catalog.termsAndConditions = 'Changed terms';
    await service.getForCustomer({ userId: A, bookingId: created.booking.id }, deps(db));
    const snapAfter = JSON.parse(db.data.bookings.find((b) => b.id === BigInt(created.booking.id)).serviceSnapshot);
    assert.deepEqual(snapAfter.details, snapBefore.details);
  });
});
