// Phase 6.11 - Admin Provider Coverage read APIs.
//   GET /api/admin/providers/:userPublicId/coverage           roles.review, READ-ONLY
//   GET /api/admin/service-listings?providerPublicId=...      services.approve (new filter)
//
// NO DATABASE: runs under NODE_ENV=test, where every database entry point refuses to
// connect (single-database policy). Prisma is replaced by an in-memory store that
// evaluates the `where` filters it receives and REFUSES every write (any create /
// update / delete / transaction is recorded and throws). For the HTTP tests the admin
// login check is replaced by a header stub (X-Test-Admin: super | reviewer | services |
// other); the real router, permission checks, validators, controllers, services and
// error handler are used. No real database integration test ran.
//
//   node --test tests/adminProviderCoverage.test.js   (part of `npm run test:safe`)
const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe, beforeEach } = require('node:test');

const dec = (v) => ({ toString: () => String(v) });
const pub = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const PA = pub(50); // provider A: Base Location, 3 listings, areas, legacy area
const PB = pub(60); // provider B: no Base Location, 1 listing without pin
const PC = pub(70); // provider C: no listings, no areas
const PD = pub(80); // deleted account
const PE = pub(90); // user without a provider profile
const SVC_AC = '22222222-2222-4222-8222-000000000007';
const SVC_PL = '22222222-2222-4222-8222-000000000008';
const SVC_EL = '22222222-2222-4222-8222-000000000009';

// ---- Fixtures: full rows, including private fields that must never be returned --------
const catalog = (id, publicId, name, categoryName) => ({
  id,
  publicId,
  name,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  description: null,
  imageUrl: null,
  pricingType: 'QUOTE',
  price: null,
  currency: 'INR',
  status: 'ACTIVE',
  isPublished: true,
  category: { id: 3n, name: categoryName, slug: 'cat', isActive: true, categoryType: 'SERVICE' },
});
const CATALOG = {
  7: catalog(7n, SVC_AC, 'AC Repair', 'Appliances'),
  8: catalog(8n, SVC_PL, 'Plumbing', 'Home Repairs'),
  9: catalog(9n, SVC_EL, 'Electrical Wiring', 'Home Repairs'),
};

const user = (id, publicId, fullName, over = {}) => ({
  id,
  publicId,
  fullName,
  email: `${fullName.split(' ')[0].toLowerCase()}@example.test`,
  phone: '+919800000000',
  passwordHash: 'HASH-SECRET',
  status: 'ACTIVE',
  deletedAt: null,
  ...over,
});
const profile = (id, u, over = {}) => ({
  id,
  userId: u.id,
  displayName: `${u.fullName} Services`,
  contactPhone: '+919811111111',
  verificationStatus: 'APPROVED',
  baseLatitude: null,
  baseLongitude: null,
  baseLocality: null,
  baseCity: null,
  baseDistrict: null,
  baseState: null,
  basePostalCode: null,
  baseCountryCode: null,
  baseLocationUpdatedAt: null,
  user: u,
  ...over,
});

const listing = (id, providerProfile, catalogId, over = {}) => ({
  id,
  providerId: providerProfile.id,
  serviceCatalogId: BigInt(catalogId),
  categoryId: 3n,
  serviceType: 'LOCAL',
  title: `${CATALOG[catalogId].name} by ${providerProfile.user.fullName}`,
  slug: `l-${id}`,
  description: 'Synthetic test listing',
  pricingModel: 'QUOTE',
  basePrice: null,
  currency: 'INR',
  status: 'PUBLISHED',
  approvalNote: null,
  approvedBy: 1n,
  approvedAt: new Date('2026-12-15T10:00:00Z'),
  latitude: null,
  longitude: null,
  serviceRadiusKm: dec('10.00'),
  createdAt: new Date(`2026-12-1${Number(id) % 10}T10:00:00Z`),
  updatedAt: new Date(`2026-12-1${Number(id) % 10}T12:00:00Z`),
  category: { name: CATALOG[catalogId].category.name },
  serviceCatalog: CATALOG[catalogId],
  provider: { id: providerProfile.id, verificationStatus: providerProfile.verificationStatus, displayName: providerProfile.displayName, user: providerProfile.user },
  ...over,
});

