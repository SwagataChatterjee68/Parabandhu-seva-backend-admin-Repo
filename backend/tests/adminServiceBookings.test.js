// Phase 6.8A - Admin service booking management (views, support actions, cancellation setting).
// NO DATABASE: runs under NODE_ENV=test, where every database entry point refuses to
// connect (single-database policy). Prisma is replaced by an in-memory store; the
// settings transaction imitates SELECT ... FOR UPDATE with a lock held until the
// transaction ends. For the HTTP tests the admin login check is replaced by a header
// stub (X-Test-Admin: super | services | other); the real router, permission checks,
// validators, controllers, services and error handler are used.
// No real database integration test ran.
//
//   node --test tests/adminServiceBookings.test.js   (part of `npm run test:safe`)
const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');

const dec = (v) => ({ toString: () => String(v) });
const SVC = '22222222-2222-4222-8222-000000000001'; // AC Repair
const SVC2 = '22222222-2222-4222-8222-000000000002'; // Plumbing
const pub = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;

// ---- Fixtures (full rows, including fields that must never be returned) -----------------
const users = () => ({
  501: { id: 501n, publicId: pub(501), fullName: 'Ritika Sen', phone: '+919800000501', email: 'ritika@example.test', passwordHash: 'HASH', status: 'ACTIVE', deletedAt: null },
  502: { id: 502n, publicId: pub(502), fullName: 'Arjun Das', phone: '+919800000502', email: 'arjun@example.test', passwordHash: 'HASH', status: 'ACTIVE', deletedAt: new Date('2026-12-10T00:00:00Z') },
  601: { id: 601n, publicId: pub(601), fullName: 'Mohan Kumar', phone: '+919800000601', email: 'mohan@example.test', passwordHash: 'HASH', status: 'ACTIVE', deletedAt: null },
});

const serviceSnapshot = (name, publicId) =>
  JSON.stringify({
    version: 1,
    catalog: { publicId, name, slug: name.toLowerCase().replace(/\s+/g, '-') },
    category: { id: 2, name: 'Home Appliances' },
    listing: { id: 31, title: `${name} by Mohan`, slug: 'x', serviceType: 'HOME_VISIT' },
    provider: { publicId: pub(601), displayName: 'Mohan Kumar' },
    pricing: { pricingModel: 'FIXED', basePrice: '499.00', currency: 'INR' },
    capturedAt: '2026-12-15T10:00:00.000Z',
  });
const addressSnapshot = JSON.stringify({
  version: 1,
  sourceAddressId: 9,
  label: 'HOME',
  contactName: 'Ritika Sen',
  contactPhone: '+919800000501',
  recipientName: null,
  phone: null,
  addressLine1: '12 Lake Road',
  addressLine2: 'Salt Lake',
  landmark: 'Near park',
  city: 'Kolkata',
  district: 'North 24 Parganas',
  state: 'West Bengal',
  postalCode: '700091',
  countryCode: 'IN',
  latitude: 22.58,
  longitude: 88.41,
  formattedAddress: '12 Lake Road, Salt Lake, Kolkata, West Bengal 700091',
  capturedAt: '2026-12-15T10:00:00.000Z',
});

