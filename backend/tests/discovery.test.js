// Phase 6.4: public catalog, provider service areas and the pure discovery
// modules (settings, radius expansion, geo, ranking) plus their validators.
// Database-free: services use MOCKED Prisma clients; route checks are rejected
// (401 / 400) before any database lookup. Nothing here connects to parabandhu_seva.
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-only-jwt-secret-not-used-anywhere-else-0123456789abcdef';

const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');

const settings = require('../src/services/discovery/settings');
const radius = require('../src/services/discovery/radius');
const geo = require('../src/services/discovery/geo');
const ranking = require('../src/services/discovery/ranking');
const catalogService = require('../src/services/catalog.service');
const areaService = require('../src/services/providerServiceArea.service');
const catalogValidators = require('../src/validators/catalog.validators');
const providerValidators = require('../src/validators/provider.validators');
const geoValidators = require('../src/validators/geo');
const errorHandler = require('../src/middleware/errorHandler');

const D = settings.DEFAULT_DISCOVERY_SETTINGS;
const SVC = '22222222-2222-4222-8222-000000000001';
const dec = (v) => ({ toFixed: (n) => Number(v).toFixed(n), toString: () => String(v) });

const rejectsWith = async (promise, statusCode, errorCode) => {
  await assert.rejects(promise, (err) => {
    assert.equal(err.statusCode, statusCode, `statusCode (${err.message})`);
    if (errorCode) assert.equal(err.errorCode, errorCode);
    return true;
  });
};

// ---------------------------------------------------------------------------
describe('Discovery settings (pure)', () => {
  test('defaults are exactly the specified values and are valid', () => {
    assert.deepEqual({ ...D }, {
      initialRadiusKm: 30,
      radiusStepKm: 10,
      maxRadiusKm: 60,
      technicalMaxRadiusKm: 200,
      minResultsBeforeExpand: 1,
      onlineTtlSeconds: 300,
      hideOfflineProviders: false,
      hideBusyProviders: false,
      distanceBandKm: 0,
      distancePrecisionKm: 0.5,
    });
    assert.deepEqual(settings.parseDiscoverySettings({ ...D }), { ...D });
    assert.ok(Object.isFrozen(D));
  });

  test('business can raise maxRadiusKm up to technicalMaxRadiusKm without code changes', () => {
    for (const maxRadiusKm of [100, 150, 200]) {
      assert.equal(settings.parseDiscoverySettings({ ...D, maxRadiusKm }).maxRadiusKm, maxRadiusKm);
    }
  });

  test('two radius ceilings: technicalMaxRadiusKm (setting, default 200) and the fixed system limit (500 km)', () => {
    assert.equal(settings.SYSTEM_RADIUS_LIMIT_KM, 500);
    assert.equal(D.technicalMaxRadiusKm, 200);
    assert.ok(D.maxRadiusKm <= D.technicalMaxRadiusKm && D.technicalMaxRadiusKm <= settings.SYSTEM_RADIUS_LIMIT_KM);
    // The technical maximum may be raised up to - but not beyond - the system limit.
    const atLimit = settings.parseDiscoverySettings({ ...D, technicalMaxRadiusKm: 500, maxRadiusKm: 500 });
    assert.equal(atLimit.technicalMaxRadiusKm, 500);
    assert.throws(() => settings.parseDiscoverySettings({ ...D, technicalMaxRadiusKm: 500.01 }), (e) => e.details.some((d) => d.field === 'technicalMaxRadiusKm'));
    // Maximum search radius can never exceed the (configurable) technical maximum.
    assert.throws(() => settings.parseDiscoverySettings({ ...D, maxRadiusKm: 201 }), (e) => e.details.some((d) => d.field === 'maxRadiusKm' && /technicalMaxRadiusKm/.test(d.message)));
    assert.throws(() => settings.parseDiscoverySettings({ ...D, technicalMaxRadiusKm: 50 }), (e) => e.details.some((d) => d.field === 'maxRadiusKm'));
  });

  test('the admin panel form mirrors the backend system radius limit', () => {
    const fs = require('fs');
    const path = require('path');
    const file = path.resolve(__dirname, '../../admin-panel/src/features/discovery-settings/settings-schema.js');
    const match = /export const SYSTEM_RADIUS_LIMIT_KM = (\d+);/.exec(fs.readFileSync(file, 'utf8'));
    assert.ok(match, 'constant found in the admin panel form schema');
    assert.equal(Number(match[1]), settings.SYSTEM_RADIUS_LIMIT_KM);
  });

  test('rejects inconsistent or out-of-range values with field details', () => {
    const bad = [
      [{ maxRadiusKm: 20 }, 'maxRadiusKm'], // below initial
      [{ maxRadiusKm: 250 }, 'maxRadiusKm'], // above technical max
      [{ initialRadiusKm: 0 }, 'initialRadiusKm'],
      [{ initialRadiusKm: 300, maxRadiusKm: 300 }, 'initialRadiusKm'],
      [{ technicalMaxRadiusKm: 501 }, 'technicalMaxRadiusKm'], // above the code limit
      [{ radiusStepKm: 0 }, 'radiusStepKm'],
      [{ radiusStepKm: 0.5 }, 'radiusStepKm'], // 61 steps > 50
      [{ radiusStepKm: 10.123 }, 'radiusStepKm'], // 3 decimals
      [{ minResultsBeforeExpand: 0 }, 'minResultsBeforeExpand'],
      [{ minResultsBeforeExpand: 1.5 }, 'minResultsBeforeExpand'],
      [{ onlineTtlSeconds: 30 }, 'onlineTtlSeconds'],
      [{ onlineTtlSeconds: 7200 }, 'onlineTtlSeconds'],
      [{ hideOfflineProviders: 'true' }, 'hideOfflineProviders'],
      [{ distanceBandKm: -1 }, 'distanceBandKm'],
      [{ distancePrecisionKm: 0.05 }, 'distancePrecisionKm'],
      [{ initialRadiusKm: '30' }, 'initialRadiusKm'], // strings are not numbers in JSON bodies
      [{ initialRadiusKm: Number.NaN }, 'initialRadiusKm'],
    ];
    for (const [over, field] of bad) {
      assert.throws(
        () => settings.parseDiscoverySettings({ ...D, ...over }),
        (err) => {
          assert.equal(err.statusCode, 400);
          assert.equal(err.errorCode, 'VALIDATION_ERROR');
          assert.ok(err.details.some((d) => d.field === field), `${JSON.stringify(over)} -> ${JSON.stringify(err.details)}`);
          return true;
        },
      );
    }
  });

  test('rejects unknown and missing keys on save', () => {
    assert.throws(() => settings.parseDiscoverySettings({ ...D, extra: 1 }), (e) => e.statusCode === 400);
    const { onlineTtlSeconds, ...missing } = D;
    assert.equal(onlineTtlSeconds, 300);
    assert.throws(() => settings.parseDiscoverySettings(missing), (e) => e.statusCode === 400);
  });

  test('resolve: no row -> defaults; partial -> merged; invalid -> defaults (never throws)', () => {
    assert.deepEqual(settings.resolveDiscoverySettings(null), { settings: { ...D }, source: 'default' });
    assert.deepEqual(settings.resolveDiscoverySettings(undefined).source, 'default');

    const partial = settings.resolveDiscoverySettings({ maxRadiusKm: 100, obsoleteKey: true });
    assert.equal(partial.source, 'stored');
    assert.equal(partial.settings.maxRadiusKm, 100);
    assert.equal(partial.settings.initialRadiusKm, 30);
    assert.equal('obsoleteKey' in partial.settings, false);

    const invalid = settings.resolveDiscoverySettings({ maxRadiusKm: 5 });
    assert.equal(invalid.source, 'default');
    assert.deepEqual(invalid.settings, { ...D });
    assert.ok(invalid.invalid.length > 0);

    for (const v of ['text', 42, [1, 2]]) {
      const r = settings.resolveDiscoverySettings(v);
      assert.equal(r.source, 'default');
      assert.ok(r.invalid);
    }
  });
});