const area = (id, providerId, catalogId, over = {}) => ({
  id,
  providerId,
  serviceCatalogId: catalogId === null ? null : BigInt(catalogId),
  areaType: null,
  label: null,
  city: null,
  postalCode: null,
  latitude: dec('22.5900000'),
  longitude: dec('88.4100000'),
  radiusKm: dec('5.00'),
  createdAt: new Date('2026-12-16T09:00:00Z'),
  updatedAt: new Date('2026-12-16T09:30:00Z'),
  ...over,
});

const makeDb = ({ settingRow = null } = {}) => {
  const uA = user(50n, PA, 'Asha Provider');
  const uB = user(60n, PB, 'Bimal Provider');
  const uC = user(70n, PC, 'Chitra Provider');
  const uD = user(80n, PD, 'Deleted Provider', { deletedAt: new Date('2026-12-10T00:00:00Z') });
  const pA = profile(5n, uA, {
    baseLatitude: dec('22.5726000'),
    baseLongitude: dec('88.3639000'),
    baseLocality: 'Salt Lake',
    baseCity: 'Kolkata',
    baseDistrict: 'North 24 Parganas',
    baseState: 'West Bengal',
    basePostalCode: '700091',
    baseCountryCode: 'IN',
    baseLocationUpdatedAt: new Date('2026-12-16T08:00:00Z'),
  });
  const pB = profile(6n, uB, { verificationStatus: 'PENDING' });
  const pC = profile(7n, uC);
  const pD = profile(8n, uD);
  const profiles = [pA, pB, pC, pD];
  const listings = [
    // own pin, radius above the default maximum (50)
    listing(12n, pA, 7, { latitude: dec('22.5800000'), longitude: dec('88.4000000'), serviceRadiusKm: dec('60.00'), status: 'PENDING_APPROVAL', approvedAt: null }),
    // invalid (0, 0) pin: ignored, Base Location is the centre
    listing(13n, pA, 8, { latitude: dec('0.0000000'), longitude: dec('0.0000000') }),
    // no pin: Base Location
    listing(14n, pA, 9, { serviceRadiusKm: dec('15.00') }),
    // provider B: no pin and no Base Location
    listing(20n, pB, 7, { serviceRadiusKm: dec('5.00'), status: 'PAUSED' }),
  ];
  const areas = [
    area(101n, 5n, 7, { areaType: 'LOCALITY', label: 'Salt Lake Sector V', radiusKm: dec('5.00') }),
    area(102n, 5n, 7, { areaType: 'PIN_CODE', postalCode: '700091', radiusKm: dec('3.00') }),
    area(103n, 5n, 8, { areaType: 'CITY', city: 'Howrah', latitude: dec('22.5958000'), longitude: dec('88.2636000'), radiusKm: dec('55.00') }),
    area(104n, 5n, null, { label: 'Old provider-wide area', radiusKm: dec('4.00') }), // legacy
    area(105n, 6n, 7, { areaType: 'LOCALITY', label: 'Other provider area' }), // provider B
  ];
  const requested = [
    { id: 1n, providerProfileId: 5n, serviceCatalogId: 7n, coverageRadiusKm: dec('60.00'), serviceCatalog: CATALOG[7] },
    { id: 2n, providerProfileId: 5n, serviceCatalogId: 8n, coverageRadiusKm: null, serviceCatalog: CATALOG[8] },
    { id: 3n, providerProfileId: 6n, serviceCatalogId: 7n, coverageRadiusKm: dec('5.00'), serviceCatalog: CATALOG[7] },
  ];
  return { profiles, listings, areas, requested, settingRow, writes: [], queries: [] };
};

// ---- In-memory Prisma: evaluates where filters, refuses every write ---------------------
// A nested filter ({ in }, { contains }, { user: { publicId } }) - never a value.
const isPlainObject = (v) => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

const matches = (row, where = {}) => {
  for (const [key, cond] of Object.entries(where)) {
    if (key === 'OR') {
      if (!cond.some((w) => matches(row, w))) return false;
      continue;
    }
    const val = row ? row[key] : undefined;
    if (cond === null) {
      if (val !== null && val !== undefined) return false;
      continue;
    }
    if (isPlainObject(cond)) {
      if ('in' in cond) {
        if (!cond.in.some((x) => x === val)) return false;
        continue;
      }
      if ('contains' in cond) {
        if (!String(val ?? '').toLowerCase().includes(String(cond.contains).toLowerCase())) return false;
        continue;
      }
      if (val === null || val === undefined || !matches(val, cond)) return false;
      continue;
    }
    if (val !== cond) return false;
  }
  return true;
};