const makeDb = () => {
  const u = users();
  const provider = { id: 71n, userId: 601n, displayName: 'Mohan AC Works', verificationStatus: 'APPROVED', contactPhone: '+919800000777', user: u[601] };
  const listing = (catalogPublicId, name) => ({ id: 31n, title: `${name} by Mohan`, serviceCatalog: { publicId: catalogPublicId, name } });
  const base = {
    serviceId: 31n,
    providerId: 71n,
    addressSnapshot,
    pricingModel: 'FIXED',
    listedPrice: dec('499.00'),
    currency: 'INR',
    quotedAmount: null,
    finalAmount: null,
    idempotencyKey: 'secret-idem-key-1',
    customerNote: 'AC not cooling',
    statusReason: null,
    respondedAt: null,
    cancelledAt: null,
    cancelledBy: null,
    provider,
  };
  const bookings = [
    { ...base, id: 1n, bookingCode: 'PBS-AAAA-BBBB-01', status: 'REQUESTED', scheduledAt: new Date('2026-12-20T05:00:00Z'), createdAt: new Date('2026-12-15T10:00:00Z'), updatedAt: new Date('2026-12-15T10:00:00Z'), customerId: 501n, customer: u[501], serviceSnapshot: serviceSnapshot('AC Repair', SVC), service: listing(SVC, 'AC Repair') },
    { ...base, id: 2n, bookingCode: 'PBS-CCCC-DDDD-02', status: 'ACCEPTED', scheduledAt: new Date('2026-12-21T05:00:00Z'), createdAt: new Date('2026-12-15T11:00:00Z'), updatedAt: new Date('2026-12-15T12:00:00Z'), respondedAt: new Date('2026-12-15T12:00:00Z'), customerId: 501n, customer: u[501], serviceSnapshot: serviceSnapshot('Plumbing', SVC2), service: listing(SVC2, 'Plumbing') },
    { ...base, id: 3n, bookingCode: 'PBS-EEEE-FFFF-03', status: 'CANCELLED', scheduledAt: new Date('2026-12-19T20:00:00Z'), createdAt: new Date('2026-12-14T09:00:00Z'), updatedAt: new Date('2026-12-14T10:00:00Z'), cancelledAt: new Date('2026-12-14T10:00:00Z'), cancelledBy: 'CUSTOMER', statusReason: 'Plans changed', customerId: 502n, customer: u[502], serviceSnapshot: serviceSnapshot('AC Repair', SVC), service: listing(SVC, 'AC Repair') },
    // A booking from before snapshots existed: no service snapshot.
    { ...base, id: 4n, bookingCode: 'PBS-GGGG-HHHH-04', status: 'REJECTED', scheduledAt: new Date('2026-12-25T05:00:00Z'), createdAt: new Date('2026-12-13T09:00:00Z'), updatedAt: new Date('2026-12-13T09:00:00Z'), customerId: 501n, customer: u[501], serviceSnapshot: null, service: listing(SVC, 'AC Repair') },
  ];
  const events = [
    { id: 10n, bookingId: 2n, eventType: 'BOOKING_CREATED', fromStatus: null, toStatus: 'REQUESTED', actorUserId: 501n, actorRole: 'CUSTOMER', reason: null, metadata: '{"bookingCode":"PBS-CCCC-DDDD-02"}', createdAt: new Date('2026-12-15T11:00:00Z'), actorUser: u[501] },
    { id: 11n, bookingId: 2n, eventType: 'BOOKING_ACCEPTED', fromStatus: 'REQUESTED', toStatus: 'ACCEPTED', actorUserId: 601n, actorRole: 'SERVICE_PROVIDER', reason: null, metadata: null, createdAt: new Date('2026-12-15T12:00:00Z'), actorUser: u[601] },
    // Booking 3: the customer account was later deleted (soft) and an actor row was removed (SET NULL).
    { id: 20n, bookingId: 3n, eventType: 'BOOKING_CREATED', fromStatus: null, toStatus: 'REQUESTED', actorUserId: 502n, actorRole: 'CUSTOMER', reason: null, metadata: null, createdAt: new Date('2026-12-14T09:00:00Z'), actorUser: u[502] },
    { id: 21n, bookingId: 3n, eventType: 'BOOKING_CANCELLED', fromStatus: 'REQUESTED', toStatus: 'CANCELLED', actorUserId: null, actorRole: 'CUSTOMER', reason: 'Plans changed', metadata: null, createdAt: new Date('2026-12-14T10:00:00Z'), actorUser: null },
  ];

  // ---- where evaluator for the filters the service builds --------------------------
  const contains = (value, needle) => value != null && String(value).toLowerCase().includes(String(needle).toLowerCase());
  const matchPerson = (person, f) =>
    Boolean(person) && (!f.fullName || contains(person.fullName, f.fullName.contains)) && (!('deletedAt' in f) || (f.deletedAt === null ? !person.deletedAt : true));
  const match = (b, w) => {
    if (!w || Object.keys(w).length === 0) return true;
    if (w.AND) return w.AND.every((x) => match(b, x));
    if (w.OR) return w.OR.some((x) => match(b, x));
    if (w.status) return b.status === w.status;
    if (w.bookingCode) return contains(b.bookingCode, w.bookingCode.contains);
    if (w.scheduledAt) {
      const t = b.scheduledAt.getTime();
      return (!w.scheduledAt.gte || t >= w.scheduledAt.gte.getTime()) && (!w.scheduledAt.lt || t < w.scheduledAt.lt.getTime());
    }
    if (w.customer) return matchPerson(b.customer, w.customer.is);
    if (w.provider) {
      const f = w.provider.is;
      if (f.displayName) return contains(b.provider.displayName, f.displayName.contains);
      if (f.user) return matchPerson(b.provider.user, f.user.is);
    }
    if (w.service) return b.service.serviceCatalog.publicId === w.service.serviceCatalog.publicId;
    throw new Error(`unsupported where: ${JSON.stringify(w)}`);
  };
  const sorted = (rows, orderBy) =>
    [...rows].sort((a, b) => {
      for (const o of orderBy) {
        const [k, dir] = Object.entries(o)[0];
        const x = a[k] instanceof Date ? a[k].getTime() : Number(a[k]);
        const y = b[k] instanceof Date ? b[k].getTime() : Number(b[k]);
        if (x !== y) return dir === 'asc' ? x - y : y - x;
      }
      return 0;
    });

  // ---- platform_settings + a FOR UPDATE lock -------------------------------------
  const settings = { row: null, seq: 0, lock: Promise.resolve(), writes: [] };
  const calls = { findMany: [], findUnique: [], tx: 0 };
  const settingDelegate = (inTx) => ({
    findUnique: async ({ where }) => {
      assert.equal(where.settingKey, 'service_booking');
      if (!settings.row) return null;
      return { ...settings.row, updatedByAdmin: settings.row.updatedByAdminId ? { user: { fullName: 'Super Admin' } } : null };
    },
    update: async ({ where, data }) => {
      assert.ok(inTx, 'writes happen inside the transaction');
      assert.equal(where.settingKey, 'service_booking');
      settings.seq += 1;
      settings.row = { ...settings.row, ...data, updatedAt: new Date(Date.UTC(2026, 11, 16, 12, 0, settings.seq)) };
      settings.writes.push({ op: 'update', data });
    },
    create: async ({ data }) => {
      assert.ok(inTx, 'writes happen inside the transaction');
      if (settings.row) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      settings.seq += 1;
      settings.row = { id: 1n, ...data, createdAt: new Date(), updatedAt: new Date(Date.UTC(2026, 11, 16, 12, 0, settings.seq)) };
      settings.writes.push({ op: 'create', data });
    },
    upsert: async () => {
      throw new Error('upsert is not used: the save is a locked check-and-write');
    },
  });

  const prisma = {
    calls,
    settings,
    serviceBooking: {
      findMany: async (args) => {
        calls.findMany.push(args);
        const rows = sorted(bookings.filter((b) => match(b, args.where)), args.orderBy);
        return rows.slice(args.skip, args.skip + args.take);
      },
      count: async ({ where }) => bookings.filter((b) => match(b, where)).length,
      groupBy: async ({ by, where }) => {
        assert.deepEqual(by, ['status']);
        const counts = {};
        for (const b of bookings.filter((x) => match(x, where))) counts[b.status] = (counts[b.status] || 0) + 1;
        return Object.entries(counts).map(([status, n]) => ({ status, _count: { _all: n } }));
      },
      findUnique: async (args) => {
        calls.findUnique.push(args);
        const b = bookings.find((x) => x.id === args.where.id);
        if (!b) return null;
        const ev = sorted(events.filter((e) => e.bookingId === b.id), args.select.events.orderBy);
        return { ...b, events: ev };
      },
      update: async () => {
        throw new Error('booking changed outside a transaction');
      },
      updateMany: async () => {
        throw new Error('booking changed outside a transaction');
      },
    },
    serviceBookingEvent: {
      create: async () => {
        throw new Error('event written outside a transaction');
      },
    },
    platformSetting: settingDelegate(false),
    $transaction: async (fn) => {
      calls.tx += 1;
      let release;
      const held = new Promise((r) => (release = r));
      const previous = settings.lock;
      settings.lock = previous.then(() => held);
      const tx = {
        platformSetting: settingDelegate(true),
        // SELECT ... FOR UPDATE: wait for the previous holder, keep the lock until the end.
        $queryRaw: async (strings) => {
          assert.match(strings.join('?'), /FOR UPDATE/);
          await previous;
          return settings.row ? [{ id: settings.row.id }] : [];
        },
      };
      try {
        return await fn(tx);
      } finally {
        release();
      }
    },
  };
  // ---- Support actions: a transaction that may change bookings, undone on error ------
  const notifications = [];
  prisma.bookings = bookings;
  prisma.events = events;
  prisma.notifications = notifications;
  prisma.notification = { create: async ({ data }) => notifications.push(data) };
  const payments = [];
  const reviews = [];
  prisma.payments = payments;
  prisma.commissionRules = [];
  prisma.commissionRule = { findMany: async () => [...prisma.commissionRules].reverse() };
  prisma.reviews = reviews;
  prisma.payment = { findMany: async ({ where }) => payments.filter((p) => where.referenceId.in.includes(p.referenceId)) };
  prisma.review = { findUnique: async ({ where }) => reviews.find((r) => r.id === where.id) || null };
  const listBookings = prisma.serviceBooking;
  const detailFind = listBookings.findUnique;
  listBookings.findUnique = async (args) => (args.select?.events ? detailFind(args) : bookings.find((b) => b.id === args.where.id) || null);
  prisma.provider = provider;
  prisma.providerProfile = { findUnique: async ({ where }) => (where.id === provider.id ? { userId: provider.userId } : null) };
  const settingsTransaction = prisma.$transaction;
  prisma.$transaction = (fn) =>
    settingsTransaction(async (tx) => {
      const before = bookings.map((b) => ({ ...b }));
      const eventCount = events.length;
      tx.serviceBooking = {
        findUnique: async ({ where }) => {
          const b = bookings.find((x) => x.id === where.id);
          await new Promise((r) => setImmediate(r));
          return b ? { ...b } : null;
        },
        updateMany: async ({ where, data }) => {
          const b = bookings.find((x) => x.id === where.id && x.status === where.status && x.finalAmount === where.finalAmount);
          if (b) Object.assign(b, data);
          return { count: b ? 1 : 0 };
        },
      };
      const settingsLock = tx.$queryRaw;
      tx.$queryRaw = async (strings, ...values) => (strings.join('?').includes('platform_settings') ? settingsLock(strings, ...values) : []);
      tx.payment = {
        findFirst: async ({ where }) => payments.find((p) => p.referenceId === where.referenceId) || null,
        update: async ({ where, data }) => Object.assign(payments.find((p) => p.id === where.id), data),
      };
      tx.commission = { update: async ({ where, data }) => Object.assign(payments.find((p) => p.id === where.paymentId).commission, data) };
      tx.commissionRule = {
        findFirst: async () => prisma.commissionRules.findLast((r) => r.isActive) || null,
        updateMany: async ({ data }) => prisma.commissionRules.filter((r) => r.isActive).forEach((r) => Object.assign(r, data)),
        create: async ({ data }) => prisma.commissionRules.push({ id: BigInt(prisma.commissionRules.length + 1), isActive: true, effectiveUntil: null, ...data }),
      };
      tx.review = {
        ...prisma.review,
        delete: async ({ where }) => reviews.splice(reviews.findIndex((r) => r.id === where.id), 1),
        aggregate: async () => ({ _count: { _all: reviews.length }, _avg: { rating: reviews.length ? reviews[0].rating : null } }),
      };
      tx.providerProfile = { update: async ({ data }) => Object.assign(provider, data) };
      tx.serviceBookingEvent = {
        findMany: async ({ where }) => events.filter((e) => e.bookingId === where.bookingId),
        create: async ({ data }) => events.push({ id: BigInt(100 + events.length), createdAt: new Date(), actorUser: { publicId: pub(900), fullName: 'Admin One', deletedAt: null }, ...data }),
      };
      try {
        return await fn(tx);
      } catch (err) {
        before.forEach((b, i) => Object.assign(bookings[i], b));
        events.length = eventCount;
        throw err;
      }
    });
  return prisma;
};