// ---------------------------------------------------------------------------
describe('Radius expansion (pure)', () => {
  test('allowedRadii: defaults give [30, 40, 50, 60]', () => {
    assert.deepEqual(radius.allowedRadii(D), [30, 40, 50, 60]);
  });

  test('allowedRadii: maximum is always last, even off-step; no float drift', () => {
    assert.deepEqual(radius.allowedRadii({ initialRadiusKm: 30, radiusStepKm: 25, maxRadiusKm: 60 }), [30, 55, 60]);
    assert.deepEqual(radius.allowedRadii({ initialRadiusKm: 60, radiusStepKm: 10, maxRadiusKm: 60 }), [60]);
    assert.deepEqual(radius.allowedRadii({ initialRadiusKm: 1, radiusStepKm: 0.1, maxRadiusKm: 1.3 }), [1, 1.1, 1.2, 1.3]);
    assert.deepEqual(radius.allowedRadii({ initialRadiusKm: 30, radiusStepKm: 50, maxRadiusKm: 200 }), [30, 80, 130, 180, 200]);
    // Defensive: a non-positive step never loops forever.
    assert.deepEqual(radius.allowedRadii({ initialRadiusKm: 30, radiusStepKm: 0, maxRadiusKm: 60 }), [30, 60]);
  });

  test('snapRadius: snaps up to an allowed radius and caps at the maximum', () => {
    assert.equal(radius.snapRadius(5, D), 30);
    assert.equal(radius.snapRadius(30, D), 30);
    assert.equal(radius.snapRadius(35, D), 40);
    assert.equal(radius.snapRadius(60, D), 60);
    assert.equal(radius.snapRadius(500, D), 60);
  });

  test('pickAutoRadius: smallest allowed radius with enough results', () => {
    assert.equal(radius.pickAutoRadius([12], D), 30);
    assert.equal(radius.pickAutoRadius([45], D), 50);
    assert.equal(radius.pickAutoRadius([30], D), 30); // boundary is inclusive
    assert.equal(radius.pickAutoRadius([], D), 60); // nothing found: maximum
    const needTwo = { ...D, minResultsBeforeExpand: 2 };
    assert.equal(radius.pickAutoRadius([10, 35], needTwo), 40);
    assert.equal(radius.pickAutoRadius([10], needTwo), 60);
  });

  test('nextRadius and searchMeta', () => {
    assert.equal(radius.nextRadius(30, D), 40);
    assert.equal(radius.nextRadius(55, D), 60);
    assert.equal(radius.nextRadius(60, D), null);
    assert.deepEqual(radius.searchMeta(40, D, 30), {
      radiusKm: 40,
      minDistanceKm: 30,
      initialRadiusKm: 30,
      maxRadiusKm: 60,
      nextRadiusKm: 50,
      expanded: true,
      allowedRadiiKm: [30, 40, 50, 60],
    });
    assert.equal(radius.searchMeta(30, D).expanded, false);
    assert.equal(radius.searchMeta(30, D).minDistanceKm, 0);
  });
});

// ---------------------------------------------------------------------------
describe('Geo helpers (pure)', () => {
  test('haversine matches MariaDB ST_Distance_Sphere sample (5.2908 km)', () => {
    // Value measured on the project's MariaDB 10.4.32 during the Phase 6.4 audit.
    const d = geo.haversineKm(22.57, 88.36, 22.6, 88.4);
    assert.ok(Math.abs(d - 5.2908) < 0.01, `got ${d}`);
    assert.equal(geo.haversineKm(22.57, 88.36, 22.57, 88.36), 0);
  });

  test('boundingBox contains every point on the circle', () => {
    const lat = 22.57;
    const lng = 88.36;
    const r = 60;
    const box = geo.boundingBox(lat, lng, r);
    for (let deg = 0; deg < 360; deg += 15) {
      // Point at distance r on bearing `deg` (spherical destination formula).
      const b = (deg * Math.PI) / 180;
      const dr = r / geo.EARTH_RADIUS_KM;
      const p1 = (lat * Math.PI) / 180;
      const l1 = (lng * Math.PI) / 180;
      const p2 = Math.asin(Math.sin(p1) * Math.cos(dr) + Math.cos(p1) * Math.sin(dr) * Math.cos(b));
      const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(dr) * Math.cos(p1), Math.cos(dr) - Math.sin(p1) * Math.sin(p2));
      const pLat = (p2 * 180) / Math.PI;
      const pLng = (l2 * 180) / Math.PI;
      assert.ok(pLat >= box.minLat && pLat <= box.maxLat, `lat at ${deg}`);
      assert.ok(pLng >= box.minLng && pLng <= box.maxLng, `lng at ${deg}`);
    }
  });

  test('boundingBox leaves longitude unbounded near poles and the antimeridian', () => {
    assert.deepEqual([geo.boundingBox(89.9, 10, 50).minLng, geo.boundingBox(89.9, 10, 50).maxLng], [-180, 180]);
    const wrap = geo.boundingBox(10, 179.9, 50);
    assert.deepEqual([wrap.minLng, wrap.maxLng], [-180, 180]);
    const south = geo.boundingBox(-89.99, 0, 10);
    assert.equal(south.minLat, -90);
  });

  test('roundDistanceKm rounds to the precision and never shows 0', () => {
    assert.equal(geo.roundDistanceKm(0.01, 0.5), 0.5);
    assert.equal(geo.roundDistanceKm(5.2908, 0.5), 5.5);
    assert.equal(geo.roundDistanceKm(5.2, 0.5), 5);
    assert.equal(geo.roundDistanceKm(5.2908, 1), 5);
    assert.equal(geo.roundDistanceKm(0.34, 0.1), 0.3);
  });
});

