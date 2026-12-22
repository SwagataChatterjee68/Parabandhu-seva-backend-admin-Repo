// Phase 6.7 - Customer saved addresses + saved-address discovery.
// NO DATABASE: runs under NODE_ENV=test, where every database entry point refuses to
// connect (single-database policy). Prisma is replaced by an in-memory store, and
// for the HTTP tests the login check is replaced by a stub that reads the
// X-Test-User / X-Test-Roles headers. The real router, validators, requireRole,
// controller, service and error handler are used.
//
//   node --test tests/customerAddresses.test.js      (part of `npm run test:safe`)
const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');

// --- In-memory user_addresses (shared by the service and HTTP tests) -------------
const dec = (v) => ({ toString: () => String(v) });

const makeDb = (seed = []) => {
  let store = seed.map((r) => ({ ...r }));
  let nextId = 1000n;
  const locks = [];
  const outside = [];
  let inTx = false;

  const match = (row, where = {}) =>
    Object.entries(where).every(([k, v]) => (k === 'NOT' ? !match(row, v) : row[k] === v));
  const sortRows = (rows, orderBy) => {
    const order = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
    return [...rows].sort((a, b) => {
      for (const o of order) {
        const [k, dir] = Object.entries(o)[0];
        const av = typeof a[k] === 'boolean' ? Number(a[k]) : a[k];
        const bv = typeof b[k] === 'boolean' ? Number(b[k]) : b[k];
        if (av !== bv) return (av < bv ? -1 : 1) * (dir === 'desc' ? -1 : 1);
      }
      return 0;
    });
  };
  const copy = (r) => (r ? { ...r } : null);

  const userAddress = (guardWrites) => ({
    findMany: async ({ where, orderBy, take }) => sortRows(store.filter((r) => match(r, where)), orderBy).slice(0, take ?? Infinity).map(copy),
    findFirst: async ({ where, orderBy }) => copy(sortRows(store.filter((r) => match(r, where)), orderBy)[0]),
    create: async ({ data }) => {
      guardWrites('create');
      const now = new Date('2026-12-16T10:00:00Z');
      const row = { id: nextId++, createdAt: now, updatedAt: now, ...data };
      store.push(row);
      return copy(row);
    },
    updateMany: async ({ where, data }) => {
      guardWrites('updateMany');
      const rows = store.filter((r) => match(r, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    deleteMany: async ({ where }) => {
      guardWrites('deleteMany');
      const before = store.length;
      store = store.filter((r) => !match(r, where));
      return { count: before - store.length };
    },
  });

  const tx = {
    userAddress: userAddress(() => {}),
    $queryRaw: async (strings, ...values) => {
      locks.push({ sql: strings.join('?'), values });
      return [];
    },
  };
  const prisma = {
    // Writes outside a transaction are recorded (the service must not do any).
    userAddress: userAddress((op) => outside.push(op)),
    $transaction: async (fn) => {
      const snapshot = store.map((r) => ({ ...r }));
      inTx = true;
      try {
        return await fn(tx);
      } catch (err) {
        store = snapshot; // rollback
        throw err;
      } finally {
        inTx = false;
      }
    },
  };
  return {
    prisma,
    get rows() {
      return store;
    },
    locks,
    outside,
    get inTx() {
      return inTx;
    },
    defaultsOf: (userId) => store.filter((r) => r.userId === userId && r.isDefault).map((r) => Number(r.id)),
  };
};

const row = (id, userId, over = {}) => ({
  id: BigInt(id),
  userId: BigInt(userId),
  label: 'HOME',
  recipientName: null,
  phone: null,
  addressLine1: `House ${id}, Road ${id}`,
  addressLine2: 'Salt Lake',
  landmark: null,
  city: 'Kolkata',
  district: 'North 24 Parganas',
  state: 'West Bengal',
  postalCode: '700091',
  countryCode: 'IN',
  latitude: dec('22.5726'),
  longitude: dec('88.3639'),
  isDefault: false,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  ...over,
});

const rejectsWith = async (promise, statusCode, errorCode) => {
  await assert.rejects(promise, (err) => {
    assert.equal(err.statusCode, statusCode, `status ${err.statusCode} (${err.errorCode}): ${err.message}`);
    if (errorCode) assert.equal(err.errorCode, errorCode);
    return true;
  });
};

// --- Wire the stubs BEFORE the router / service modules are loaded ---------------
let currentDb = makeDb();
const prismaConfig = require('../src/config/prisma');
prismaConfig.getPrisma = () => currentDb.prisma;

const authMiddleware = require('../src/middleware/auth');
const realAuthenticateUser = authMiddleware.authenticateUser;
// Header-driven stub (tests only): real app tokens need a database session lookup.
authMiddleware.authenticateUser = async (req, res, next) => {
  const user = req.get('X-Test-User');
  if (!user) return realAuthenticateUser(req, res, next); // the real check: 401 before any lookup
  req.auth = { userId: user, userPublicId: `u-${user}`, sessionId: 1, sessionPublicId: 's', sessionType: 'APP' };
  req.activeRoles = (req.get('X-Test-Roles') || 'CUSTOMER').split(',').filter(Boolean);
  const selected = req.get('X-Active-Role');
  if (selected) {
    if (!req.activeRoles.includes(selected.toUpperCase())) {
      const ApiError = require('../src/utils/ApiError');
      throw new ApiError(403, 'You do not have the selected role', undefined, 'ROLE_NOT_GRANTED');
    }
    req.selectedRole = selected.toUpperCase();
  }
  return next();
};

const config = require('../src/config/env');
const { signAccessToken } = require('../src/utils/tokens');
const validators = require('../src/validators/customerAddress.validators');
const service = require('../src/services/customerAddress.service');
const errorHandler = require('../src/middleware/errorHandler');

const A = 501n; // customer A (users.id)
const B = 502n; // customer B

// =================================================================================
describe('Validators', () => {
  const create = (b) => validators.createAddressBody.safeParse(b);
  const update = (b) => validators.updateAddressBody.safeParse(b);
  const fields = (r) => r.error.issues.map((i) => i.path.join('.') || '(body)');
  const base = { addressLine1: '12 MG Road', city: 'Kolkata', state: 'West Bengal' };

  test('create: minimal body gets defaults; text is trimmed; label is case-insensitive', () => {
    const r = create({ ...base, addressLine1: '  12 MG Road  ', label: 'home' });
    assert.equal(r.success, true);
    assert.equal(r.data.addressLine1, '12 MG Road');
    assert.equal(r.data.label, 'HOME');
    assert.equal(r.data.countryCode, 'IN');
    assert.equal(create(base).data.label, 'OTHER');
  });

  test('create: full body (GPS / map pin / search result) is accepted', () => {
    const r = create({
      ...base,
      label: 'WORK',
      recipientName: 'Ramesh',
      phone: '9876543210',
      addressLine2: 'Salt Lake Sector V',
      landmark: 'City Centre',
      district: 'North 24 Parganas',
      postalCode: '700091',
      latitude: 22.5726123,
      longitude: 88.3639,
      isDefault: true,
    });
    assert.equal(r.success, true, JSON.stringify(r.error?.issues));
    assert.equal(r.data.phone, '+919876543210');
    assert.equal(r.data.latitude, 22.5726123);
  });

  test('create: required text cannot be missing, empty or whitespace only', () => {
    assert.deepEqual(fields(create({})).sort(), ['addressLine1', 'city', 'state']);
    assert.deepEqual(fields(create({ ...base, addressLine1: '   ' })), ['addressLine1']);
    assert.deepEqual(fields(create({ ...base, city: '' })), ['city']);
    assert.deepEqual(fields(create({ ...base, state: '\t ' })), ['state']);
    assert.deepEqual(fields(create({ ...base, addressLine1: 'x'.repeat(256) })), ['addressLine1']);
  });

  test('create: label must be HOME, WORK or OTHER', () => {
    assert.deepEqual(fields(create({ ...base, label: 'Mom' })), ['label']);
    assert.deepEqual(fields(create({ ...base, label: '' })), ['label']);
    assert.deepEqual(fields(create({ ...base, label: 3 })), ['label']);
  });

  test('coordinates: valid pair, ranges, pair rule, types, (0,0), decimals', () => {
    assert.equal(create({ ...base, latitude: -90, longitude: 180 }).success, true);
    assert.equal(create({ ...base, latitude: null, longitude: null }).success, true, 'no location is allowed');
    assert.deepEqual(fields(create({ ...base, latitude: 90.0001, longitude: 88 })), ['latitude']);
    assert.deepEqual(fields(create({ ...base, latitude: -91, longitude: 88 })), ['latitude']);
    assert.deepEqual(fields(create({ ...base, latitude: 22, longitude: 180.5 })), ['longitude']);
    assert.deepEqual(fields(create({ ...base, latitude: 22, longitude: -181 })), ['longitude']);
    assert.deepEqual(fields(create({ ...base, latitude: 22.5 })), ['longitude'], 'only latitude');
    assert.deepEqual(fields(create({ ...base, longitude: 88.3 })), ['latitude'], 'only longitude');
    assert.deepEqual(fields(create({ ...base, latitude: 22.5, longitude: null })), ['latitude']);
    assert.deepEqual(fields(create({ ...base, latitude: '22.5', longitude: '88.3' })).sort(), ['latitude', 'longitude'], 'strings are not numbers');
    assert.deepEqual(fields(create({ ...base, latitude: true, longitude: [] })).sort(), ['latitude', 'longitude']);
    assert.deepEqual(fields(create({ ...base, latitude: 0, longitude: 0 })), ['latitude'], 'null island');
    assert.deepEqual(fields(create({ ...base, latitude: 22.123456789, longitude: 88 })), ['latitude'], 'more than 7 decimals');
  });

  test('postal code: Indian PIN for IN, generic pattern for other countries', () => {
    assert.equal(create({ ...base, postalCode: '700091' }).success, true);
    for (const bad of ['70009', '0700091', '7000911', '70009A', '700 091']) {
      assert.deepEqual(fields(create({ ...base, postalCode: bad })), ['postalCode'], bad);
    }
    assert.equal(create({ ...base, countryCode: 'gb', postalCode: 'SW1A 1AA' }).data.countryCode, 'GB');
    assert.deepEqual(fields(create({ ...base, countryCode: 'IND' })), ['countryCode']);
    assert.equal(create({ ...base, postalCode: '' }).data.postalCode, null);
  });

  test('ownership fields and unknown fields are rejected (strict)', () => {
    for (const extra of [{ userId: 2 }, { customerId: 2 }, { id: 5 }, { formattedAddress: 'x' }, { isDefault: 'yes' }]) {
      assert.equal(create({ ...base, ...extra }).success, false, JSON.stringify(extra));
    }
  });

  test('update: partial, at least one field, no isDefault, same coordinate rules', () => {
    assert.equal(update({ landmark: 'Near park' }).success, true);
    assert.equal(update({ latitude: null, longitude: null }).success, true, 'remove the location');
    assert.deepEqual(fields(update({})), ['(body)']);
    assert.equal(update({ isDefault: true }).success, false, 'use PATCH /:addressId/default');
    assert.equal(update({ userId: 9 }).success, false);
    assert.deepEqual(fields(update({ latitude: 22.5 })), ['longitude']);
    assert.deepEqual(fields(update({ city: '  ' })), ['city']);
    assert.deepEqual(fields(update({ addressLine1: null })), ['addressLine1'], 'required field cannot be cleared');
    assert.deepEqual(fields(update({ countryCode: 'IN', postalCode: '1234' })), ['postalCode']);
  });

  test('addressId path parameter must be a positive integer', () => {
    const p = (addressId) => validators.addressParams.safeParse({ addressId }).success;
    assert.equal(p('12'), true);
    for (const bad of ['0', '-1', '1.5', 'abc', '1e3x', '99999999999999999999', '']) assert.equal(p(bad), false, bad);
  });
});

// =================================================================================
describe('Service (in-memory Prisma)', () => {
  const body = (over = {}) =>
    validators.createAddressBody.parse({ addressLine1: '12 MG Road', city: 'Kolkata', state: 'West Bengal', latitude: 22.5726, longitude: 88.3639, ...over });

  test('create: first address is the default; later ones are not unless asked', async () => {
    const db = makeDb();
    const first = await service.create({ userId: A, data: body({ isDefault: false }) }, { prisma: db.prisma });
    assert.equal(first.isDefault, true, 'first address is always the default');
    const second = await service.create({ userId: A, data: body() }, { prisma: db.prisma });
    assert.equal(second.isDefault, false);
    const third = await service.create({ userId: A, data: body({ isDefault: true }) }, { prisma: db.prisma });
    assert.equal(third.isDefault, true);
    assert.deepEqual(db.defaultsOf(A), [third.id], 'exactly one default');
    assert.ok(db.rows.every((r) => r.userId === A), 'owner comes from the session');
    assert.deepEqual(db.outside, [], 'no write outside the transaction');
  });

  test('create: the lock on the customer is taken before any write', async () => {
    const db = makeDb();
    await service.create({ userId: A, data: body() }, { prisma: db.prisma });
    assert.equal(db.locks.length, 1);
    assert.match(db.locks[0].sql, /FROM users WHERE id = \? FOR UPDATE/);
    assert.deepEqual(db.locks[0].values, [A]);
  });

  test('create: a customer without a default (inconsistent data) gets one', async () => {
    const db = makeDb([row(1, A)]);
    const created = await service.create({ userId: A, data: body() }, { prisma: db.prisma });
    assert.equal(created.isDefault, true);
  });

  test('create: limit of 20 addresses', async () => {
    const db = makeDb(Array.from({ length: 20 }, (_, i) => row(i + 1, A, { isDefault: i === 0 })));
    await rejectsWith(service.create({ userId: A, data: body() }, { prisma: db.prisma }), 409, 'ADDRESS_LIMIT');
    assert.equal(db.rows.length, 20);
  });

  test('create: a failure inside the transaction rolls back the default change', async () => {
    const db = makeDb([row(1, A, { isDefault: true })]);
    const failing = {
      ...db.prisma,
      $transaction: (fn) =>
        db.prisma.$transaction((tx) =>
          fn({
            ...tx,
            userAddress: {
              ...tx.userAddress,
              create: async () => {
                throw new Error('insert failed');
              },
            },
          }),
        ),
    };
    await assert.rejects(service.create({ userId: A, data: body({ isDefault: true }) }, { prisma: failing }), /insert failed/);
    assert.deepEqual(db.defaultsOf(A), [1], 'the old default is still the default');
  });

  test('list: only own addresses, default first, then newest; numbers not BigInt', async () => {
    const db = makeDb([row(1, A), row(2, A, { isDefault: true }), row(3, A), row(4, B, { isDefault: true })]);
    const out = await service.list({ userId: A }, { prisma: db.prisma });
    assert.deepEqual(out.items.map((a) => a.id), [2, 3, 1]);
    assert.equal(out.defaultAddressId, 2);
    assert.equal(out.limit, 20);
    const empty = await service.list({ userId: 999n }, { prisma: db.prisma });
    assert.deepEqual(empty, { items: [], defaultAddressId: null, limit: 20 });
  });

  test('DTO: formatted address, location flag, no owner id', async () => {
    const db = makeDb([row(1, A, { landmark: 'City Centre', isDefault: true }), row(2, A, { latitude: null, longitude: null, district: 'Kolkata', label: 'legacy' })]);
    const a = await service.get({ userId: A, addressId: 1 }, { prisma: db.prisma });
    assert.equal(a.formattedAddress, 'House 1, Road 1, Salt Lake, Near City Centre, Kolkata, North 24 Parganas, West Bengal 700091');
    assert.deepEqual([a.latitude, a.longitude, a.hasLocation], [22.5726, 88.3639, true]);
    assert.equal(a.createdAt, '2026-12-01T00:00:00.000Z');
    assert.equal('userId' in a, false);
    const b = await service.get({ userId: A, addressId: 2 }, { prisma: db.prisma });
    assert.deepEqual([b.latitude, b.longitude, b.hasLocation], [null, null, false]);
    assert.equal(b.formattedAddress, 'House 2, Road 2, Salt Lake, Kolkata, West Bengal 700091', 'district equal to city is not repeated');
    assert.equal(b.label, 'OTHER', 'unknown stored labels are shown as OTHER');
  });

  test('get / update / setDefault / remove: another customer\'s address is 404 and untouched', async () => {
    const db = makeDb([row(1, A, { isDefault: true }), row(2, B, { isDefault: true })]);
    const before = JSON.stringify(db.rows, (k, v) => (typeof v === 'bigint' ? String(v) : v));
    await rejectsWith(service.get({ userId: A, addressId: 2 }, { prisma: db.prisma }), 404, 'ADDRESS_NOT_FOUND');
    await rejectsWith(service.update({ userId: A, addressId: 2, data: { city: 'X' } }, { prisma: db.prisma }), 404, 'ADDRESS_NOT_FOUND');
    await rejectsWith(service.setDefault({ userId: A, addressId: 2 }, { prisma: db.prisma }), 404, 'ADDRESS_NOT_FOUND');
    await rejectsWith(service.remove({ userId: A, addressId: 2 }, { prisma: db.prisma }), 404, 'ADDRESS_NOT_FOUND');
    await rejectsWith(service.get({ userId: A, addressId: 77 }, { prisma: db.prisma }), 404, 'ADDRESS_NOT_FOUND');
    assert.equal(JSON.stringify(db.rows, (k, v) => (typeof v === 'bigint' ? String(v) : v)), before);
  });

  test('update: partial; other fields are preserved; location can be removed', async () => {
    const db = makeDb([row(1, A, { isDefault: true, landmark: 'Park' })]);
    const upd = validators.updateAddressBody.parse({ label: 'work', addressLine2: '' });
    const out = await service.update({ userId: A, addressId: 1, data: upd }, { prisma: db.prisma });
    assert.deepEqual([out.label, out.addressLine2, out.landmark, out.city, out.isDefault], ['WORK', null, 'Park', 'Kolkata', true]);
    const cleared = await service.update({ userId: A, addressId: 1, data: { latitude: null, longitude: null } }, { prisma: db.prisma });
    assert.equal(cleared.hasLocation, false);
    const moved = await service.update({ userId: A, addressId: 1, data: { latitude: 22.6, longitude: 88.4 } }, { prisma: db.prisma });
    assert.deepEqual([moved.latitude, moved.longitude], [22.6, 88.4]);
    assert.deepEqual(db.outside, []);
  });

  test('update: postal code re-checked against the saved country', async () => {
    const db = makeDb([row(1, A, { isDefault: true }), row(2, A, { countryCode: 'GB', postalCode: 'SW1A 1AA' })]);
    await rejectsWith(service.update({ userId: A, addressId: 1, data: { postalCode: 'SW1A 1AA' } }, { prisma: db.prisma }), 400, 'VALIDATION_ERROR');
    await rejectsWith(service.update({ userId: A, addressId: 2, data: { countryCode: 'IN' } }, { prisma: db.prisma }), 400, 'VALIDATION_ERROR');
    assert.equal((await service.update({ userId: A, addressId: 2, data: { postalCode: 'EC1A 1BB' } }, { prisma: db.prisma })).postalCode, 'EC1A 1BB');
  });

  test('setDefault: exactly one default, idempotent, other customers unaffected', async () => {
    const db = makeDb([row(1, A, { isDefault: true }), row(2, A), row(3, B, { isDefault: true })]);
    const out = await service.setDefault({ userId: A, addressId: 2 }, { prisma: db.prisma });
    assert.equal(out.isDefault, true);
    assert.deepEqual(db.defaultsOf(A), [2]);
    await service.setDefault({ userId: A, addressId: 2 }, { prisma: db.prisma });
    assert.deepEqual(db.defaultsOf(A), [2]);
    assert.deepEqual(db.defaultsOf(B), [3]);
    assert.equal(db.locks.length, 2);
    // Repairs inconsistent data (two defaults) too.
    const broken = makeDb([row(1, A, { isDefault: true }), row(2, A, { isDefault: true })]);
    await service.setDefault({ userId: A, addressId: 1 }, { prisma: broken.prisma });
    assert.deepEqual(broken.defaultsOf(A), [1]);
  });

  test('remove: non-default keeps the default; default -> newest remaining; last -> none', async () => {
    const db = makeDb([row(1, A, { isDefault: true }), row(2, A), row(3, A), row(4, B, { isDefault: true })]);
    assert.deepEqual(await service.remove({ userId: A, addressId: 2 }, { prisma: db.prisma }), { id: 2, deleted: true, defaultAddressId: 1 });
    assert.deepEqual(await service.remove({ userId: A, addressId: 1 }, { prisma: db.prisma }), { id: 1, deleted: true, defaultAddressId: 3 });
    assert.deepEqual(db.defaultsOf(A), [3]);
    assert.deepEqual(await service.remove({ userId: A, addressId: 3 }, { prisma: db.prisma }), { id: 3, deleted: true, defaultAddressId: null });
    assert.deepEqual(db.rows.map((r) => Number(r.id)), [4], 'customer B untouched');
    await rejectsWith(service.remove({ userId: A, addressId: 3 }, { prisma: db.prisma }), 404, 'ADDRESS_NOT_FOUND');
  });

  test('a random sequence never leaves zero or two defaults', async () => {
    const db = makeDb();
    let seed = 7;
    const rnd = (n) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let step = 0; step < 200; step += 1) {
      const ids = db.rows.filter((r) => r.userId === A).map((r) => Number(r.id));
      const op = ids.length === 0 ? 0 : rnd(3);
      if (op === 0 && ids.length < 20) await service.create({ userId: A, data: body({ isDefault: rnd(2) === 0 }) }, { prisma: db.prisma });
      else if (op === 1) await service.setDefault({ userId: A, addressId: ids[rnd(ids.length)] }, { prisma: db.prisma });
      else if (ids.length) await service.remove({ userId: A, addressId: ids[rnd(ids.length)] }, { prisma: db.prisma });
      const count = db.rows.filter((r) => r.userId === A).length;
      assert.equal(db.defaultsOf(A).length, count === 0 ? 0 : 1, `step ${step}`);
    }
  });
});

// =================================================================================
describe('Saved-address discovery (existing endpoint, in-memory Prisma)', () => {
  const discovery = require('../src/services/discovery.service');
  const settings = require('../src/services/discovery/settings');
  const catalogValidators = require('../src/validators/catalog.validators');
  const SVC = '22222222-2222-4222-8222-000000000001';
  const NOW = new Date('2026-12-16T12:00:00Z');
  const fresh = new Date(NOW.getTime() - 30000);
  const service = { id: 7n, publicId: SVC, name: 'AC Repair', slug: 'ac-repair', description: null, imageUrl: null, category: { id: 2n, name: 'AC', slug: 'ac' } };
  const detail = (id) => ({
    id,
    status: 'PUBLISHED',
    title: `Listing ${id}`,
    slug: `listing-${id}`,
    description: 'Good work',
    pricingModel: 'FIXED',
    basePrice: dec('500'),
    currency: 'INR',
    provider: {
      headline: null,
      experienceYears: 2,
      averageRating: dec('4'),
      ratingCount: 1,
      availability: { isOnline: true, availabilityStatus: 'AVAILABLE', lastSeenAt: fresh },
      user: { publicId: `11111111-1111-4111-8111-00000000000${id}`, fullName: `Provider ${id}`, avatarUrl: null },
    },
  });
  const makePrisma = (addresses, candidates) => {
    const raw = [];
    return {
      raw,
      serviceCatalog: { findFirst: async ({ where }) => (where.publicId === SVC ? service : null) },
      // The real address query shape: { where: { id, userId } }.
      userAddress: makeDb(addresses).prisma.userAddress,
      $queryRaw: async (sql) => {
        raw.push(sql);
        return candidates.map((c) => ({ listing_id: c.id, distance_m: c.km * 1000, area_id: null }));
      },
      serviceListing: { findMany: async ({ where }) => where.id.in.map(detail) },
    };
  };
  const run = (prisma, query, userId = A) =>
    discovery.findProviders(
      { userId, publicId: SVC, query: catalogValidators.discoveryQuery.parse(query) },
      { prisma, now: () => NOW, getSettings: async () => ({ settings: settings.DEFAULT_DISCOVERY_SETTINGS }) },
    );
  const candidates = [{ id: 1n, km: 35 }, { id: 2n, km: 55 }, { id: 3n, km: 12 }];
  const addresses = [
    row(1, A, { isDefault: true, latitude: dec('22.5726'), longitude: dec('88.3639') }),
    row(2, A, { latitude: null, longitude: null }),
    row(3, B, { isDefault: true }),
  ];

  test('addressId uses the saved coordinates and gives the same result as lat/lng', async () => {
    const byAddress = makePrisma(addresses, candidates);
    const outA = await run(byAddress, { addressId: '1' });
    assert.equal(outA.location.source, 'ADDRESS');
    assert.ok(byAddress.raw[0].values.includes(22.5726) && byAddress.raw[0].values.includes(88.3639));
    const byCoords = makePrisma(addresses, candidates);
    const outC = await run(byCoords, { lat: '22.5726', lng: '88.3639' });
    assert.equal(outC.location.source, 'COORDINATES');
    // Same radius expansion, sorting and items.
    assert.deepEqual(outA.search, outC.search);
    assert.deepEqual(outA.items, outC.items);
    // AUTO radius with the default settings: 30 km already has a provider (12 km).
    assert.deepEqual(outA.items.map((i) => i.provider.displayName), ['Provider 3']);
    assert.equal(outA.search.radiusKm, 30);
    // FIXED radius: same expansion/sorting for both location sources.
    const fixedA = await run(makePrisma(addresses, candidates), { addressId: '1', radiusKm: '60' });
    const fixedC = await run(makePrisma(addresses, candidates), { lat: '22.5726', lng: '88.3639', radiusKm: '60' });
    assert.deepEqual(fixedA.items.map((i) => i.provider.displayName), ['Provider 3', 'Provider 1', 'Provider 2']);
    assert.deepEqual(fixedA.items, fixedC.items);
    assert.equal(new Set(outA.items.map((i) => i.provider.publicId)).size, outA.items.length, 'no duplicate providers');
  });

  test('another customer\'s address, unknown id, address without coordinates', async () => {
    const prisma = makePrisma(addresses, candidates);
    await rejectsWith(run(prisma, { addressId: '3' }), 404, 'ADDRESS_NOT_FOUND');
    await rejectsWith(run(prisma, { addressId: '404' }), 404, 'ADDRESS_NOT_FOUND');
    await rejectsWith(run(prisma, { addressId: '2' }), 400, 'ADDRESS_LOCATION_MISSING');
    assert.equal(prisma.raw.length, 0, 'no provider search ran');
  });

  test('client coordinates are never combined with a saved address', () => {
    const r = catalogValidators.discoveryQuery.safeParse({ addressId: '1', lat: '10', lng: '10' });
    assert.equal(r.success, false);
  });

  test('the response never contains the customer\'s address or coordinates', async () => {
    const out = await run(makePrisma(addresses, candidates), { addressId: '1' });
    const json = JSON.stringify(out, (k, v) => (typeof v === 'bigint' ? String(v) : v));
    for (const forbidden of ['22.5726', '88.3639', 'House 1', 'Salt Lake', '700091', 'latitude', 'addressId']) {
      assert.equal(json.includes(forbidden), false, forbidden);
    }
    assert.deepEqual(out.location, { source: 'ADDRESS' });
  });
});

// =================================================================================
describe('HTTP routes (stubbed login, in-memory Prisma)', () => {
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
  const call = (server, method, path, { body, headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const h = { ...headers, ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) };
      const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path, headers: h, agent: false }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  const as = (userId, extra = {}) => ({ 'X-Test-User': String(userId), ...extra });
  const newAddress = { label: 'HOME', addressLine1: '12 MG Road', city: 'Kolkata', state: 'West Bengal', postalCode: '700091', latitude: 22.5726, longitude: 88.3639 };
  const ROUTES = [
    ['GET', '/api/customer/addresses'],
    ['POST', '/api/customer/addresses', newAddress],
    ['GET', '/api/customer/addresses/1'],
    ['PATCH', '/api/customer/addresses/1', { city: 'Howrah' }],
    ['PATCH', '/api/customer/addresses/1/default', {}],
    ['DELETE', '/api/customer/addresses/1'],
  ];

  test('every address route rejects missing, admin and forged tokens (401)', async () => {
    const adminToken = signAccessToken({ userPublicId: 'u-admin', sessionPublicId: 's-admin', audience: config.auth.adminAudience });
    await withServer(async (server) => {
      for (const [method, path, body] of ROUTES) {
        for (const headers of [{}, { authorization: `Bearer ${adminToken}` }, { authorization: 'Bearer not-a-jwt' }]) {
          const res = await call(server, method, path, { body, headers });
          assert.equal(res.status, 401, `${method} ${path} ${JSON.stringify(headers).slice(0, 30)}`);
          assert.equal(res.json.success, false);
        }
      }
    });
  });

  test('without the CUSTOMER role, or acting as another role: 403', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      const noRole = await call(server, 'GET', '/api/customer/addresses', { headers: as(A, { 'X-Test-Roles': 'SERVICE_PROVIDER' }) });
      assert.equal(noRole.status, 403);
      assert.equal(noRole.json.code, 'ROLE_REQUIRED');
      const acting = await call(server, 'GET', '/api/customer/addresses', {
        headers: as(A, { 'X-Test-Roles': 'CUSTOMER,SERVICE_PROVIDER', 'X-Active-Role': 'SERVICE_PROVIDER' }),
      });
      assert.equal(acting.status, 403);
      assert.equal(acting.json.code, 'ACTIVE_ROLE_MISMATCH');
    });
  });

  test('full flow: create, list, get, update, set default, delete', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      const c1 = await call(server, 'POST', '/api/customer/addresses', { body: newAddress, headers: as(A) });
      assert.equal(c1.status, 201, JSON.stringify(c1.json));
      assert.equal(c1.json.data.address.isDefault, true);
      const id1 = c1.json.data.address.id;
      const c2 = await call(server, 'POST', '/api/customer/addresses', { body: { ...newAddress, label: 'WORK', addressLine1: '5 Park St' }, headers: as(A) });
      const id2 = c2.json.data.address.id;
      assert.equal(c2.json.data.address.isDefault, false);

      const list = await call(server, 'GET', '/api/customer/addresses', { headers: as(A) });
      assert.equal(list.status, 200);
      assert.deepEqual(list.json.data.items.map((a) => a.id), [id1, id2]);
      assert.equal(list.json.data.defaultAddressId, id1);

      const one = await call(server, 'GET', `/api/customer/addresses/${id2}`, { headers: as(A) });
      assert.equal(one.json.data.address.label, 'WORK');

      const upd = await call(server, 'PATCH', `/api/customer/addresses/${id2}`, { body: { landmark: 'Near metro' }, headers: as(A) });
      assert.equal(upd.status, 200);
      assert.equal(upd.json.data.address.landmark, 'Near metro');
      assert.equal(upd.json.data.address.addressLine1, '5 Park St', 'untouched fields preserved');

      const def = await call(server, 'PATCH', `/api/customer/addresses/${id2}/default`, { headers: as(A) });
      assert.equal(def.status, 200);
      assert.deepEqual(currentDb.defaultsOf(A), [id2]);

      const del = await call(server, 'DELETE', `/api/customer/addresses/${id2}`, { headers: as(A) });
      assert.deepEqual(del.json.data, { id: id2, deleted: true, defaultAddressId: id1 });
    });
  });

  test('IDOR: customer B cannot read, change, default or delete customer A\'s address', async () => {
    currentDb = makeDb([row(1, A, { isDefault: true })]);
    await withServer(async (server) => {
      for (const [method, path, body] of ROUTES.filter(([, p]) => p !== '/api/customer/addresses')) {
        const res = await call(server, method, path, { body, headers: as(B) });
        assert.equal(res.status, 404, `${method} ${path}`);
        assert.equal(res.json.code, 'ADDRESS_NOT_FOUND');
      }
      const list = await call(server, 'GET', '/api/customer/addresses', { headers: as(B) });
      assert.deepEqual(list.json.data.items, []);
      // A userId in the body cannot choose the owner.
      const forged = await call(server, 'POST', '/api/customer/addresses', { body: { ...newAddress, userId: 501 }, headers: as(B) });
      assert.equal(forged.status, 400);
    });
    assert.equal(currentDb.rows.length, 1);
    assert.equal(currentDb.rows[0].city, 'Kolkata');
  });

  test('invalid ids, bodies and query parameters: 400 before any lookup', async () => {
    currentDb = makeDb();
    await withServer(async (server) => {
      for (const [method, path, body] of [
        ['GET', '/api/customer/addresses/abc'],
        ['GET', '/api/customer/addresses/0'],
        ['PATCH', '/api/customer/addresses/-4', { city: 'X' }],
        ['DELETE', '/api/customer/addresses/1.5'],
        ['PATCH', '/api/customer/addresses/1/default', { isDefault: true }],
        ['GET', '/api/customer/addresses?userId=5'],
        ['POST', '/api/customer/addresses', { ...newAddress, latitude: 95 }],
        ['POST', '/api/customer/addresses', { ...newAddress, longitude: undefined }],
        ['POST', '/api/customer/addresses', { ...newAddress, city: '   ' }],
        ['PATCH', '/api/customer/addresses/1', {}],
      ]) {
        const res = await call(server, method, path, { body, headers: as(A) });
        assert.equal(res.status, 400, `${method} ${path}`);
        assert.equal(res.json.code, 'VALIDATION_ERROR');
      }
    });
    assert.equal(currentDb.rows.length, 0);
  });
});