// ---- Wire the stubs BEFORE the router / service modules are loaded ------------------------
let currentDb = makeDb();
const prismaConfig = require('../src/config/prisma');
prismaConfig.getPrisma = () => currentDb;

const audits = [];
const auditService = require('../src/services/audit.service');
auditService.tryWriteAuditLog = async (entry) => {
  audits.push(entry);
};

const ADMINS = {
  super: { adminUserId: 1, status: 'ACTIVE', roles: ['SUPER_ADMIN'], permissions: [], isSuperAdmin: true },
  services: { adminUserId: 2, status: 'ACTIVE', roles: ['SERVICE_MANAGER'], permissions: ['services.approve'], isSuperAdmin: false },
  other: { adminUserId: 3, status: 'ACTIVE', roles: ['SUPPORT'], permissions: ['users.view', 'jobs.manage'], isSuperAdmin: false },
};
const authMiddleware = require('../src/middleware/auth');
const realAuthenticateAdmin = authMiddleware.authenticateAdmin;
authMiddleware.authenticateAdmin = async (req, res, next) => {
  const who = req.get('X-Test-Admin');
  if (!who) return realAuthenticateAdmin(req, res, next); // the real check: 401 before any lookup
  req.auth = { userId: 900, userPublicId: 'admin', sessionId: 1, sessionPublicId: 's', sessionType: 'ADMIN' };
  req.admin = { ...ADMINS[who] };
  return next();
};

const config = require('../src/config/env');
const { signAccessToken } = require('../src/utils/tokens');
const validators = require('../src/validators/adminServiceBooking.validators');
const service = require('../src/services/admin/serviceBookings.service');
const store = require('../src/services/serviceBookingSettings.store');
const rules = require('../src/services/serviceBooking.rules');
const errorHandler = require('../src/middleware/errorHandler');

const rejectsWith = async (promise, statusCode, errorCode) =>
  assert.rejects(promise, (err) => {
    assert.equal(err.statusCode, statusCode, `status ${err.statusCode} (${err.errorCode}): ${err.message}`);
    if (errorCode) assert.equal(err.errorCode, errorCode);
    return true;
  });
const q = (over = {}) => validators.adminBookingListQuery.parse(over);

// =================================================================================
describe('Validators', () => {
  const issues = (r) => r.error.issues.map((i) => i.path.join('.') || i.code);

  test('list query: defaults, page size max 50, strict, enums', () => {
    assert.deepEqual(q(), { page: 1, pageSize: 20, sortBy: 'createdAt', sortOrder: 'desc' });
    assert.equal(q({ pageSize: '50' }).pageSize, 50);
    for (const bad of [{ pageSize: '51' }, { pageSize: '0' }, { page: '0' }, { status: 'PENDING' }, { sortBy: 'price' }, { sortOrder: 'up' }, { servicePublicId: 'x' }, { customerId: '1' }, { limit: '10' }]) {
      assert.equal(validators.adminBookingListQuery.safeParse(bad).success, false, JSON.stringify(bad));
    }
    assert.equal(q({ search: '   ' }).search, undefined, 'blank search is ignored');
    assert.equal(validators.adminBookingListQuery.safeParse({ search: 'x'.repeat(101) }).success, false);
  });

  test('date range: calendar days are whole India-time days; invalid and reversed ranges are rejected', () => {
    const r = q({ fromDate: '2026-12-20', toDate: '2026-12-20' });
    assert.equal(r.fromDate.toISOString(), '2026-12-19T18:30:00.000Z');
    assert.equal(r.toDate.toISOString(), '2026-12-20T18:30:00.000Z', 'exclusive end = next day 00:00 IST');
    assert.equal(q({ fromDate: '2026-12-20T10:00:00+05:30' }).fromDate.toISOString(), '2026-12-20T04:30:00.000Z');
    for (const bad of [{ fromDate: '2026-02-30' }, { fromDate: '20-12-2026' }, { toDate: '2026-12-20T10:00:00' }, { fromDate: '2026-12-21', toDate: '2026-12-20' }]) {
      assert.equal(validators.adminBookingListQuery.safeParse(bad).success, false, JSON.stringify(bad));
    }
    assert.deepEqual(issues(validators.adminBookingListQuery.safeParse({ fromDate: '2026-12-21', toDate: '2026-12-20' })), ['toDate']);
  });

  test('settings body: only cancelCutoffMinutes (0-10080 whole minutes) and expectedVersion', () => {
    const ok = (b) => validators.bookingSettingsBody.safeParse(b).success;
    assert.equal(ok({ cancelCutoffMinutes: 90, expectedVersion: 'default' }), true);
    assert.equal(ok({ cancelCutoffMinutes: 0, expectedVersion: '0123456789abcdef' }), true);
    assert.equal(ok({ cancelCutoffMinutes: 10080, expectedVersion: 'default' }), true);
    for (const bad of [
      { cancelCutoffMinutes: -1, expectedVersion: 'default' },
      { cancelCutoffMinutes: 10081, expectedVersion: 'default' },
      { cancelCutoffMinutes: 1.5, expectedVersion: 'default' },
      { cancelCutoffMinutes: '60', expectedVersion: 'default' },
      { cancelCutoffMinutes: 60 }, // no version: a blind overwrite is not allowed
      { cancelCutoffMinutes: 60, expectedVersion: 'nope' },
      { cancelCutoffMinutes: 60, expectedVersion: 'default', minLeadMinutes: 0 }, // other settings are not editable here
      { cancelCutoffMinutes: 60, expectedVersion: 'default', settingKey: 'discovery' },
    ]) {
      assert.equal(ok(bad), false, JSON.stringify(bad));
    }
  });
});