// ---------------------------------------------------------------------------
describe('Availability and ranking (pure)', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  const ago = (s) => new Date(now.getTime() - s * 1000);

  test('deriveAvailability: no row / offline / stale -> OFFLINE; else stored status', () => {
    assert.equal(ranking.deriveAvailability(null, now, 300).status, 'OFFLINE');
    assert.equal(ranking.deriveAvailability({ isOnline: false, availabilityStatus: 'AVAILABLE', lastSeenAt: ago(5) }, now, 300).status, 'OFFLINE');
    assert.equal(ranking.deriveAvailability({ isOnline: true, availabilityStatus: 'AVAILABLE', lastSeenAt: null }, now, 300).status, 'OFFLINE');
    assert.equal(ranking.deriveAvailability({ isOnline: true, availabilityStatus: 'AVAILABLE', lastSeenAt: ago(301) }, now, 300).status, 'OFFLINE');
    assert.deepEqual(ranking.deriveAvailability({ isOnline: true, availabilityStatus: 'AVAILABLE', lastSeenAt: ago(300) }, now, 300), {
      online: true,
      status: 'AVAILABLE',
    });
    assert.equal(ranking.deriveAvailability({ isOnline: true, availabilityStatus: 'BUSY', lastSeenAt: ago(10) }, now, 300).status, 'BUSY');
    assert.equal(ranking.deriveAvailability({ isOnline: true, availabilityStatus: 'BUSY', lastSeenAt: 'not a date' }, now, 300).status, 'OFFLINE');
  });

  const item = (listingId, over = {}) => ({
    listingId,
    distanceKm: 5,
    availabilityStatus: 'AVAILABLE',
    pricingModel: 'FIXED',
    basePrice: dec('500'),
    ratingAverage: dec('4.5'),
    ratingCount: 10,
    experienceYears: 3,
    ...over,
  });
  const ids = (list) => list.map((i) => i.listingId);

  test('DISTANCE: nearest first, then AVAILABLE > BUSY > OFFLINE, then id', () => {
    const list = [
      item(1, { distanceKm: 8 }),
      item(2, { distanceKm: 3, availabilityStatus: 'OFFLINE' }),
      item(3, { distanceKm: 3, availabilityStatus: 'BUSY' }),
      item(4, { distanceKm: 3 }),
      item(5, { distanceKm: 3 }),
    ];
    assert.deepEqual(ids(ranking.sortResults(list, 'DISTANCE')), [4, 5, 3, 2, 1]);
  });

  test('DISTANCE with distanceBandKm: availability wins inside a band', () => {
    const list = [item(1, { distanceKm: 1.2, availabilityStatus: 'OFFLINE' }), item(2, { distanceKm: 1.9 }), item(3, { distanceKm: 2.1 })];
    assert.deepEqual(ids(ranking.sortResults(list, 'DISTANCE', { distanceBandKm: 2 })), [2, 1, 3]);
    assert.deepEqual(ids(ranking.sortResults(list, 'DISTANCE', { distanceBandKm: 0 })), [1, 2, 3]);
  });

  test('PRICE: FREE = 0, QUOTE always after numeric prices', () => {
    const list = [
      item(1, { pricingModel: 'QUOTE', basePrice: null }),
      item(2, { basePrice: dec('300') }),
      item(3, { pricingModel: 'FREE', basePrice: null }),
      item(4, { pricingModel: 'HOURLY', basePrice: dec('800') }),
    ];
    assert.deepEqual(ids(ranking.sortResults(list, 'PRICE_LOW_TO_HIGH')), [3, 2, 4, 1]);
    assert.deepEqual(ids(ranking.sortResults(list, 'PRICE_HIGH_TO_LOW')), [4, 2, 3, 1]);
    assert.equal(ranking.priceKey('FIXED', null), null);
  });

  test('RATING: rated first (higher average, then more ratings), unrated last', () => {
    const list = [
      item(1, { ratingCount: 0, ratingAverage: dec('0') }),
      item(2, { ratingAverage: dec('4.2'), ratingCount: 50 }),
      item(3, { ratingAverage: dec('4.8'), ratingCount: 5 }),
      item(4, { ratingAverage: dec('4.8'), ratingCount: 9 }),
    ];
    assert.deepEqual(ids(ranking.sortResults(list, 'RATING')), [4, 3, 2, 1]);
  });

  test('EXPERIENCE: most years first, ties by distance', () => {
    const list = [item(1, { experienceYears: 2 }), item(2, { experienceYears: 10, distanceKm: 9 }), item(3, { experienceYears: 10, distanceKm: 4 }), item(4, { experienceYears: null })];
    assert.deepEqual(ids(ranking.sortResults(list, 'EXPERIENCE')), [3, 2, 1, 4]);
  });

  test('BigInt listing ids sort without errors; input array is not mutated', () => {
    const list = [item(9n), item(3n), item(12n)];
    assert.deepEqual(ids(ranking.sortResults(list, 'DISTANCE')), [3n, 9n, 12n]);
    assert.deepEqual(ids(list), [9n, 3n, 12n]);
  });
});

// ---------------------------------------------------------------------------
describe('Validators', () => {
  test('coordinates: range, decimals, coercion only where asked', () => {
    const lat = geoValidators.latitude();
    assert.equal(lat.safeParse(22.5726).success, true);
    assert.equal(lat.safeParse(90.1).success, false);
    assert.equal(lat.safeParse(22.12345678).success, false); // 8 decimals
    assert.equal(lat.safeParse('22.5').success, false); // JSON body: numbers only
    const qLat = geoValidators.latitude({ coerce: true });
    assert.equal(qLat.parse('22.5'), 22.5);
    assert.equal(qLat.safeParse('').success, false); // blank must not become 0
    assert.equal(qLat.safeParse('abc').success, false);
    assert.equal(geoValidators.hasAtMostDecimals(1e-8, 7), false);
    assert.equal(geoValidators.isNullIsland(0, 0), true);
  });

  const dq = (query) => catalogValidators.discoveryQuery.safeParse(query);
  const issueFields = (r) => r.error.issues.map((i) => i.path.join('.'));

  test('discovery query: lat+lng OR addressId, defaults applied', () => {
    const byCoords = dq({ lat: '22.57', lng: '88.36' });
    assert.equal(byCoords.success, true);
    assert.deepEqual(byCoords.data, { lat: 22.57, lng: 88.36, sort: 'DISTANCE', page: 1, pageSize: 20 });
    const byAddress = dq({ addressId: '4', sort: 'RATING', radiusKm: '45', minDistanceKm: '40', page: '2', pageSize: '50' });
    assert.equal(byAddress.success, true);
    assert.deepEqual(byAddress.data, { addressId: 4, sort: 'RATING', radiusKm: 45, minDistanceKm: 40, page: 2, pageSize: 50 });
  });

  test('discovery query: rejects missing, partial and conflicting locations', () => {
    assert.deepEqual(issueFields(dq({})), ['lat']);
    assert.deepEqual(issueFields(dq({ lat: '22.5' })), ['lng']);
    assert.deepEqual(issueFields(dq({ lng: '88.3' })), ['lat']);
    assert.deepEqual(issueFields(dq({ lat: '22.5', lng: '88.3', addressId: '1' })), ['addressId']);
    assert.deepEqual(issueFields(dq({ lat: '0', lng: '0' })), ['lat']);
  });

  test('discovery query: rejects bad values and unknown keys', () => {
    const base = { lat: '22.57', lng: '88.36' };
    for (const extra of [
      { pageSize: '51' },
      { page: '0' },
      { sort: 'NEWEST' },
      { radiusKm: '0' },
      { radiusKm: '-5' },
      { radiusKm: '501' },
      { radiusKm: '10.123' },
      { radiusKm: '' },
      { minDistanceKm: '10' }, // needs radiusKm
      { radiusKm: '30', minDistanceKm: '30' }, // must be smaller
      { lat: '91' },
      { addressIdx: '1' },
      { providerId: '1' },
    ]) {
      assert.equal(dq({ ...base, ...extra }).success, false, JSON.stringify(extra));
    }
    assert.equal(dq({ ...base, radiusKm: '40', minDistanceKm: '0' }).success, true);
  });

  test('catalog list query: page size capped at 50, unknown keys rejected', () => {
    assert.equal(catalogValidators.catalogListQuery.safeParse({ pageSize: '50' }).success, true);
    assert.equal(catalogValidators.catalogListQuery.safeParse({ pageSize: '51' }).success, false);
    assert.equal(catalogValidators.catalogListQuery.safeParse({ status: 'DRAFT' }).success, false);
    assert.equal(catalogValidators.catalogServiceParams.safeParse({ publicId: 'nope' }).success, false);
  });

  test('service area bodies', () => {
    const ok = { label: 'Home', city: 'Kolkata', postalCode: '700001', latitude: 22.5726, longitude: 88.3639, radiusKm: 15 };
    assert.equal(providerValidators.createServiceAreaBody.safeParse(ok).success, true);
    for (const over of [
      { radiusKm: 0 },
      { radiusKm: 201 },
      { radiusKm: 10.555 },
      { latitude: 95 },
      { longitude: '88.3' },
      { postalCode: '#1' },
      { providerId: 3 },
    ]) {
      assert.equal(providerValidators.createServiceAreaBody.safeParse({ ...ok, ...over }).success, false, JSON.stringify(over));
    }
    const { latitude, ...noLat } = ok;
    assert.equal(latitude, 22.5726);
    assert.equal(providerValidators.createServiceAreaBody.safeParse(noLat).success, false);
    assert.equal(providerValidators.updateServiceAreaBody.safeParse({}).success, false);
    assert.equal(providerValidators.updateServiceAreaBody.safeParse({ radiusKm: 20 }).success, true);
    assert.equal(providerValidators.serviceAreaParams.safeParse({ areaId: 'abc' }).success, false);
  });
});