const sortBy = (rows, orderBy = []) => {
  const list = Array.isArray(orderBy) ? orderBy : [orderBy];
  return [...rows].sort((a, b) => {
    for (const o of list) {
      const [k, dir] = Object.entries(o)[0];
      const av = a[k] instanceof Date ? a[k].getTime() : a[k];
      const bv = b[k] instanceof Date ? b[k].getTime() : b[k];
      if (av < bv) return dir === 'asc' ? -1 : 1;
      if (av > bv) return dir === 'asc' ? 1 : -1;
    }
    return 0;
  });
};

const makePrisma = (db) => {
  const refuse = (model, op) => async () => {
    db.writes.push(`${model}.${op}`);
    throw new Error(`write refused in a read-only test: ${model}.${op}`);
  };
  const model = (name, rows, extra) => ({
    ...Object.fromEntries(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany'].map((op) => [op, refuse(name, op)])),
    ...extra(rows),
  });
  const page = (rows, { skip = 0, take } = {}) => rows.slice(skip, take === undefined ? undefined : skip + take);
  return {
    $transaction: refuse('$', 'transaction'),
    $executeRaw: refuse('$', 'executeRaw'),
    $executeRawUnsafe: refuse('$', 'executeRawUnsafe'),
    platformSetting: model('platformSetting', null, () => ({
      findUnique: async () => db.settingRow,
    })),
    providerProfile: model('providerProfile', db.profiles, (rows) => ({
      findFirst: async ({ where }) => {
        db.queries.push({ model: 'providerProfile', where });
        return rows.find((r) => matches(r, where)) ?? null;
      },
    })),
    serviceListing: model('serviceListing', db.listings, (rows) => ({
      findMany: async (args = {}) => {
        db.queries.push({ model: 'serviceListing', where: args.where });
        return page(sortBy(rows.filter((r) => matches(r, args.where)), args.orderBy), args);
      },
      count: async (args = {}) => rows.filter((r) => matches(r, args.where)).length,
    })),
    serviceArea: model('serviceArea', db.areas, (rows) => ({
      findMany: async (args = {}) => {
        db.queries.push({ model: 'serviceArea', where: args.where });
        return sortBy(rows.filter((r) => matches(r, args.where)), [{ id: 'asc' }]);
      },
    })),
    providerRequestedService: model('providerRequestedService', db.requested, (rows) => ({
      findMany: async (args = {}) => {
        db.queries.push({ model: 'providerRequestedService', where: args.where });
        return rows.filter((r) => matches(r, args.where));
      },
    })),
  };
};

// ---- Swap in the in-memory Prisma and the admin login stub BEFORE loading the app -------
let currentDb = makeDb();
let currentPrisma = makePrisma(currentDb);
const prismaConfig = require('../src/config/prisma');
prismaConfig.getPrisma = () => currentPrisma;

const ADMINS = {
  super: { adminUserId: 1, status: 'ACTIVE', roles: ['SUPER_ADMIN'], permissions: [], isSuperAdmin: true },
  reviewer: { adminUserId: 2, status: 'ACTIVE', roles: ['ROLE_REVIEWER'], permissions: ['roles.review'], isSuperAdmin: false },
  services: { adminUserId: 3, status: 'ACTIVE', roles: ['SERVICE_MANAGER'], permissions: ['services.approve'], isSuperAdmin: false },
  other: { adminUserId: 4, status: 'ACTIVE', roles: ['SUPPORT'], permissions: ['users.view', 'providers.manage'], isSuperAdmin: false },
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
const coverage = require('../src/services/admin/providerCoverage.service');
const adminListings = require('../src/services/admin/serviceListings.service');
const coverageValidators = require('../src/validators/providerCoverage.validators');
const serviceValidators = require('../src/validators/adminService.validators');
const errorHandler = require('../src/middleware/errorHandler');
const { clearProviderCoverageSettingsCache } = require('../src/services/providerCoverage/settingsStore');

const reset = (opts) => {
  currentDb = makeDb(opts);
  currentPrisma = makePrisma(currentDb);
  clearProviderCoverageSettingsCache();
};
beforeEach(() => reset());

const overview = (userPublicId, query = {}) =>
  coverage.getProviderCoverage({ userPublicId, query: coverageValidators.adminProviderCoverageQuery.parse(query) }, { prisma: currentPrisma });

const rejectsWith = async (promise, statusCode, errorCode) =>
  assert.rejects(promise, (err) => {
    assert.equal(err.statusCode, statusCode, `status ${err.statusCode} (${err.errorCode}): ${err.message}`);
    if (errorCode) assert.equal(err.errorCode, errorCode);
    return true;
  });

// =================================================================================
describe('API 1: provider coverage overview (service, in-memory Prisma)', () => {
  test('full overview: provider, Base Location, listings with radius status and centre, grouped areas, settings', async () => {
    const data = await overview(PA);

    assert.deepEqual(data.provider, {
      userPublicId: PA,
      fullName: 'Asha Provider',
      displayName: 'Asha Provider Services',
      accountStatus: 'ACTIVE',
      verificationStatus: 'APPROVED',
    });
    assert.deepEqual(data.baseLocation, {
      isSet: true,
      latitude: 22.5726,
      longitude: 88.3639,
      locality: 'Salt Lake',
      city: 'Kolkata',
      district: 'North 24 Parganas',
      state: 'West Bengal',
      postalCode: '700091',
      countryCode: 'IN',
      updatedAt: new Date('2026-12-16T08:00:00Z'),
    });
    assert.deepEqual(data.settings, {
      defaultRadiusKm: 10,
      maxRadiusKm: 50,
      maxAreasPerListing: 5,
      allowProviderCoverageUpdatesAfterApproval: true,
      source: 'default',
      storedValueInvalid: false,
    });
    assert.deepEqual(data.pagination, { page: 1, pageSize: 20, total: 3 });
    assert.deepEqual(data.listings.map((l) => l.listingId), [12, 13, 14]);

    const [ac, plumbing, electrical] = data.listings;
    assert.equal(ac.title, 'AC Repair by Asha Provider');
    assert.equal(ac.status, 'PENDING_APPROVAL');
    assert.equal(ac.approvedAt, null);
    assert.deepEqual(ac.service, { publicId: SVC_AC, name: 'AC Repair' });
    assert.equal(ac.categoryName, 'Appliances');
    assert.equal(ac.maxRadiusKm, 50);
    assert.equal(plumbing.categoryName, 'Home Repairs');
    assert.equal(electrical.coverageRadiusKm, 15);
    assert.equal(electrical.radiusStatus, 'WITHIN_MAXIMUM');
  });

  test('listing coordinates take precedence; (0, 0) is ignored; Base Location is used without a pin', async () => {
    const [ac, plumbing, electrical] = (await overview(PA)).listings;
    assert.equal(ac.effectiveCentre, 'LISTING_LOCATION');
    assert.deepEqual(ac.listingLocation, { latitude: 22.58, longitude: 88.4, isSet: true });
    assert.equal(plumbing.effectiveCentre, 'PROVIDER_BASE_LOCATION'); // (0, 0) pin is not a location
    assert.deepEqual(plumbing.listingLocation, { latitude: 0, longitude: 0, isSet: false });
    assert.equal(electrical.effectiveCentre, 'PROVIDER_BASE_LOCATION');
    assert.deepEqual(electrical.listingLocation, { latitude: null, longitude: null, isSet: false });
  });

  test('no coverage centre when neither the listing pin nor the Base Location exists; provider without Base Location', async () => {
    const data = await overview(PB);
    assert.equal(data.baseLocation.isSet, false);
    assert.equal(data.baseLocation.latitude, null);
    assert.equal(data.baseLocation.updatedAt, null);
    assert.equal(data.provider.verificationStatus, 'PENDING');
    assert.equal(data.listings.length, 1);
    assert.equal(data.listings[0].effectiveCentre, 'NO_COVERAGE_CENTRE');
  });

  test('Additional Service Areas are grouped under the right listing, with count, limit and remaining slots', async () => {
    const [ac, plumbing, electrical] = (await overview(PA)).listings;

    assert.deepEqual(ac.additionalServiceAreas.items.map((a) => a.id), [101, 102]);
    assert.equal(ac.additionalServiceAreas.count, 2);
    assert.equal(ac.additionalServiceAreas.maxPerListing, 5);
    assert.equal(ac.additionalServiceAreas.remaining, 3);
    assert.deepEqual(ac.additionalServiceAreas.items[0], {
      id: 101,
      listingId: 12,
      areaType: 'LOCALITY',
      descriptiveValue: 'Salt Lake Sector V',
      label: 'Salt Lake Sector V',
      city: null,
      postalCode: null,
      centre: { latitude: 22.59, longitude: 88.41 },
      radiusKm: 5,
      radiusStatus: 'WITHIN_MAXIMUM',
      shape: 'CIRCLE',
      createdAt: new Date('2026-12-16T09:00:00Z'),
      updatedAt: new Date('2026-12-16T09:30:00Z'),
    });
    assert.equal(ac.additionalServiceAreas.items[1].descriptiveValue, '700091'); // PIN_CODE -> postalCode

    assert.deepEqual(plumbing.additionalServiceAreas.items.map((a) => [a.id, a.listingId, a.areaType, a.descriptiveValue]), [[103, 13, 'CITY', 'Howrah']]);
    // an area radius above the current maximum is reported, not changed
    assert.equal(plumbing.additionalServiceAreas.items[0].radiusKm, 55);
    assert.equal(plumbing.additionalServiceAreas.items[0].radiusStatus, 'ABOVE_MAXIMUM');

    // provider without Additional Service Areas on a listing
    assert.deepEqual(electrical.additionalServiceAreas, { maxPerListing: 5, count: 0, remaining: 5, items: [] });
  });

  test('legacy provider-wide areas are a separate section and never counted as a listing area', async () => {
    const data = await overview(PA);
    assert.equal(data.providerWideServiceAreas.source, 'LEGACY_PROVIDER_WIDE');
    assert.equal(data.providerWideServiceAreas.count, 1);
    assert.equal(data.providerWideServiceAreas.items[0].id, 104);
    assert.equal(data.providerWideServiceAreas.items[0].listingId, null);
    const listingAreaIds = data.listings.flatMap((l) => l.additionalServiceAreas.items.map((a) => a.id));
    assert.ok(!listingAreaIds.includes(104));
  });

  test('only the requested provider: another provider\'s listing, area and requested service never appear', async () => {
    const data = await overview(PA);
    const json = JSON.stringify(data);
    assert.ok(!json.includes('Other provider area'));
    assert.ok(!json.includes('Bimal'));
    assert.ok(!data.listings.some((l) => l.listingId === 20));
    assert.equal(data.requestedServices.length, 2);
    // every query is scoped to provider A's profile
    for (const q of currentDb.queries) {
      if (q.model === 'serviceListing' || q.model === 'serviceArea') assert.equal(q.where.providerId, 5n, q.model);
      if (q.model === 'providerRequestedService') assert.equal(q.where.providerProfileId, 5n);
    }
    // provider B sees only its own area under its own listing
    const b = await overview(PB);
    assert.deepEqual(b.listings[0].additionalServiceAreas.items.map((a) => a.id), [105]);
    assert.equal(b.providerWideServiceAreas.count, 0);
  });

  test('radius above the current maximum is reported without modification; requested service without a radius uses the default', async () => {
    const data = await overview(PA);
    assert.equal(data.listings[0].coverageRadiusKm, 60);
    assert.equal(data.listings[0].radiusStatus, 'ABOVE_MAXIMUM');
    assert.deepEqual(data.requestedServices, [
      { service: { publicId: SVC_AC, name: 'AC Repair' }, coverageRadiusKm: 60, effectiveRadiusKm: 60, radiusStatus: 'ABOVE_MAXIMUM' },
      { service: { publicId: SVC_PL, name: 'Plumbing' }, coverageRadiusKm: null, effectiveRadiusKm: 10, radiusStatus: 'USES_DEFAULT' },
    ]);
    assert.equal(currentDb.listings[0].serviceRadiusKm.toString(), '60.00');
    assert.deepEqual(currentDb.writes, []);
  });

  test('provider without listings, areas or requested services', async () => {
    const data = await overview(PC);
    assert.deepEqual(data.listings, []);
    assert.deepEqual(data.pagination, { page: 1, pageSize: 20, total: 0 });
    assert.deepEqual(data.requestedServices, []);
    assert.deepEqual(data.providerWideServiceAreas, { source: 'LEGACY_PROVIDER_WIDE', count: 0, items: [] });
  });

  test('settings: stored values are used; a lowered maximum changes the status only; invalid stored value falls back to the defaults', async () => {
    reset({ settingRow: { settingValue: JSON.stringify({ defaultRadiusKm: 8, maxRadiusKm: 12, maxAreasPerListing: 1, allowProviderCoverageUpdatesAfterApproval: false }) } });
    let data = await overview(PA);
    assert.deepEqual(data.settings, {
      defaultRadiusKm: 8,
      maxRadiusKm: 12,
      maxAreasPerListing: 1,
      allowProviderCoverageUpdatesAfterApproval: false,
      source: 'stored',
      storedValueInvalid: false,
    });
    const electrical = data.listings[2];
    assert.equal(electrical.coverageRadiusKm, 15); // unchanged
    assert.equal(electrical.radiusStatus, 'ABOVE_MAXIMUM');
    // 2 areas with a limit of 1: reported as they are, no negative remaining
    assert.deepEqual([data.listings[0].additionalServiceAreas.count, data.listings[0].additionalServiceAreas.remaining], [2, 0]);
    assert.equal(data.requestedServices[1].effectiveRadiusKm, 8);

    reset({ settingRow: { settingValue: '{not json' } });
    const origError = console.error;
    console.error = () => {}; // the store logs the invalid value; keep the test output clean
    try {
      data = await overview(PA);
    } finally {
      console.error = origError;
    }
    assert.equal(data.settings.source, 'default');
    assert.equal(data.settings.storedValueInvalid, true);
    assert.equal(data.settings.maxRadiusKm, 50);
  });

  test('listings are paginated; only the page\'s listings get their areas', async () => {
    const p1 = await overview(PA, { page: '1', pageSize: '2' });
    assert.deepEqual(p1.listings.map((l) => l.listingId), [12, 13]);
    assert.deepEqual(p1.pagination, { page: 1, pageSize: 2, total: 3 });
    const p2 = await overview(PA, { page: '2', pageSize: '2' });
    assert.deepEqual(p2.listings.map((l) => l.listingId), [14]);
    assert.equal(p2.listings[0].additionalServiceAreas.count, 0);
    assert.equal(p2.providerWideServiceAreas.count, 1); // provider-wide on every page
  });

  test('unknown provider, user without a provider profile, and a deleted account: 404 PROVIDER_NOT_FOUND', async () => {
    await rejectsWith(overview(pub(12345)), 404, 'PROVIDER_NOT_FOUND');
    await rejectsWith(overview(PE), 404, 'PROVIDER_NOT_FOUND');
    await rejectsWith(overview(PD), 404, 'PROVIDER_NOT_FOUND');
  });

  test('no internal ids or private user information in the response', async () => {
    const json = JSON.stringify(await overview(PA));
    for (const secret of ['example.test', '+9198', 'HASH-SECRET', 'passwordHash', 'email', 'phone', 'contactPhone']) {
      assert.ok(!json.includes(secret), `response contains ${secret}`);
    }
    for (const key of ['"providerId"', '"userId"', '"serviceCatalogId"', '"categoryId"', '"providerProfileId"', '"approvedBy"']) {
      assert.ok(!json.includes(key), `response contains ${key}`);
    }
  });

  test('read-only: no write of any kind (a write would throw in this store)', async () => {
    await overview(PA);
    await overview(PB);
    await overview(PC);
    assert.deepEqual(currentDb.writes, []);
  });

  test('the number of queries does not grow with the number of listings (no N+1)', async () => {
    await overview(PA);
    const count = (m) => currentDb.queries.filter((q) => q.model === m).length;
    assert.equal(count('serviceListing'), 1);
    assert.equal(count('serviceArea'), 1);
    assert.equal(count('providerRequestedService'), 1);
    assert.equal(count('providerProfile'), 1);
  });

  test('validation: provider id must be a UUID (lower-cased); page and pageSize follow the usual rules', () => {
    assert.equal(coverageValidators.adminProviderParams.parse({ userPublicId: PA.toUpperCase() }).userPublicId, PA);
    assert.equal(coverageValidators.adminProviderParams.safeParse({ userPublicId: '42' }).success, false);
    assert.equal(coverageValidators.adminProviderCoverageQuery.safeParse({ pageSize: '101' }).success, false);
    assert.equal(coverageValidators.adminProviderCoverageQuery.safeParse({ status: 'X' }).success, false); // unknown query field
    assert.deepEqual(coverageValidators.adminProviderCoverageQuery.parse({}), { page: 1, pageSize: 20 });
  });
});

// =================================================================================
describe('API 2: provider filter on the Admin listings list (service, in-memory Prisma)', () => {
  const list = (query) => adminListings.listAll({ query: serviceValidators.allServiceListingsQuery.parse(query) }, { prisma: currentPrisma });

  test('filters by provider: only that provider\'s listings', async () => {
    const a = await list({ providerPublicId: PA });
    assert.deepEqual(a.items.map((i) => i.id).sort(), [12, 13, 14]);
    assert.ok(a.items.every((i) => i.provider.userPublicId === PA));
    assert.equal(a.pagination.total, 3);
    const b = await list({ providerPublicId: PB });
    assert.deepEqual(b.items.map((i) => i.id), [20]);
    const none = await list({ providerPublicId: pub(12345) });
    assert.deepEqual(none.items, []);
    // upper-case input is accepted (public ids are stored lower-case)
    assert.equal((await list({ providerPublicId: PA.toUpperCase() })).pagination.total, 3);
  });

  test('works together with search, status, service filter, sorting and pagination', async () => {
    assert.deepEqual((await list({ providerPublicId: PA, q: 'plumbing' })).items.map((i) => i.id), [13]);
    // the search matches provider B's AC listing too, but the filter keeps provider A only
    assert.deepEqual((await list({ providerPublicId: PA, q: 'AC Repair' })).items.map((i) => i.id), [12]);
    assert.deepEqual((await list({ providerPublicId: PA, status: 'PUBLISHED' })).items.map((i) => i.id).sort(), [13, 14]);
    assert.deepEqual((await list({ providerPublicId: PB, status: 'PUBLISHED' })).items, []);
    assert.deepEqual((await list({ providerPublicId: PA, servicePublicId: SVC_AC })).items.map((i) => i.id), [12]);

    assert.deepEqual((await list({ providerPublicId: PA, sort: 'createdAt_asc' })).items.map((i) => i.id), [12, 13, 14]);
    assert.deepEqual((await list({ providerPublicId: PA, sort: 'createdAt_desc' })).items.map((i) => i.id), [14, 13, 12]);

    const p1 = await list({ providerPublicId: PA, sort: 'createdAt_asc', page: '1', pageSize: '2' });
    const p2 = await list({ providerPublicId: PA, sort: 'createdAt_asc', page: '2', pageSize: '2' });
    assert.deepEqual(p1.items.map((i) => i.id), [12, 13]);
    assert.deepEqual(p2.items.map((i) => i.id), [14]);
    assert.deepEqual(p2.pagination, { page: 2, pageSize: 2, total: 3 });
  });

  test('without the filter: exactly as before (all providers, no provider condition)', async () => {
    const all = await list({});
    assert.deepEqual(all.items.map((i) => i.id).sort(), [12, 13, 14, 20]);
    assert.deepEqual(all.pagination, { page: 1, pageSize: 20, total: 4 });
    assert.deepEqual(all.counts, { total: 4, pendingApproval: 1 });
    const where = currentDb.queries.filter((q) => q.model === 'serviceListing').at(-1).where;
    assert.equal(where.provider, undefined);
    assert.deepEqual(where, {});
  });

  test('the sidebar counts stay platform-wide when filtering (unchanged behaviour)', async () => {
    const a = await list({ providerPublicId: PB });
    assert.deepEqual(a.counts, { total: 4, pendingApproval: 1 });
  });

  test('invalid provider id: validation error on providerPublicId', () => {
    const r = serviceValidators.allServiceListingsQuery.safeParse({ providerPublicId: 'not-a-uuid' });
    assert.equal(r.success, false);
    assert.deepEqual(r.error.issues[0].path, ['providerPublicId']);
    assert.equal(r.error.issues[0].message, 'Invalid provider ID');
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
  const call = (server, path, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: server.address().port, method: 'GET', path, headers, agent: false }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, json });
        });
      });
      req.on('error', reject);
      req.end();
    });
  const as = (who) => ({ 'X-Test-Admin': who });
  const OVERVIEW = `/api/admin/providers/${PA}/coverage`;
  const FILTERED = `/api/admin/service-listings?providerPublicId=${PA}`;

  test('401 without a token, with an app (non-admin) token and with a forged token', async () => {
    const appToken = signAccessToken({ userPublicId: 'u-1', sessionPublicId: 's-1', audience: config.auth.appAudience || 'pbs-app' });
    await withServer(async (server) => {
      for (const path of [OVERVIEW, FILTERED]) {
        for (const headers of [{}, { authorization: `Bearer ${appToken}` }, { authorization: 'Bearer not-a-jwt' }]) {
          const res = await call(server, path, headers);
          assert.equal(res.status, 401, path);
          assert.equal(res.json.success, false);
        }
      }
    });
  });

  test('overview: roles.review and Super Admin allowed; services.approve-only and others get 403', async () => {
    await withServer(async (server) => {
      for (const who of ['reviewer', 'super']) {
        const res = await call(server, OVERVIEW, as(who));
        assert.equal(res.status, 200, who);
        assert.equal(res.json.success, true);
        assert.equal(res.json.message, 'Provider coverage');
        assert.equal(res.json.data.provider.userPublicId, PA);
        assert.equal(res.json.data.listings.length, 3);
        assert.equal(res.json.data.listings[0].additionalServiceAreas.items[0].createdAt, '2026-12-16T09:00:00.000Z');
      }
      for (const who of ['services', 'other']) {
        const res = await call(server, OVERVIEW, as(who));
        assert.equal(res.status, 403, who);
        assert.equal(res.json.code, 'PERMISSION_DENIED');
        assert.deepEqual(res.json.details, { required: ['roles.review'] });
      }
      assert.deepEqual(currentDb.writes, []);
    });
  });

  test('overview: 404 for an unknown provider, 400 for an invalid id or query', async () => {
    await withServer(async (server) => {
      const missing = await call(server, `/api/admin/providers/${pub(12345)}/coverage`, as('reviewer'));
      assert.equal(missing.status, 404);
      assert.equal(missing.json.code, 'PROVIDER_NOT_FOUND');
      const bad = await call(server, '/api/admin/providers/12/coverage', as('reviewer'));
      assert.equal(bad.status, 400);
      assert.equal(bad.json.code, 'VALIDATION_ERROR');
      assert.equal(bad.json.details[0].field, 'userPublicId');
      const badQuery = await call(server, `${OVERVIEW}?pageSize=500`, as('reviewer'));
      assert.equal(badQuery.status, 400);
      assert.equal(badQuery.json.details[0].field, 'pageSize');
    });
  });

  test('listings filter: services.approve keeps working; roles.review alone is still refused; invalid id is 400', async () => {
    await withServer(async (server) => {
      const ok = await call(server, `${FILTERED}&status=PUBLISHED&sort=createdAt_asc`, as('services'));
      assert.equal(ok.status, 200);
      assert.deepEqual(ok.json.data.items.map((i) => i.id), [13, 14]);
      assert.ok(ok.json.data.items.every((i) => i.provider.userPublicId === PA));

      const denied = await call(server, FILTERED, as('reviewer'));
      assert.equal(denied.status, 403);
      assert.equal(denied.json.code, 'PERMISSION_DENIED');

      const bad = await call(server, '/api/admin/service-listings?providerPublicId=abc', as('services'));
      assert.equal(bad.status, 400);
      assert.equal(bad.json.code, 'VALIDATION_ERROR');
      assert.deepEqual(bad.json.details, [{ field: 'providerPublicId', message: 'Invalid provider ID' }]);

      const unfiltered = await call(server, '/api/admin/service-listings', as('services'));
      assert.equal(unfiltered.json.data.pagination.total, 4);
      assert.deepEqual(currentDb.writes, []);
    });
  });
});