// =================================================================================
describe('Admin booking list (in-memory Prisma)', () => {
  const deps = () => ({ prisma: currentDb });

  test('lists newest first with service from the snapshot, real status counts and pagination', async () => {
    currentDb = makeDb();
    const out = await service.list(q(), deps());
    assert.deepEqual(out.items.map((i) => i.bookingCode), ['PBS-CCCC-DDDD-02', 'PBS-AAAA-BBBB-01', 'PBS-EEEE-FFFF-03', 'PBS-GGGG-HHHH-04']);
    assert.deepEqual(out.pagination, { page: 1, pageSize: 20, total: 4 });
    assert.deepEqual(out.statusCounts, { REQUESTED: 1, ACCEPTED: 1, REJECTED: 1, IN_PROGRESS: 0, COMPLETED: 0, CANCELLED: 1, DISPUTED: 0 });
    const first = out.items[0];
    assert.deepEqual(first.service, { publicId: SVC2, name: 'Plumbing', categoryName: 'Home Appliances', listingTitle: 'Plumbing by Mohan', source: 'snapshot' });
    assert.deepEqual(first.pricing, { pricingModel: 'FIXED', listedPrice: '499.00', currency: 'INR', quotedAmount: null, finalAmount: null });
    assert.deepEqual(first.customer, { publicId: pub(501), fullName: 'Ritika Sen', deleted: false });
    assert.deepEqual(first.provider, { publicId: pub(601), fullName: 'Mohan Kumar', deleted: false, displayName: 'Mohan AC Works', verificationStatus: 'APPROVED' });
    assert.equal(first.scheduledAt, '2026-12-21T05:00:00.000Z');
    // A booking without a snapshot shows the live catalog name, marked as such.
    assert.equal(out.items[3].service.source, 'catalog');
  });

  test('pagination: page size is applied and capped by the validator', async () => {
    currentDb = makeDb();
    const p2 = await service.list(q({ page: '2', pageSize: '3' }), deps());
    assert.equal(p2.items.length, 1);
    assert.deepEqual(p2.pagination, { page: 2, pageSize: 3, total: 4 });
    assert.equal(currentDb.calls.findMany.at(-1).take, 3);
    assert.equal(currentDb.calls.findMany.at(-1).skip, 3);
  });

  test('search: booking code, customer name, provider name or display name (case-insensitive)', async () => {
    currentDb = makeDb();
    const codes = async (search) => (await service.list(q({ search }), deps())).items.map((i) => i.bookingCode).sort();
    assert.deepEqual(await codes('pbs-cccc'), ['PBS-CCCC-DDDD-02']);
    assert.deepEqual(await codes('ritika'), ['PBS-AAAA-BBBB-01', 'PBS-CCCC-DDDD-02', 'PBS-GGGG-HHHH-04']);
    assert.deepEqual(await codes('mohan'), ['PBS-AAAA-BBBB-01', 'PBS-CCCC-DDDD-02', 'PBS-EEEE-FFFF-03', 'PBS-GGGG-HHHH-04']);
    assert.deepEqual(await codes('AC Works'), ['PBS-AAAA-BBBB-01', 'PBS-CCCC-DDDD-02', 'PBS-EEEE-FFFF-03', 'PBS-GGGG-HHHH-04']);
    assert.deepEqual(await codes('Arjun'), [], 'a deleted account cannot be found by its name');
    assert.deepEqual(await codes('nothing-like-this'), []);
  });

  test('filters: status, service, scheduled date range; counts ignore only the status filter', async () => {
    currentDb = makeDb();
    const accepted = await service.list(q({ status: 'ACCEPTED' }), deps());
    assert.deepEqual(accepted.items.map((i) => i.id), [2]);
    assert.equal(accepted.pagination.total, 1);
    assert.equal(accepted.statusCounts.REQUESTED, 1, 'status counts cover every status');

    const ac = await service.list(q({ servicePublicId: SVC }), deps());
    assert.deepEqual(ac.items.map((i) => i.id).sort(), [1, 3, 4]);
    assert.equal(ac.statusCounts.ACCEPTED, 0);

    // 2026-12-20 (IST) = 2026-12-19T18:30Z .. 2026-12-20T18:30Z: bookings 1 (05:00Z on the 20th) and 3 (20:00Z on the 19th).
    const day = await service.list(q({ fromDate: '2026-12-20', toDate: '2026-12-20' }), deps());
    assert.deepEqual(day.items.map((i) => i.id).sort(), [1, 3]);
    const from = await service.list(q({ fromDate: '2026-12-21' }), deps());
    assert.deepEqual(from.items.map((i) => i.id).sort(), [2, 4]);
  });

  test('sort: scheduled date ascending / descending, created date ascending', async () => {
    currentDb = makeDb();
    const ids = async (over) => (await service.list(q(over), deps())).items.map((i) => i.id);
    assert.deepEqual(await ids({ sortBy: 'scheduledAt', sortOrder: 'asc' }), [3, 1, 2, 4]);
    assert.deepEqual(await ids({ sortBy: 'scheduledAt', sortOrder: 'desc' }), [4, 2, 1, 3]);
    assert.deepEqual(await ids({ sortBy: 'createdAt', sortOrder: 'asc' }), [4, 3, 1, 2]);
    assert.deepEqual(currentDb.calls.findMany.at(-1).orderBy, [{ createdAt: 'asc' }, { id: 'asc' }], 'id breaks ties');
  });

  test('personal information: no account phone, email, password or idempotency key; deleted accounts without name', async () => {
    currentDb = makeDb();
    const out = await service.list(q(), deps());
    const text = JSON.stringify(out);
    for (const secret of ['ritika@example.test', '+919800000501', '+919800000777', 'HASH', 'secret-idem-key-1', 'passwordHash', '"email"']) {
      assert.equal(text.includes(secret), false, secret);
    }
    const select = currentDb.calls.findMany.at(-1).select;
    assert.deepEqual(Object.keys(select.customer.select).sort(), ['deletedAt', 'fullName', 'publicId']);
    assert.deepEqual(Object.keys(select.provider.select.user.select).sort(), ['deletedAt', 'fullName', 'publicId']);
    const deleted = out.items.find((i) => i.id === 3);
    assert.deepEqual(deleted.customer, { publicId: pub(502), fullName: null, deleted: true });
  });
});