// ---------------------------------------------------------------------------
describe('Public catalog service (mocked Prisma)', () => {
  const serviceRow = {
    id: 7n,
    publicId: SVC,
    name: 'AC Repair',
    slug: 'ac-repair',
    description: null,
    imageUrl: null,
    category: { id: 2n, name: 'AC Repair', slug: 'ac-repair' },
  };

  const makePrisma = ({ services = [serviceRow], categories = [] } = {}) => {
    const calls = { findMany: [], count: [], findFirst: [], categories: [] };
    return {
      calls,
      category: {
        findMany: async (args) => {
          calls.categories.push(args);
          return categories;
        },
      },
      serviceCatalog: {
        findMany: async (args) => {
          calls.findMany.push(args);
          return services;
        },
        count: async (args) => {
          calls.count.push(args);
          return services.length;
        },
        findFirst: async (args) => {
          calls.findFirst.push(args);
          return services.find((s) => s.publicId === args.where.publicId) || null;
        },
      },
    };
  };

  test('listCategories: only active SERVICE categories, published-service counts', async () => {
    const prisma = makePrisma({ categories: [{ id: 2n, parentId: null, name: 'AC Repair', slug: 'ac-repair', description: null, icon: 'ac-repair', sortOrder: 0, _count: { serviceCatalogs: 1 } }] });
    const out = await catalogService.listCategories({ prisma });
    assert.deepEqual(out.items, [{ id: 2, parentId: null, name: 'AC Repair', slug: 'ac-repair', description: null, icon: 'ac-repair', sortOrder: 0, serviceCount: 1 }]);
    const args = prisma.calls.categories[0];
    assert.deepEqual(args.where, { categoryType: 'SERVICE', isActive: true });
    assert.deepEqual(args.select._count.select.serviceCatalogs.where, { status: 'ACTIVE', isPublished: true });
  });

  test('listServices: discoverable filter, search, category, pagination; no price or internal id', async () => {
    const prisma = makePrisma();
    const out = await catalogService.listServices({ q: 'ac', categoryId: 2, page: 2, pageSize: 5 }, { prisma });
    const args = prisma.calls.findMany[0];
    assert.equal(args.where.status, 'ACTIVE');
    assert.equal(args.where.isPublished, true);
    assert.deepEqual(args.where.category, { isActive: true, categoryType: 'SERVICE' });
    assert.equal(args.where.categoryId, 2n);
    assert.deepEqual(args.where.OR.at(-1), { category: { name: { contains: 'ac' } } });
    assert.equal(args.skip, 5);
    assert.equal(args.take, 5);
    assert.equal(args.select.price, undefined);
    assert.equal(args.select.id, undefined);
    assert.deepEqual(out.pagination, { page: 2, pageSize: 5, total: 1 });
    const [dto] = out.items;
    assert.deepEqual(Object.keys(dto).sort(), [
      'additionalCharges',
      'category',
      'description',
      'excludedServices',
      'imageUrl',
      'includedServices',
      'isPublished',
      'name',
      'pricingType',
      'publicId',
      'serviceInstructions',
      'slug',
      'status',
      'termsAndConditions',
    ]);
    assert.equal(dto.category.id, 2);
    // Search text does not change the discoverable filter.
    assert.deepEqual(prisma.calls.count[0].where, args.where);
  });

  test('getService: discoverable only; anything else is 404', async () => {
    const prisma = makePrisma();
    const dto = await catalogService.getService(SVC, { prisma });
    assert.equal(dto.publicId, SVC);
    assert.equal('id' in dto, false);
    assert.equal(prisma.calls.findFirst[0].where.status, 'ACTIVE');
    assert.equal(prisma.calls.findFirst[0].where.isPublished, true);
    await rejectsWith(catalogService.getService('33333333-3333-4333-8333-000000000000', { prisma }), 404, 'SERVICE_NOT_FOUND');
  });
});