// =================================================================================
describe('Admin booking detail (in-memory Prisma)', () => {
  const deps = () => ({ prisma: currentDb });

  test('booking, service snapshot, address snapshot, customer, provider and the event timeline', async () => {
    currentDb = makeDb();
    const d = await service.get({ bookingId: 2 }, deps());
    assert.equal(d.booking.bookingCode, 'PBS-CCCC-DDDD-02');
    assert.equal(d.booking.status, 'ACCEPTED');
    assert.equal(d.booking.respondedAt, '2026-12-15T12:00:00.000Z');
    assert.equal(d.booking.customerNote, 'AC not cooling');
    assert.deepEqual(d.booking.customer, { publicId: pub(501), fullName: 'Ritika Sen', deleted: false, accountStatus: 'ACTIVE' });
    assert.equal(d.booking.provider.verificationStatus, 'APPROVED');

    // Snapshot values, not the live catalog.
    assert.deepEqual(d.serviceSnapshot.catalog, { publicId: SVC2, name: 'Plumbing', slug: 'plumbing' });
    assert.deepEqual(d.serviceSnapshot.pricing, { pricingModel: 'FIXED', basePrice: '499.00', currency: 'INR' });
    assert.equal(d.serviceSnapshot.capturedAt, '2026-12-15T10:00:00.000Z');

    assert.deepEqual(d.addressSnapshot, {
      label: 'HOME',
      contactName: 'Ritika Sen',
      contactPhone: '+919800000501',
      addressLine1: '12 Lake Road',
      addressLine2: 'Salt Lake',
      landmark: 'Near park',
      city: 'Kolkata',
      district: 'North 24 Parganas',
      state: 'West Bengal',
      postalCode: '700091',
      countryCode: 'IN',
      latitude: 22.58,
      longitude: 88.41,
      formattedAddress: '12 Lake Road, Salt Lake, Kolkata, West Bengal 700091',
      capturedAt: '2026-12-15T10:00:00.000Z',
    });

    assert.deepEqual(
      d.events.map((e) => [e.eventType, e.fromStatus, e.toStatus, e.actorRole, e.actor && e.actor.fullName]),
      [
        ['BOOKING_CREATED', null, 'REQUESTED', 'CUSTOMER', 'Ritika Sen'],
        ['BOOKING_ACCEPTED', 'REQUESTED', 'ACCEPTED', 'SERVICE_PROVIDER', 'Mohan Kumar'],
      ]
    );
    assert.equal(d.events[0].createdAt, '2026-12-15T11:00:00.000Z');
    assert.equal('metadata' in d.events[0], false, 'raw event metadata is not exposed');
  });

  test('deleted actors are shown as deleted (soft-deleted account and removed account)', async () => {
    currentDb = makeDb();
    const d = await service.get({ bookingId: 3 }, deps());
    assert.deepEqual(d.events[0].actor, { publicId: pub(502), fullName: null, deleted: true });
    assert.deepEqual(d.events[1].actor, { publicId: null, fullName: null, deleted: true });
    assert.equal(d.events[1].reason, 'Plans changed');
    assert.deepEqual(d.booking.customer, { publicId: pub(502), fullName: null, deleted: true, accountStatus: null });
    assert.equal(d.booking.cancelledBy, 'CUSTOMER');
  });

  test('no service snapshot (older booking): null snapshot, no error', async () => {
    currentDb = makeDb();
    const d = await service.get({ bookingId: 4 }, deps());
    assert.equal(d.serviceSnapshot, null);
    assert.equal(d.booking.service.source, 'catalog');
    assert.deepEqual(d.events, []);
  });

  test('unknown id: 404 BOOKING_NOT_FOUND', async () => {
    currentDb = makeDb();
    await rejectsWith(service.get({ bookingId: 999 }, deps()), 404, 'BOOKING_NOT_FOUND');
  });

  test('detail contains no account phone / email / password / idempotency key', async () => {
    currentDb = makeDb();
    const text = JSON.stringify(await service.get({ bookingId: 2 }, deps()));
    for (const secret of ['ritika@example.test', '+919800000777', 'HASH', 'secret-idem-key-1', 'mohan@example.test', '+919800000601']) {
      assert.equal(text.includes(secret), false, secret);
    }
  });
});

// =================================================================================
describe('Booking settings store (in-memory Prisma)', () => {
  const SUPER = { adminUserId: 1, isSuperAdmin: true };
  const deps = (over = {}) => ({ prisma: currentDb, audit: async (e) => audits.push(e), ...over });
  const save = (cancelCutoffMinutes, expectedVersion, over) => store.updateBookingSettings({ admin: SUPER, data: { cancelCutoffMinutes, expectedVersion } }, deps(over));

  test('no row: the defaults (cutoff 60) are shown, version "default", nothing is written', async () => {
    currentDb = makeDb();
    const view = await store.getAdminView({ admin: { isSuperAdmin: false } }, deps());
    assert.deepEqual(view.settings, { ...rules.DEFAULT_BOOKING_SETTINGS });
    assert.equal(view.settings.cancelCutoffMinutes, 60);
    assert.equal(view.source, 'default');
    assert.equal(view.version, 'default');
    assert.equal(view.updatedAt, null);
    assert.equal(view.updatedBy, null);
    assert.equal(view.canEdit, false);
    assert.equal(view.pendingCancellationAllowed, true);
    assert.deepEqual(view.limits, { cancelCutoffMinutes: { min: 0, max: 10080 } });
    assert.deepEqual(view.editableKeys, ['cancelCutoffMinutes']);
    assert.equal(currentDb.settings.writes.length, 0);
    assert.equal((await store.getAdminView({ admin: SUPER }, deps())).canEdit, true);
  });

  test('first save creates ONE row with only the cutoff, audits before/after, clears the runtime cache', async () => {
    currentDb = makeDb();
    audits.length = 0;
    rules.clearBookingSettingsCache();
    assert.equal((await rules.loadBookingSettings({ prisma: currentDb })).cancelCutoffMinutes, 60); // warm the cache

    const out = await save(120, 'default');
    assert.deepEqual(out.changed, ['cancelCutoffMinutes']);
    assert.equal(out.settings.cancelCutoffMinutes, 120);
    assert.equal(out.source, 'stored');
    assert.notEqual(out.version, 'default');
    assert.deepEqual(out.updatedBy, { fullName: 'Super Admin' });
    assert.deepEqual(currentDb.settings.writes.map((w) => w.op), ['create']);
    assert.deepEqual(JSON.parse(currentDb.settings.row.settingValue), { cancelCutoffMinutes: 120 });
    assert.equal(currentDb.settings.row.updatedByAdminId, 1n);

    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, 'SERVICE_BOOKING_SETTINGS_UPDATED');
    assert.equal(audits[0].targetType, 'platform_settings');
    assert.deepEqual(audits[0].metadata, { settingKey: 'service_booking', changed: ['cancelCutoffMinutes'], before: { cancelCutoffMinutes: 60 }, after: { cancelCutoffMinutes: 120 } });

    assert.equal((await rules.loadBookingSettings({ prisma: currentDb })).cancelCutoffMinutes, 120, 'runtime cache was cleared');
    rules.clearBookingSettingsCache();
  });

  test('a later save updates the same row and keeps every other stored key', async () => {
    currentDb = makeDb();
    currentDb.settings.row = {
      id: 1n,
      settingKey: 'service_booking',
      settingValue: JSON.stringify({ minLeadMinutes: 45, maxOpenRequests: 5, cancelCutoffMinutes: 60, note: 'kept' }),
      updatedByAdminId: 1n,
      updatedAt: new Date('2026-12-16T10:00:00Z'),
    };
    const view = await store.getAdminView({ admin: SUPER }, deps());
    assert.equal(view.settings.minLeadMinutes, 45);
    const out = await save(30, view.version);
    assert.deepEqual(currentDb.settings.writes.map((w) => w.op), ['update']);
    assert.deepEqual(JSON.parse(currentDb.settings.row.settingValue), { minLeadMinutes: 45, maxOpenRequests: 5, cancelCutoffMinutes: 30, note: 'kept' });
    assert.equal(out.settings.minLeadMinutes, 45);
    assert.equal(out.settings.maxOpenRequests, 5);
  });

  test('saving the same value changes nothing and writes no audit entry', async () => {
    currentDb = makeDb();
    audits.length = 0;
    const out = await save(60, 'default');
    assert.deepEqual(out.changed, []);
    assert.equal(currentDb.settings.writes.length, 0);
    assert.equal(audits.length, 0);
  });

  test('stale version: 409 SETTINGS_CHANGED, the newer value is kept', async () => {
    currentDb = makeDb();
    audits.length = 0;
    const first = await save(90, 'default');
    await rejectsWith(save(30, 'default'), 409, 'SETTINGS_CHANGED');
    await rejectsWith(save(30, '0123456789abcdef'), 409, 'SETTINGS_CHANGED');
    assert.deepEqual(JSON.parse(currentDb.settings.row.settingValue), { cancelCutoffMinutes: 90 });
    const second = await save(30, first.version);
    assert.equal(second.settings.cancelCutoffMinutes, 30);
    assert.equal(audits.length, 2);
  });

  test('two saves at the same time from the same view: one wins, the other gets 409 (no silent overwrite)', async () => {
    currentDb = makeDb();
    audits.length = 0;
    const results = await Promise.allSettled([save(90, 'default'), save(120, 'default')]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    const lost = results.find((r) => r.status === 'rejected').reason;
    assert.equal(lost.statusCode, 409);
    assert.equal(lost.errorCode, 'SETTINGS_CHANGED');
    const won = results.find((r) => r.status === 'fulfilled').value;
    assert.equal(JSON.parse(currentDb.settings.row.settingValue).cancelCutoffMinutes, won.settings.cancelCutoffMinutes);
    assert.equal(currentDb.settings.writes.length, 1);
    assert.equal(audits.length, 1);

    // Same with an existing row.
    const v = won.version;
    const again = await Promise.allSettled([save(10, v), save(20, v), save(30, v)]);
    assert.equal(again.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(currentDb.settings.writes.length, 2);
  });

  test('a duplicate first insert (unique setting_key) is reported as 409, not 500', async () => {
    currentDb = makeDb();
    const conflict = Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    const failing = { ...currentDb, $transaction: async () => Promise.reject(conflict) };
    await rejectsWith(save(90, 'default', { prisma: failing }), 409, 'SETTINGS_CHANGED');
    const deadlock = Object.assign(new Error('Write conflict'), { code: 'P2034' });
    await rejectsWith(save(90, 'default', { prisma: { ...currentDb, $transaction: async () => Promise.reject(deadlock) } }), 409, 'SETTINGS_CHANGED');
  });

  test('an invalid stored value is reported, not used, and replaced by a save', async () => {
    currentDb = makeDb();
    audits.length = 0;
    currentDb.settings.row = { id: 1n, settingKey: 'service_booking', settingValue: JSON.stringify({ cancelCutoffMinutes: -5, minLeadMinutes: 45 }), updatedByAdminId: null, updatedAt: new Date('2026-12-16T10:00:00Z') };
    const view = await store.getAdminView({ admin: SUPER }, deps());
    assert.equal(view.invalidStoredValue, true);
    assert.equal(view.source, 'default');
    assert.deepEqual(view.settings, { ...rules.DEFAULT_BOOKING_SETTINGS });
    await save(60, view.version);
    assert.deepEqual(JSON.parse(currentDb.settings.row.settingValue), { cancelCutoffMinutes: 60 });
    assert.equal(audits[0].metadata.replacedInvalidStoredValue, true);
    assert.equal((await store.getAdminView({ admin: SUPER }, deps())).invalidStoredValue, false);
  });

  test('version changes with value, editor and time', () => {
    const row = { settingValue: '{"cancelCutoffMinutes":60}', updatedAt: new Date('2026-12-16T10:00:00Z'), updatedByAdminId: 1n };
    const v = store.versionOf(row);
    assert.match(v, /^[a-f0-9]{16}$/);
    assert.equal(store.versionOf({ ...row }), v);
    assert.notEqual(store.versionOf({ ...row, settingValue: '{"cancelCutoffMinutes":61}' }), v);
    assert.notEqual(store.versionOf({ ...row, updatedByAdminId: 2n }), v);
    assert.notEqual(store.versionOf({ ...row, updatedAt: new Date('2026-12-16T10:00:01Z') }), v);
    assert.equal(store.versionOf(null), 'default');
  });
});

// =================================================================================
describe('HTTP routes (stubbed admin login, in-memory Prisma)', () => {
  const withServer = async (fn) => {
    const app = express();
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
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null; // e.g. Express's default HTML 404 for a route that does not exist
          }
          resolve({ status: res.statusCode, json });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  const as = (who) => ({ headers: { 'X-Test-Admin': who } });
  const ROUTES = [
    ['GET', '/api/admin/service-bookings'],
    ['GET', '/api/admin/service-bookings/1'],
    ['GET', '/api/admin/settings/service-booking'],
    ['POST', '/api/admin/service-bookings/2/cancel', { reason: 'Provider is ill' }],
    ['POST', '/api/admin/service-bookings/2/complete', { finalAmount: 500, reason: 'Work was done' }],
    ['PATCH', '/api/admin/service-bookings/2/final-amount', { finalAmount: 500, reason: 'Typing mistake' }],
    ['POST', '/api/admin/service-bookings/2/resolve-dispute', { reason: 'Both agreed' }],
    ['DELETE', '/api/admin/service-bookings/2/review', { reason: 'Abusive words' }],
    ['PUT', '/api/admin/settings/service-booking', { cancelCutoffMinutes: 90, expectedVersion: 'default' }],
  ];

  test('401 without a token, with an app (non-admin) token and with a forged token', async () => {
    const appToken = signAccessToken({ userPublicId: 'u-1', sessionPublicId: 's-1', audience: config.auth.appAudience || 'pbs-app' });
    await withServer(async (server) => {
      for (const [method, path, b] of ROUTES) {
        for (const headers of [{}, { authorization: `Bearer ${appToken}` }, { authorization: 'Bearer not-a-jwt' }]) {
          const res = await call(server, method, path, { body: b, headers });
          assert.equal(res.status, 401, `${method} ${path}`);
          assert.equal(res.json.success, false);
        }
      }
    });
  });

  test('403 for an admin without services.approve; settings save is Super Admin only', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      for (const [method, path, b] of ROUTES.slice(0, 8)) {
        const res = await call(server, method, path, { body: b, ...as('other') });
        assert.equal(res.status, 403, `${method} ${path}`);
        assert.equal(res.json.code, 'PERMISSION_DENIED');
      }
      for (const who of ['other', 'services']) {
        const res = await call(server, 'PUT', '/api/admin/settings/service-booking', { body: { cancelCutoffMinutes: 90, expectedVersion: 'default' }, ...as(who) });
        assert.equal(res.status, 403, who);
        assert.equal(res.json.code, 'SUPER_ADMIN_REQUIRED');
      }
      assert.equal(currentDb.settings.writes.length, 0);
    });
  });

  test('services.approve admin: list, detail and settings', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      const list = await call(server, 'GET', '/api/admin/service-bookings?status=ACCEPTED&pageSize=10', as('services'));
      assert.equal(list.status, 200);
      assert.equal(list.json.success, true);
      assert.deepEqual(list.json.data.items.map((i) => i.bookingCode), ['PBS-CCCC-DDDD-02']);
      assert.deepEqual(list.json.data.pagination, { page: 1, pageSize: 10, total: 1 });

      const detail = await call(server, 'GET', '/api/admin/service-bookings/2', as('services'));
      assert.equal(detail.status, 200);
      assert.equal(detail.json.data.events.length, 2);

      const settings = await call(server, 'GET', '/api/admin/settings/service-booking', as('services'));
      assert.equal(settings.status, 200);
      assert.equal(settings.json.data.settings.cancelCutoffMinutes, 60);
      assert.equal(settings.json.data.canEdit, false);
    });
  });

  test('validation: 400 for bad ids, bad queries and unknown fields; 404 for an unknown booking', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      for (const path of [
        '/api/admin/service-bookings?pageSize=51',
        '/api/admin/service-bookings?status=PENDING',
        '/api/admin/service-bookings?sortBy=price',
        '/api/admin/service-bookings?fromDate=yesterday',
        '/api/admin/service-bookings?customerId=1',
        '/api/admin/service-bookings/abc',
        '/api/admin/service-bookings/0',
        '/api/admin/service-bookings/1?x=1',
        '/api/admin/settings/service-booking?x=1',
      ]) {
        const res = await call(server, 'GET', path, as('super'));
        assert.equal(res.status, 400, path);
        assert.equal(res.json.code, 'VALIDATION_ERROR');
      }
      const missing = await call(server, 'GET', '/api/admin/service-bookings/999', as('super'));
      assert.equal(missing.status, 404);
      assert.equal(missing.json.code, 'BOOKING_NOT_FOUND');
      for (const b of [{ cancelCutoffMinutes: 10081, expectedVersion: 'default' }, { cancelCutoffMinutes: 60 }, { cancelCutoffMinutes: 60, expectedVersion: 'default', maxOpenRequests: 1 }]) {
        const res = await call(server, 'PUT', '/api/admin/settings/service-booking', { body: b, ...as('super') });
        assert.equal(res.status, 400, JSON.stringify(b));
      }
      assert.equal(currentDb.settings.writes.length, 0);
    });
  });

  test('Super Admin save round trip: 200, then 409 for a stale version; audit written', async () => {
    currentDb = makeDb();
    audits.length = 0;
    rules.clearBookingSettingsCache();
    await withServer(async (server) => {
      const before = await call(server, 'GET', '/api/admin/settings/service-booking', as('super'));
      assert.equal(before.json.data.canEdit, true);
      const saved = await call(server, 'PUT', '/api/admin/settings/service-booking', { body: { cancelCutoffMinutes: 90, expectedVersion: before.json.data.version }, ...as('super') });
      assert.equal(saved.status, 200);
      assert.equal(saved.json.message, 'Service booking settings saved');
      assert.equal(saved.json.data.settings.cancelCutoffMinutes, 90);
      const stale = await call(server, 'PUT', '/api/admin/settings/service-booking', { body: { cancelCutoffMinutes: 30, expectedVersion: before.json.data.version }, ...as('super') });
      assert.equal(stale.status, 409);
      assert.equal(stale.json.code, 'SETTINGS_CHANGED');
    });
    assert.equal(audits.length, 1);
    assert.equal(audits[0].adminUserId, 1);
    assert.ok(audits[0].req, 'the request is passed for IP / user agent');
    rules.clearBookingSettingsCache();
  });

  test('service providers: permission and query checks', async () => {
    await withServer(async (server) => {
      const get = (query, who) => call(server, 'GET', `/api/admin/service-providers${query}`, who ? as(who) : undefined);
      assert.equal((await get('')).status, 401);
      const denied = await get('', 'services');
      assert.deepEqual([denied.status, denied.json.code], [403, 'PERMISSION_DENIED']);
      for (const bad of ['?status=OPEN', '?sort=name', '?pageSize=51', '?phone=1']) assert.equal((await get(bad, 'super')).status, 400, bad);
    });
  });

  test('service providers: filters are bound, never written into the SQL', async () => {
    const calls = [];
    const queryText = async (sql, params) => {
      calls.push({ sql, params });
      return sql.includes('GROUP BY p.verification_status') ? [{ status: 'APPROVED', n: 3 }, { status: 'PENDING', n: 2 }] : [];
    };
    const { list } = require('../src/services/admin/serviceProviders.service');
    const out = await list({ q: "50%' OR 1=1", status: 'APPROVED', sort: 'rating', page: 2, pageSize: 10 }, { queryText });
    assert.deepEqual(out.pagination, { page: 2, pageSize: 10, total: 3 });
    assert.deepEqual(out.statusCounts, { PENDING: 2, APPROVED: 3, REJECTED: 0, SUSPENDED: 0 });
    assert.equal(calls[0].sql.includes('1=1'), false);
    assert.deepEqual(calls[0].params, ["%50\\%' OR 1=1%", "%50\\%' OR 1=1%", 'APPROVED', 10, 10]);
  });

  test('commission: needs commissions.manage; set, changed, history kept, stale save refused, audited', async () => {
    currentDb = makeDb();
    audits.length = 0;
    const url = '/api/admin/settings/commission';
    await withServer(async (server) => {
      const put = (commissionPercent, expectedVersion, who = 'super', extra = {}) =>
        call(server, 'PUT', url, { body: { commissionPercent, expectedVersion, ...extra }, ...as(who) });
      assert.equal((await call(server, 'GET', url)).status, 401);
      assert.equal((await call(server, 'GET', url, as('services'))).status, 403);
      assert.equal((await put(10, 'none', 'services')).status, 403);
      for (const bad of [-1, 50.01, 10.123, '10', null]) assert.equal((await put(bad, 'none')).status, 400, String(bad));
      assert.equal((await put(10, 'none', 'super', { fixedFee: 5 })).status, 400);

      const first = await call(server, 'GET', url, as('super'));
      assert.deepEqual([first.status, first.json.data.commissionPercent, first.json.data.version], [200, null, 'none']);
      const saved = await put(10, 'none');
      assert.deepEqual([saved.status, saved.json.data.commissionPercent, saved.json.data.version, saved.json.data.changed], [200, '10.00', '1', true]);
      const stale = await put(20, 'none');
      assert.deepEqual([stale.status, stale.json.code], [409, 'SETTINGS_CHANGED']);
      assert.equal((await put(10, '1')).json.data.changed, false);
      const next = await put(12.5, '1');
      assert.deepEqual(next.json.data.history.map((h) => [h.commissionPercent, h.isActive, Boolean(h.effectiveUntil)]), [['12.50', true, false], ['10.00', false, true]]);
    });
    assert.deepEqual(audits.map((a) => [a.action, a.metadata.before, a.metadata.after]), [['COMMISSION_UPDATED', null, '10.00'], ['COMMISSION_UPDATED', '10.00', '12.50']]);
  });

  test('support actions: complete, correct the amount, cancel; event, audit and both sides notified', async () => {
    currentDb = makeDb();
    audits.length = 0;
    await withServer(async (server) => {
      const url = (id, action) => `/api/admin/service-bookings/${id}/${action}`;
      const done = await call(server, 'POST', url(2, 'complete'), { body: { finalAmount: 650, reason: 'Provider had no internet' }, ...as('services') });
      assert.equal(done.status, 200, JSON.stringify(done.json));
      assert.deepEqual([done.json.data.booking.status, done.json.data.booking.pricing.finalAmount], ['COMPLETED', '650.00']);
      const ev = done.json.data.events.at(-1);
      assert.deepEqual([ev.eventType, ev.fromStatus, ev.toStatus, ev.actorRole, ev.reason], ['BOOKING_COMPLETED', 'ACCEPTED', 'COMPLETED', 'ADMIN', 'Provider had no internet']);

      const fixed = await call(server, 'PATCH', url(2, 'final-amount'), { body: { finalAmount: '560.00', reason: 'Typed 650 by mistake' }, ...as('services') });
      assert.equal(fixed.status, 200);
      assert.deepEqual([fixed.json.data.booking.status, fixed.json.data.booking.pricing.finalAmount], ['COMPLETED', '560.00']);
      assert.equal(JSON.parse(currentDb.events.at(-1).metadata).finalAmountBefore, '650.00');

      const cancelled = await call(server, 'POST', url(1, 'cancel'), { body: { reason: 'Duplicate request' }, ...as('services') });
      assert.deepEqual([cancelled.json.data.booking.status, cancelled.json.data.booking.cancelledBy, cancelled.json.data.booking.statusReason], ['CANCELLED', 'ADMIN', 'Duplicate request']);
    });
    assert.deepEqual(audits.map((a) => [a.adminUserId, a.action, a.targetId]), [
      [2, 'SERVICE_BOOKING_COMPLETED', 2],
      [2, 'SERVICE_BOOKING_AMOUNT_CORRECTED', 2],
      [2, 'SERVICE_BOOKING_CANCELLED', 1],
    ]);
    assert.deepEqual(currentDb.notifications.map((n) => [n.userId, n.notificationType]), [
      [501n, 'BOOKING_COMPLETED_BY_ADMIN'],
      [601n, 'BOOKING_COMPLETED_BY_ADMIN'],
      [501n, 'BOOKING_AMOUNT_CORRECTED'],
      [601n, 'BOOKING_AMOUNT_CORRECTED'],
      [501n, 'BOOKING_CANCELLED_BY_ADMIN'],
      [601n, 'BOOKING_CANCELLED_BY_ADMIN'],
    ]);
    assert.match(currentDb.notifications[2].body, /now INR 560\.00\. Reason: Typed 650 by mistake/);
  });

  test('support actions: wrong status 409, bad input 400, unknown 404; nothing is changed', async () => {
    currentDb = makeDb();
    audits.length = 0;
    const snapshot = () => JSON.stringify(currentDb.bookings.map((b) => [b.status, b.statusReason, String(b.finalAmount)]));
    const before = snapshot();
    const reason = 'Good reason';
    await withServer(async (server) => {
      for (const [method, path, b, status, code] of [
        ['POST', '3/cancel', { reason }, 409, 'INVALID_BOOKING_TRANSITION'],
        ['POST', '1/complete', { finalAmount: 5, reason }, 409, 'INVALID_BOOKING_TRANSITION'],
        ['PATCH', '2/final-amount', { finalAmount: 5, reason }, 409, 'INVALID_BOOKING_TRANSITION'],
        ['POST', '2/complete', { reason }, 400, 'INVALID_FINAL_AMOUNT'],
        ['POST', '2/complete', { finalAmount: -5, reason }, 400, 'VALIDATION_ERROR'],
        ['POST', '2/cancel', {}, 400, 'VALIDATION_ERROR'],
        ['POST', '2/cancel', { reason: 'no' }, 400, 'VALIDATION_ERROR'],
        ['POST', '2/cancel', { reason, status: 'COMPLETED' }, 400, 'VALIDATION_ERROR'],
        ['POST', '999/cancel', { reason }, 404, 'BOOKING_NOT_FOUND'],
      ]) {
        const res = await call(server, method, `/api/admin/service-bookings/${path}`, { body: b, ...as('super') });
        assert.deepEqual([res.status, res.json.code], [status, code], `${method} ${path}`);
      }
    });
    assert.equal(snapshot(), before);
    assert.deepEqual([audits.length, currentDb.notifications.length, currentDb.events.length], [0, 0, 4]);
  });

  test('complaint settled, cash record follows a corrected amount, review removed', async () => {
    currentDb = makeDb();
    audits.length = 0;
    const b = currentDb.bookings.find((x) => x.id === 2n);
    Object.assign(b, { status: 'DISPUTED', finalAmount: dec('650.00'), statusReason: 'Still leaking' });
    currentDb.payments.push({
      id: 9n,
      referenceId: 2n,
      amount: dec('650.00'),
      paidAt: new Date('2026-12-21T09:00:00Z'),
      commission: { commissionPercentSnapshot: dec('10.00'), commissionAmount: dec('65.00'), netAmount: dec('585.00') },
    });
    currentDb.reviews.push({ id: 7n, rating: 1, comment: 'rude words', targetUserId: 601n, createdAt: new Date('2026-12-21T10:00:00Z') });
    currentDb.events.push({ id: 50n, bookingId: 2n, eventType: 'BOOKING_REVIEWED', fromStatus: 'COMPLETED', toStatus: 'COMPLETED', actorUserId: 501n, actorRole: 'CUSTOMER', reason: null, metadata: '{"reviewId":7}', createdAt: new Date('2026-12-21T10:00:00Z'), actorUser: null });
    await withServer(async (server) => {
      const url = (action) => `/api/admin/service-bookings/2/${action}`;
      const detail = (await call(server, 'GET', '/api/admin/service-bookings/2', as('services'))).json.data;
      assert.deepEqual([detail.booking.payment.status, detail.booking.review.comment], ['PAID', 'rude words']);
      assert.equal(JSON.stringify(detail.events).includes('reviewId'), false);

      const settled = await call(server, 'POST', url('resolve-dispute'), { body: { finalAmount: 0, reason: 'Provider gave the money back' }, ...as('services') });
      assert.equal(settled.status, 200, JSON.stringify(settled.json));
      assert.deepEqual([settled.json.data.booking.status, settled.json.data.booking.pricing.finalAmount, settled.json.data.booking.payment.amount], ['COMPLETED', '0.00', '650.00']);
      assert.equal((await call(server, 'POST', url('resolve-dispute'), { body: { reason: 'Second time' }, ...as('services') })).status, 409);

      const corrected = await call(server, 'PATCH', url('final-amount'), { body: { finalAmount: 300, reason: 'Agreed on 300' }, ...as('services') });
      assert.equal(corrected.json.data.booking.payment.amount, '300.00');
      assert.deepEqual(corrected.json.data.booking.commission, { percent: '10.00', amount: '30.00', netAmount: '270.00' });

      const removed = await call(server, 'DELETE', url('review'), { body: { reason: 'Abusive language' }, ...as('services') });
      assert.equal(removed.status, 200, JSON.stringify(removed.json));
      assert.equal(removed.json.data.booking.review, null);
      assert.deepEqual([currentDb.provider.averageRating, currentDb.provider.ratingCount], ['0.00', 0]);
      const again = await call(server, 'DELETE', url('review'), { body: { reason: 'Abusive language' }, ...as('services') });
      assert.deepEqual([again.status, again.json.code], [404, 'REVIEW_NOT_FOUND']);
    });
    assert.deepEqual(audits.map((a) => a.action), ['SERVICE_BOOKING_DISPUTE_RESOLVED', 'SERVICE_BOOKING_AMOUNT_CORRECTED', 'SERVICE_BOOKING_REVIEW_REMOVED']);
  });

  test('no admin route accepts, edits or deletes a booking', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      for (const [method, path] of [
        ['POST', '/api/admin/service-bookings/1/accept'],
        ['POST', '/api/admin/service-bookings/1/reject'],
        ['PATCH', '/api/admin/service-bookings/1'],
        ['PUT', '/api/admin/service-bookings/1'],
        ['DELETE', '/api/admin/service-bookings/1'],
      ]) {
        const res = await call(server, method, path, { body: {}, ...as('super') });
        assert.equal(res.status, 404, `${method} ${path}`);
      }
    });
  });
});