// ---------------------------------------------------------------------------
describe('Provider service areas (mocked Prisma)', () => {
  // Provider A: user 50 -> profile 5. Provider B: user 60 -> profile 6.
  const makePrisma = (areas = []) => {
    const store = areas.map((a) => ({ ...a }));
    let nextId = 100n;
    const match = (row, where) =>
      Object.entries(where).every(([k, v]) => {
        if (k === 'NOT') return !match(row, v);
        return row[k] === v;
      });
    const serviceArea = {
      findMany: async ({ where }) => store.filter((r) => match(r, where)),
      findFirst: async ({ where }) => store.find((r) => match(r, where)) || null,
      create: async ({ data }) => {
        const row = { id: nextId++, ...data, latitude: dec(data.latitude), longitude: dec(data.longitude), radiusKm: dec(data.radiusKm) };
        store.push(row);
        return row;
      },
      updateMany: async ({ where, data }) => {
        const rows = store.filter((r) => match(r, where));
        for (const r of rows) {
          for (const [k, v] of Object.entries(data)) r[k] = ['latitude', 'longitude', 'radiusKm'].includes(k) ? dec(v) : v;
        }
        return { count: rows.length };
      },
      deleteMany: async ({ where }) => {
        const before = store.length;
        for (let i = store.length - 1; i >= 0; i -= 1) if (match(store[i], where)) store.splice(i, 1);
        return { count: before - store.length };
      },
    };
    const prisma = {
      store,
      providerProfile: {
        findUnique: async ({ where }) => ({ 50: { id: 5n, verificationStatus: 'APPROVED' }, 60: { id: 6n, verificationStatus: 'APPROVED' } })[String(where.userId)] || null,
      },
      serviceArea,
      // No provider_coverage settings row: the defaults apply (Phase 6.9).
      platformSetting: { findUnique: async () => null },
      $transaction: async (fn) => fn({ serviceArea }),
    };
    return prisma;
  };
  // Provider-wide (legacy) areas have service_catalog_id NULL (Phase 6.9 column).
  const area = (id, providerId, lat = 22.57, lng = 88.36, r = 10, serviceCatalogId = null) => ({
    id,
    providerId,
    serviceCatalogId,
    label: null,
    city: null,
    postalCode: null,
    latitude: dec(lat),
    longitude: dec(lng),
    radiusKm: dec(r),
  });
  const body = { label: 'Home', city: 'Kolkata', postalCode: '700001', latitude: 22.5726, longitude: 88.3639, radiusKm: 15 };

  test('list returns only the caller\'s areas as numbers', async () => {
    const prisma = makePrisma([area(1n, 5n), area(2n, 6n)]);
    const out = await areaService.list({ userId: 50n }, { prisma });
    assert.deepEqual(out, { items: [{ id: 1, label: null, city: null, postalCode: null, latitude: 22.57, longitude: 88.36, radiusKm: 10 }], limit: 20 });
  });

  test('create: stores under the caller; rejects duplicate circle, null island, limit', async () => {
    const prisma = makePrisma([area(1n, 6n, 22.5726, 88.3639, 15)]); // same circle, other provider: allowed
    const created = await areaService.create({ userId: 50n, data: body }, { prisma });
    assert.equal(created.radiusKm, 15);
    assert.equal(prisma.store.find((r) => r.id === BigInt(created.id)).providerId, 5n);
    await rejectsWith(areaService.create({ userId: 50n, data: body }, { prisma }), 409, 'SERVICE_AREA_DUPLICATE');
    await rejectsWith(areaService.create({ userId: 50n, data: { ...body, latitude: 0, longitude: 0 } }, { prisma }), 400, 'VALIDATION_ERROR');

    const full = makePrisma(Array.from({ length: 20 }, (_, i) => area(BigInt(i + 1), 5n, 22 + i / 100)));
    await rejectsWith(areaService.create({ userId: 50n, data: body }, { prisma: full }), 409, 'SERVICE_AREA_LIMIT');
  });

  test('a user without a provider profile is refused', async () => {
    await rejectsWith(areaService.list({ userId: 70n }, { prisma: makePrisma() }), 403, 'PROVIDER_PROFILE_REQUIRED');
  });

  test('update: owner only, merges fields, duplicate check excludes itself', async () => {
    const prisma = makePrisma([area(1n, 5n, 22.57, 88.36, 10), area(2n, 5n, 22.6, 88.4, 10), area(3n, 6n)]);
    const same = await areaService.update({ userId: 50n, areaId: 1, data: { radiusKm: 10, label: 'Office' } }, { prisma });
    assert.deepEqual([same.label, same.radiusKm, same.latitude], ['Office', 10, 22.57]);
    await rejectsWith(areaService.update({ userId: 50n, areaId: 1, data: { latitude: 22.6, longitude: 88.4 } }, { prisma }), 409, 'SERVICE_AREA_DUPLICATE');
    await rejectsWith(areaService.update({ userId: 50n, areaId: 3, data: { radiusKm: 5 } }, { prisma }), 404, 'SERVICE_AREA_NOT_FOUND');
    await rejectsWith(areaService.update({ userId: 50n, areaId: 1, data: { latitude: 0, longitude: 0 } }, { prisma }), 400);
    assert.equal(Number(prisma.store.find((r) => r.id === 3n).radiusKm.toString()), 10); // other provider untouched
  });

  test('remove: owner only', async () => {
    const prisma = makePrisma([area(1n, 5n), area(3n, 6n)]);
    await rejectsWith(areaService.remove({ userId: 50n, areaId: 3 }, { prisma }), 404, 'SERVICE_AREA_NOT_FOUND');
    assert.deepEqual(await areaService.remove({ userId: 50n, areaId: 1 }, { prisma }), { id: 1, deleted: true });
    assert.deepEqual(prisma.store.map((r) => r.id), [3n]);
    await rejectsWith(areaService.remove({ userId: 50n, areaId: 1 }, { prisma }), 404);
  });

  test('Phase 6.9: this legacy API never lists, counts, changes or deletes service-specific areas', async () => {
    // Area 9 belongs to provider 5 but to catalog service 7 (an Additional Service Area).
    const prisma = makePrisma([area(1n, 5n), area(9n, 5n, 22.6, 88.4, 5, 7n)]);
    assert.deepEqual((await areaService.list({ userId: 50n }, { prisma })).items.map((a) => a.id), [1]);
    await rejectsWith(areaService.update({ userId: 50n, areaId: 9, data: { radiusKm: 6 } }, { prisma }), 404, 'SERVICE_AREA_NOT_FOUND');
    await rejectsWith(areaService.remove({ userId: 50n, areaId: 9 }, { prisma }), 404, 'SERVICE_AREA_NOT_FOUND');
    // Same circle as the service-specific area: allowed (not a duplicate of a provider-wide area).
    const created = await areaService.create({ userId: 50n, data: { latitude: 22.6, longitude: 88.4, radiusKm: 5 } }, { prisma });
    assert.equal(prisma.store.find((r) => r.id === BigInt(created.id)).serviceCatalogId, null);
    assert.equal(Number(prisma.store.find((r) => r.id === 9n).radiusKm.toString()), 5);
  });

  test('Phase 6.9: legacy area changes follow the Admin coverage switch and maximum radius', async () => {
    const closed = { defaultRadiusKm: 10, maxRadiusKm: 20, maxAreasPerListing: 5, allowProviderCoverageUpdatesAfterApproval: false };
    const prisma = makePrisma([area(1n, 5n)]);
    await rejectsWith(areaService.create({ userId: 50n, data: body }, { prisma, coverageSettings: closed }), 403, 'COVERAGE_UPDATES_DISABLED');
    await rejectsWith(areaService.update({ userId: 50n, areaId: 1, data: { label: 'x' } }, { prisma, coverageSettings: closed }), 403, 'COVERAGE_UPDATES_DISABLED');
    await rejectsWith(areaService.remove({ userId: 50n, areaId: 1 }, { prisma, coverageSettings: closed }), 403, 'COVERAGE_UPDATES_DISABLED');
    const open = { ...closed, allowProviderCoverageUpdatesAfterApproval: true };
    await rejectsWith(areaService.create({ userId: 50n, data: { ...body, radiusKm: 25 } }, { prisma, coverageSettings: open }), 400, 'COVERAGE_RADIUS_ABOVE_MAXIMUM');
    // An unchanged radius above a later-lowered maximum is kept: other fields can still change.
    const wide = makePrisma([area(1n, 5n, 22.57, 88.36, 30)]);
    const kept = await areaService.update({ userId: 50n, areaId: 1, data: { label: 'Office' } }, { prisma: wide, coverageSettings: open });
    assert.equal(kept.radiusKm, 30);
    assert.equal(kept.label, 'Office');
  });
});

// ---------------------------------------------------------------------------
describe('Discovery settings store (mocked Prisma)', () => {
  const settingsStore = require('../src/services/discovery/settingsStore');

  const makePrisma = (initial = null) => {
    let row = initial;
    const calls = { findUnique: 0, upsert: [] };
    return {
      calls,
      get row() {
        return row;
      },
      platformSetting: {
        findUnique: async ({ where }) => {
          calls.findUnique += 1;
          assert.equal(where.settingKey, 'discovery');
          return row ? { ...row, updatedAt: new Date('2026-12-14T12:00:00Z'), updatedByAdmin: { user: { fullName: 'Super Admin' } } } : null;
        },
        upsert: async (args) => {
          calls.upsert.push(args);
          row = { settingValue: row ? args.update.settingValue : args.create.settingValue };
          return row;
        },
      },
    };
  };

  test('no row: defaults, cached for 60 s, cache can be cleared', async () => {
    settingsStore.clearDiscoverySettingsCache();
    const prisma = makePrisma();
    let t = 1000;
    const deps = { prisma, now: () => t };
    assert.deepEqual(await settingsStore.getDiscoverySettings(deps), { settings: { ...D }, source: 'default' });
    await settingsStore.getDiscoverySettings(deps);
    assert.equal(prisma.calls.findUnique, 1, 'second read served from cache');
    t += settingsStore.CACHE_TTL_MS + 1;
    await settingsStore.getDiscoverySettings(deps);
    assert.equal(prisma.calls.findUnique, 2, 'expired cache reads again');
    settingsStore.clearDiscoverySettingsCache();
    await settingsStore.getDiscoverySettings(deps);
    assert.equal(prisma.calls.findUnique, 3);
    settingsStore.clearDiscoverySettingsCache();
  });

  test('stored invalid JSON or invalid values fall back to defaults and are reported', async () => {
    const original = console.error;
    console.error = () => {};
    try {
      for (const settingValue of ['{not json', JSON.stringify({ maxRadiusKm: 5 })]) {
        const view = await settingsStore.getAdminView({ admin: { isSuperAdmin: false } }, { prisma: makePrisma({ settingValue }) });
        assert.equal(view.source, 'default');
        assert.deepEqual(view.settings, { ...D });
        assert.ok(view.invalidStoredValue.length > 0);
        assert.equal(view.canEdit, false);
        const runtime = await settingsStore.getDiscoverySettings({ prisma: makePrisma({ settingValue }), noCache: true });
        assert.deepEqual(runtime.settings, { ...D });
      }
    } finally {
      console.error = original;
    }
  });

  test('admin view: defaults, radius preview, limits, last editor', async () => {
    const view = await settingsStore.getAdminView(
      { admin: { isSuperAdmin: true } },
      { prisma: makePrisma({ settingValue: JSON.stringify({ ...D, maxRadiusKm: 100 }) }) },
    );
    assert.equal(view.source, 'stored');
    assert.equal(view.settings.maxRadiusKm, 100);
    assert.deepEqual(view.allowedRadiiKm, [30, 40, 50, 60, 70, 80, 90, 100]);
    assert.deepEqual(view.limits, { systemRadiusLimitKm: 500, maxRadiusSteps: 50 });
    assert.deepEqual(view.updatedBy, { fullName: 'Super Admin' });
    assert.equal(view.canEdit, true);
    assert.equal(view.invalidStoredValue, null);
  });

  test('update: validates, upserts JSON, audits changed keys, clears the cache', async () => {
    const prisma = makePrisma();
    const audits = [];
    const audit = async (e) => audits.push(e);
    settingsStore.clearDiscoverySettingsCache();
    await settingsStore.getDiscoverySettings({ prisma }); // warm the cache with defaults

    await rejectsWith(
      settingsStore.updateDiscoverySettings({ admin: { adminUserId: 1, isSuperAdmin: true }, data: { ...D, maxRadiusKm: 10 } }, { prisma, audit }),
      400,
      'VALIDATION_ERROR',
    );
    assert.equal(prisma.calls.upsert.length, 0);
    assert.equal(audits.length, 0);

    const out = await settingsStore.updateDiscoverySettings(
      { admin: { adminUserId: 1, isSuperAdmin: true }, data: { ...D, maxRadiusKm: 100, hideBusyProviders: true } },
      { prisma, audit },
    );
    assert.deepEqual(out.changed, ['maxRadiusKm', 'hideBusyProviders']);
    const up = prisma.calls.upsert[0];
    assert.equal(up.where.settingKey, 'discovery');
    assert.equal(up.create.updatedByAdminId, 1n);
    assert.equal(JSON.parse(up.create.settingValue).maxRadiusKm, 100);
    assert.equal(audits[0].action, 'DISCOVERY_SETTINGS_UPDATED');
    assert.deepEqual(audits[0].metadata.before, { maxRadiusKm: 60, hideBusyProviders: false });
    assert.deepEqual(audits[0].metadata.after, { maxRadiusKm: 100, hideBusyProviders: true });

    const runtime = await settingsStore.getDiscoverySettings({ prisma });
    assert.equal(runtime.settings.maxRadiusKm, 100, 'cache was invalidated by the save');
    settingsStore.clearDiscoverySettingsCache();
  });
});

// ---------------------------------------------------------------------------
describe('Provider availability (mocked Prisma)', () => {
  const availability = require('../src/services/providerAvailability.service');
  const NOW = new Date('2026-12-14T12:00:00Z');

  const makePrisma = (initial = null) => {
    let row = initial ? { providerId: 5n, ...initial } : null;
    const calls = { upsert: [], updateMany: [] };
    const pick = (r) => (r ? { isOnline: r.isOnline, availabilityStatus: r.availabilityStatus, lastSeenAt: r.lastSeenAt } : null);
    return {
      calls,
      providerProfile: { findUnique: async ({ where }) => (where.userId === 50n ? { id: 5n, verificationStatus: 'APPROVED' } : null) },
      providerAvailability: {
        findUnique: async ({ where }) => (row && where.providerId === row.providerId ? pick(row) : null),
        upsert: async (args) => {
          calls.upsert.push(args);
          row = row ? { ...row, ...args.update } : { ...args.create };
          return pick(row);
        },
        updateMany: async (args) => {
          calls.updateMany.push(args);
          if (row && row.providerId === args.where.providerId && row.isOnline === args.where.isOnline) {
            row = { ...row, ...args.data };
            return { count: 1 };
          }
          return { count: 0 };
        },
      },
    };
  };
  const deps = (prisma, ttl = 300) => ({ prisma, now: () => NOW, getSettings: async () => ({ settings: { ...D, onlineTtlSeconds: ttl } }) });

  test('no row: OFFLINE, default AVAILABLE, heartbeat interval from TTL', async () => {
    const state = await availability.get({ userId: 50n }, deps(makePrisma()));
    assert.deepEqual(state, {
      isOnline: false,
      availabilityStatus: 'AVAILABLE',
      effectiveStatus: 'OFFLINE',
      lastSeenAt: null,
      onlineTtlSeconds: 300,
      heartbeatIntervalSeconds: 120,
    });
    assert.equal(availability.heartbeatInterval(60), 30);
    assert.equal(availability.heartbeatInterval(100), 50);
  });

  test('going online creates the row with last_seen_at = server time; BUSY is kept', async () => {
    const prisma = makePrisma();
    const online = await availability.update({ userId: 50n, data: { isOnline: true } }, deps(prisma));
    assert.equal(online.effectiveStatus, 'AVAILABLE');
    assert.equal(prisma.calls.upsert[0].create.providerId, 5n);
    assert.equal(prisma.calls.upsert[0].create.lastSeenAt, NOW);
    const busy = await availability.update({ userId: 50n, data: { availabilityStatus: 'BUSY' } }, deps(prisma));
    assert.deepEqual([busy.isOnline, busy.availabilityStatus, busy.effectiveStatus], [true, 'BUSY', 'BUSY']);
    const off = await availability.update({ userId: 50n, data: { isOnline: false } }, deps(prisma));
    assert.equal(off.effectiveStatus, 'OFFLINE');
    assert.equal(off.availabilityStatus, 'BUSY', 'status is remembered for next time');
  });

  test('stale heartbeat -> OFFLINE; heartbeat revives an online provider', async () => {
    const prisma = makePrisma({ isOnline: true, availabilityStatus: 'AVAILABLE', lastSeenAt: new Date(NOW.getTime() - 301000) });
    assert.equal((await availability.get({ userId: 50n }, deps(prisma))).effectiveStatus, 'OFFLINE');
    const hb = await availability.heartbeat({ userId: 50n }, deps(prisma));
    assert.equal(hb.accepted, true);
    assert.equal(hb.effectiveStatus, 'AVAILABLE');
    assert.equal(prisma.calls.updateMany[0].data.lastSeenAt, NOW);
  });

  test('heartbeat never switches an offline provider on and writes nothing', async () => {
    for (const prisma of [makePrisma(), makePrisma({ isOnline: false, availabilityStatus: 'AVAILABLE', lastSeenAt: NOW })]) {
      const hb = await availability.heartbeat({ userId: 50n }, deps(prisma));
      assert.equal(hb.accepted, false);
      assert.equal(hb.effectiveStatus, 'OFFLINE');
      assert.equal(prisma.calls.upsert.length, 0);
    }
  });

  test('a user without a provider profile is refused', async () => {
    await rejectsWith(availability.get({ userId: 70n }, deps(makePrisma())), 403, 'PROVIDER_PROFILE_REQUIRED');
  });

  test('availability body validation', () => {
    const v = providerValidators.availabilityBody;
    assert.equal(v.safeParse({ isOnline: true }).success, true);
    assert.equal(v.safeParse({ availabilityStatus: 'BUSY' }).success, true);
    assert.equal(v.safeParse({}).success, false);
    assert.equal(v.safeParse({ availabilityStatus: 'OFFLINE' }).success, false);
    assert.equal(v.safeParse({ isOnline: 'true' }).success, false);
    assert.equal(v.safeParse({ isOnline: true, lastSeenAt: '2026-01-01' }).success, false);
    assert.equal(providerValidators.emptyBody.safeParse({ x: 1 }).success, false);
  });
});

// ---------------------------------------------------------------------------
describe('Provider discovery (mocked Prisma)', () => {
  const discovery = require('../src/services/discovery.service');
  const { buildCandidatesSql, MAX_CANDIDATES } = require('../src/services/discovery/query');
  const NOW = new Date('2026-12-14T12:00:00Z');
  const fresh = new Date(NOW.getTime() - 30000);

  const service = {
    id: 7n,
    publicId: SVC,
    name: 'AC Repair',
    slug: 'ac-repair',
    description: null,
    imageUrl: null,
    category: { id: 2n, name: 'AC Repair', slug: 'ac-repair' },
  };
  const detail = (id, over = {}) => ({
    id,
    status: 'PUBLISHED',
    title: `Listing ${id}`,
    slug: `listing-${id}`,
    description: 'x'.repeat(400),
    pricingModel: 'FIXED',
    basePrice: dec('500'),
    currency: 'INR',
    provider: {
      headline: 'Expert',
      experienceYears: 3,
      averageRating: dec('4.5'),
      ratingCount: 4,
      availability: { isOnline: true, availabilityStatus: 'AVAILABLE', lastSeenAt: fresh },
      user: { publicId: `11111111-1111-4111-8111-00000000000${id}`, fullName: `Provider ${id}`, avatarUrl: null },
    },
    ...over,
  });

  // candidates: [{ id, km, detail? }]
  const makePrisma = ({ candidates = [], addresses = {}, svc = service } = {}) => {
    const calls = { raw: [], findMany: [] };
    const details = new Map(candidates.map((c) => [c.id, 'detail' in c ? c.detail : detail(c.id)]));
    return {
      calls,
      serviceCatalog: { findFirst: async ({ where }) => (svc && where.publicId === svc.publicId && where.status === 'ACTIVE' ? svc : null) },
      userAddress: {
        findFirst: async ({ where }) => {
          const a = addresses[String(where.id)];
          return a && a.userId === where.userId ? a : null;
        },
      },
      $queryRaw: async (sql) => {
        calls.raw.push(sql);
        return candidates.map((c) => ({ listing_id: c.id, distance_m: c.km * 1000, area_id: null }));
      },
      serviceListing: {
        findMany: async (args) => {
          calls.findMany.push(args);
          return args.where.id.in.map((id) => details.get(id)).filter(Boolean);
        },
      },
    };
  };
  const run = (prisma, query, settingsOver = {}, userId = 99n) =>
    discovery.findProviders(
      { userId, publicId: SVC, query: { sort: 'DISTANCE', page: 1, pageSize: 20, ...query } },
      { prisma, now: () => NOW, getSettings: async () => ({ settings: { ...D, ...settingsOver } }) },
    );
  const at = { lat: 22.5726, lng: 88.3639 };

  test('SQL: every hard filter and the coverage rule are present; values are bound, not inlined', () => {
    const sql = buildCandidatesSql({
      serviceCatalogId: 7n,
      lat: 22.5726,
      lng: 88.3639,
      excludeUserId: 99n,
      searchRadiusKm: 60,
      box: geo.boundingBox(22.5726, 88.3639, 60),
    });
    for (const fragment of [
      "l.status = 'PUBLISHED'",
      'l.approved_at IS NOT NULL',
      "p.verification_status = 'APPROVED'",
      "u.status = 'ACTIVE'",
      'u.deleted_at IS NULL',
      'u.id <>',
      "r.role_key = 'SERVICE_PROVIDER'",
      // Phase 6.9 coverage: effective centre = listing pin, else provider Base Location
      'CASE WHEN (l.latitude IS NOT NULL AND l.longitude IS NOT NULL AND NOT (l.latitude = 0 AND l.longitude = 0)) THEN l.latitude',
      'WHEN (p.base_latitude IS NOT NULL AND p.base_longitude IS NOT NULL AND NOT (p.base_latitude = 0 AND p.base_longitude = 0)) THEN p.base_latitude',
      'ST_Distance_Sphere',
      // applicable areas: this service's Additional Service Areas + legacy provider-wide areas
      'AND (sa.service_catalog_id = c.service_catalog_id OR sa.service_catalog_id IS NULL)',
      'WHERE h.area_m <= h.area_km * 1000',
      'ROW_NUMBER() OVER (PARTITION BY h.listing_id ORDER BY h.area_m, h.area_id)',
      'LEFT JOIN area_hits a ON a.listing_id = c.listing_id AND a.rn = 1',
      // effective circle OR area circle
      'WHERE (c.centre_m IS NOT NULL AND c.centre_m <= c.c_radius_km * 1000)\n      OR a.listing_id IS NOT NULL',
      // distance from the effective centre (nearest covering area only without a centre)
      'COALESCE(c.centre_m, a.area_m) AS distance_m',
      // AND the customer discovery radius
      'WHERE distance_m <= ',
    ]) {
      assert.ok(sql.sql.includes(fragment), `missing: ${fragment}`);
    }
    assert.equal(/22\.57|88\.36/.test(sql.sql), false, 'coordinates must be bound parameters');
    assert.ok(sql.values.includes(7n));
    assert.ok(sql.values.includes(99n));
    assert.ok(sql.values.includes(60000));
    assert.equal(sql.values[sql.values.length - 1], MAX_CANDIDATES);
  });

  test('unknown / hidden service -> 404 before any provider query', async () => {
    const prisma = makePrisma({ svc: null });
    await rejectsWith(run(prisma, at), 404, 'SERVICE_NOT_FOUND');
    assert.equal(prisma.calls.raw.length, 0);
  });

  test('addressId: own address only; address without coordinates is a clear 400', async () => {
    const prisma = makePrisma({
      addresses: {
        4: { userId: 99n, latitude: dec('22.5726'), longitude: dec('88.3639') },
        5: { userId: 99n, latitude: null, longitude: null },
        6: { userId: 12n, latitude: dec('22.5'), longitude: dec('88.3') },
      },
    });
    const ok = await run(prisma, { addressId: 4 });
    assert.equal(ok.location.source, 'ADDRESS');
    assert.ok(prisma.calls.raw[0].values.includes(22.5726));
    await rejectsWith(run(prisma, { addressId: 5 }), 400, 'ADDRESS_LOCATION_MISSING');
    await rejectsWith(run(prisma, { addressId: 6 }), 404, 'ADDRESS_NOT_FOUND'); // someone else's address
    await rejectsWith(run(prisma, { addressId: 77 }), 404, 'ADDRESS_NOT_FOUND');
  });

  test('the customer is excluded and the search never exceeds the maximum radius', async () => {
    const prisma = makePrisma();
    await run(prisma, { ...at, radiusKm: 500 }, {}, 42n);
    const values = prisma.calls.raw[0].values;
    assert.ok(values.includes(42n), 'customer user id is excluded in SQL');
    assert.ok(values.includes(60000), 'radius capped at maxRadiusKm (60 km)');
  });

  test('AUTO radius: smallest allowed radius with enough providers', async () => {
    const out = await run(makePrisma({ candidates: [{ id: 1n, km: 35 }, { id: 2n, km: 55 }] }), at);
    assert.equal(out.search.mode, 'AUTO');
    assert.equal(out.search.radiusKm, 40);
    assert.equal(out.search.expanded, true);
    assert.equal(out.search.nextRadiusKm, 50);
    assert.deepEqual(out.items.map((i) => i.provider.displayName), ['Provider 1']);

    const near = await run(makePrisma({ candidates: [{ id: 1n, km: 3 }] }), at);
    assert.equal(near.search.radiusKm, 30);
    assert.equal(near.search.expanded, false);

    const none = await run(makePrisma(), at);
    assert.equal(none.search.radiusKm, 60);
    assert.deepEqual(none.items, []);
    assert.equal(none.pagination.total, 0);
  });

  test('FIXED radius snaps up; minDistanceKm returns only the ring', async () => {
    const candidates = [{ id: 1n, km: 10 }, { id: 2n, km: 35 }, { id: 3n, km: 45 }, { id: 4n, km: 52 }];
    const fixed = await run(makePrisma({ candidates }), { ...at, radiusKm: 35 });
    assert.equal(fixed.search.radiusKm, 40);
    assert.deepEqual(fixed.items.map((i) => i.provider.displayName), ['Provider 1', 'Provider 2']);
    const ring = await run(makePrisma({ candidates }), { ...at, radiusKm: 50, minDistanceKm: 40 });
    assert.deepEqual(ring.items.map((i) => i.provider.displayName), ['Provider 3']);
    assert.equal(ring.search.minDistanceKm, 40);
  });

  test('availability: TTL applied; hide OFFLINE / BUSY settings respected', async () => {
    const candidates = [
      { id: 1n, km: 5 },
      { id: 2n, km: 6, detail: detail(2n, { provider: { ...detail(2n).provider, availability: { isOnline: true, availabilityStatus: 'BUSY', lastSeenAt: fresh } } }) },
      { id: 3n, km: 7, detail: detail(3n, { provider: { ...detail(3n).provider, availability: { isOnline: true, availabilityStatus: 'AVAILABLE', lastSeenAt: new Date(NOW.getTime() - 3600000) } } }) },
      { id: 4n, km: 8, detail: detail(4n, { provider: { ...detail(4n).provider, availability: null } }) },
    ];
    const all = await run(makePrisma({ candidates }), at);
    assert.deepEqual(all.items.map((i) => i.availability), ['AVAILABLE', 'BUSY', 'OFFLINE', 'OFFLINE']);
    const hideOffline = await run(makePrisma({ candidates }), at, { hideOfflineProviders: true });
    assert.deepEqual(hideOffline.items.map((i) => i.availability), ['AVAILABLE', 'BUSY']);
    const hideBoth = await run(makePrisma({ candidates }), at, { hideOfflineProviders: true, hideBusyProviders: true });
    assert.deepEqual(hideBoth.items.map((i) => i.availability), ['AVAILABLE']);
  });

  test('sorting by price (QUOTE last) and pagination', async () => {
    const candidates = [
      { id: 1n, km: 5, detail: detail(1n, { pricingModel: 'QUOTE', basePrice: null }) },
      { id: 2n, km: 6, detail: detail(2n, { basePrice: dec('900') }) },
      { id: 3n, km: 7, detail: detail(3n, { pricingModel: 'FREE', basePrice: null }) },
    ];
    const sorted = await run(makePrisma({ candidates }), { ...at, sort: 'PRICE_LOW_TO_HIGH' });
    assert.deepEqual(sorted.items.map((i) => i.listing.pricing.pricingModel), ['FREE', 'FIXED', 'QUOTE']);
    assert.equal(sorted.items[1].listing.pricing.basePrice, '900.00');
    const page2 = await run(makePrisma({ candidates }), { ...at, page: 2, pageSize: 2 });
    assert.equal(page2.items.length, 1);
    assert.deepEqual(page2.pagination, { page: 2, pageSize: 2, total: 3 });
  });

  test('privacy: no coordinates, internal ids, contact or verification data; distance rounded', async () => {
    const out = await run(makePrisma({ candidates: [{ id: 1n, km: 5.2908 }] }), at);
    const [item] = out.items;
    assert.equal(item.distanceKm, 5.5);
    const json = JSON.stringify(out, (k, v) => (typeof v === 'bigint' ? `${v}n` : v));
    for (const forbidden of ['latitude', 'longitude', '"lat"', '"lng"', 'email', 'phone', 'verification', 'listingId', 'providerId', 'areaId', '"id":7', '"1n"']) {
      assert.equal(json.includes(forbidden), false, `response must not contain ${forbidden}`);
    }
    assert.deepEqual(Object.keys(item).sort(), ['availability', 'distanceKm', 'listing', 'provider']);
    assert.deepEqual(Object.keys(item.provider).sort(), ['avatarUrl', 'displayName', 'experienceYears', 'headline', 'publicId', 'rating']);
    assert.equal(item.listing.summary.length, 300);
    assert.deepEqual(item.provider.rating, { average: 4.5, count: 4 });
    assert.deepEqual(out.service.category, { id: 2, name: 'AC Repair', slug: 'ac-repair', icon: null });
    // A listing that disappeared between the two queries is simply dropped.
    const gone = await run(makePrisma({ candidates: [{ id: 1n, km: 2 }, { id: 2n, km: 3, detail: null }] }), at);
    assert.deepEqual(gone.items.map((i) => i.provider.displayName), ['Provider 1']);
    assert.equal(gone.pagination.total, 1);
  });
});

// ---------------------------------------------------------------------------
describe('Routes (no database: rejected before any lookup)', () => {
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
  const call = (server, method, path, body) =>
    new Promise((resolve, reject) => {
      const payload = body ? JSON.stringify(body) : undefined;
      const headers = payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {};
      const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path, headers, agent: false }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });

  test('provider service-area / availability and admin settings routes require authentication', async () => {
    await withServer(async (server) => {
      for (const [method, path, body] of [
        ['GET', '/api/provider/service-areas'],
        ['POST', '/api/provider/service-areas', { latitude: 22.5, longitude: 88.3, radiusKm: 10 }],
        ['PATCH', '/api/provider/service-areas/1', { radiusKm: 5 }],
        ['DELETE', '/api/provider/service-areas/1'],
        ['GET', '/api/provider/availability'],
        ['PATCH', '/api/provider/availability', { isOnline: true }],
        ['POST', '/api/provider/availability/heartbeat', {}],
        ['GET', '/api/admin/settings/discovery'],
        ['PUT', '/api/admin/settings/discovery', { initialRadiusKm: 30 }],
        ['GET', `/api/services/${SVC}/providers?lat=22.5&lng=88.3`],
      ]) {
        const res = await call(server, method, path, body);
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.json.success, false);
      }
    });
  });

  test('public catalog routes validate input before any lookup', async () => {
    await withServer(async (server) => {
      for (const path of ['/api/services/not-a-uuid', '/api/services?pageSize=51', '/api/services?status=DRAFT', '/api/services/categories?x=1']) {
        const res = await call(server, 'GET', path);
        assert.equal(res.status, 400, path);
        assert.equal(res.json.success, false);
      }
    });
  });
});
