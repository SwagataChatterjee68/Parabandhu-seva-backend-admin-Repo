// Phase 6.9: Provider Coverage (Base Location, service-wise radius, Additional Service
// Areas, Admin coverage settings, approval checks, discovery SQL).
//
// Database-free (single-database policy): pure rules and validators, services against
// an in-memory Prisma mock or a mocked mysql2 connection, and the real routers behind
// header-driven login stubs (X-Test-User / X-Test-Roles for providers, X-Test-Admin for
// admins). Nothing here connects to a database.
require('./helpers/setup');

const assert = require('node:assert/strict');
const { test, describe, beforeEach } = require('node:test');
const http = require('node:http');
const express = require('express');

const dec = (v) => ({ toString: () => String(v), toJSON: () => String(v) });

// ---------------------------------------------------------------------------------
// In-memory Prisma: one provider (user 50 -> profile 5, APPROVED), listings, areas,
// requested services and the provider_coverage settings row.
const PROVIDER_USER = 50;
const OTHER_USER = 60;
const SVC = '22222222-2222-4222-8222-000000000007';
const SVC_OTHER = '22222222-2222-4222-8222-000000000008';

const same = (a, b) => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  return String(a) === String(b);
};
// Equality filters only (plus NOT: {...}) - all the coverage services use.
const matches = (row, where = {}) => Object.entries(where).every(([k, v]) => (k === 'NOT' ? !matches(row, v) : same(row[k], v)));

const makeDb = ({ verificationStatus = 'APPROVED', settingsRow = null } = {}) => {
  let nextAreaId = 100n;
  const state = {
    profiles: [
      { id: 5n, userId: BigInt(PROVIDER_USER), verificationStatus, baseLatitude: null, baseLongitude: null, baseLocality: null, baseCity: null, baseDistrict: null, baseState: null, basePostalCode: null, baseCountryCode: null, baseLocationUpdatedAt: null },
      { id: 6n, userId: BigInt(OTHER_USER), verificationStatus: 'APPROVED', baseLatitude: dec('22.5'), baseLongitude: dec('88.3'), baseLocality: null, baseCity: null, baseDistrict: null, baseState: null, basePostalCode: null, baseCountryCode: null, baseLocationUpdatedAt: null },
    ],
    listings: [
      { id: 12n, providerId: 5n, serviceCatalogId: 7n, title: 'AC servicing', status: 'PUBLISHED', latitude: null, longitude: null, serviceRadiusKm: dec('10'), createdAt: new Date('2026-12-14T10:00:00Z'), serviceCatalog: { publicId: SVC, name: 'AC Repair' } },
      { id: 13n, providerId: 5n, serviceCatalogId: 8n, title: 'Plumbing', status: 'ARCHIVED', latitude: null, longitude: null, serviceRadiusKm: dec('10'), createdAt: new Date('2026-12-14T11:00:00Z'), serviceCatalog: { publicId: SVC_OTHER, name: 'Plumbing' } },
      { id: 20n, providerId: 6n, serviceCatalogId: 7n, title: 'Other provider', status: 'PUBLISHED', latitude: null, longitude: null, serviceRadiusKm: dec('10'), createdAt: new Date('2026-12-14T12:00:00Z'), serviceCatalog: { publicId: SVC, name: 'AC Repair' } },
    ],
    areas: [
      // legacy provider-wide area (service_catalog_id NULL) - never touched by the listing APIs
      { id: 1n, providerId: 5n, serviceCatalogId: null, areaType: null, label: 'Old area', city: null, postalCode: null, latitude: dec('22.6'), longitude: dec('88.4'), radiusKm: dec('5'), createdAt: null, updatedAt: null },
      // another provider's area for the same service
      { id: 2n, providerId: 6n, serviceCatalogId: 7n, areaType: 'CITY', label: null, city: 'Kolkata', postalCode: null, latitude: dec('22.5'), longitude: dec('88.3'), radiusKm: dec('5'), createdAt: null, updatedAt: null },
    ],
    requested: [{ providerProfileId: 5n, serviceCatalogId: 7n, coverageRadiusKm: dec('10') }],
    settingsRow,
    calls: { tx: 0, locks: 0, profileUpdates: [], listingUpdates: [], requestedUpdates: [] },
  };
  // Always a copy (like Prisma), so later writes never change a value already read.
  const select = (row, sel) => {
    if (!row) return null;
    if (!sel) return { ...row };
    return Object.fromEntries(Object.keys(sel).map((k) => [k, row[k]]));
  };
  const prisma = {
    platformSetting: {
      findUnique: async () => (state.settingsRow ? { ...state.settingsRow, updatedByAdmin: null } : null),
      create: async ({ data }) => {
        state.settingsRow = { settingValue: data.settingValue, updatedAt: new Date(), updatedByAdminId: data.updatedByAdminId };
        return state.settingsRow;
      },
      update: async ({ data }) => {
        state.settingsRow = { ...state.settingsRow, settingValue: data.settingValue, updatedAt: new Date(Date.now() + 1000), updatedByAdminId: data.updatedByAdminId };
        return state.settingsRow;
      },
    },
    providerProfile: {
      findUnique: async ({ where, select: sel }) => {
        const row = state.profiles.find((p) => (where.userId !== undefined ? same(p.userId, where.userId) : same(p.id, where.id)));
        return select(row, sel);
      },
      update: async ({ where, data, select: sel }) => {
        const row = state.profiles.find((p) => same(p.id, where.id));
        state.calls.profileUpdates.push(data);
        Object.assign(row, data);
        return select(row, sel);
      },
    },
    serviceListing: {
      findFirst: async ({ where, select: sel }) => select(state.listings.find((l) => matches(l, where)), sel),
      findMany: async ({ where, select: sel }) => state.listings.filter((l) => matches(l, where)).map((l) => select(l, sel)),
      updateMany: async ({ where, data }) => {
        const rows = state.listings.filter((l) => matches(l, where));
        state.calls.listingUpdates.push({ where, data });
        for (const r of rows) Object.assign(r, data);
        return { count: rows.length };
      },
    },
    providerRequestedService: {
      updateMany: async ({ where, data }) => {
        const rows = state.requested.filter((r) => matches(r, where));
        state.calls.requestedUpdates.push({ where, data });
        for (const r of rows) Object.assign(r, data);
        return { count: rows.length };
      },
    },
    serviceArea: {
      findMany: async ({ where, select: sel }) => state.areas.filter((a) => matches(a, where)).map((a) => select(a, sel)),
      findFirst: async ({ where }) => {
        const row = state.areas.find((a) => matches(a, where));
        return row ? { ...row } : null;
      },
      create: async ({ data }) => {
        const row = { id: nextAreaId++, createdAt: new Date(), updatedAt: new Date(), ...data };
        state.areas.push(row);
        return { ...row };
      },
      updateMany: async ({ where, data }) => {
        const rows = state.areas.filter((a) => matches(a, where));
        for (const r of rows) Object.assign(r, data);
        return { count: rows.length };
      },
      deleteMany: async ({ where }) => {
        const before = state.areas.length;
        state.areas = state.areas.filter((a) => !matches(a, where));
        return { count: before - state.areas.length };
      },
    },
    $queryRaw: async () => {
      state.calls.locks += 1;
      return [];
    },
    $transaction: async (fn) => {
      state.calls.tx += 1;
      return fn(prisma);
    },
  };
  return { prisma, state };
};

// ---- Wire the stubs BEFORE the routers / services are loaded ------------------------
let currentDb = makeDb();
const prismaConfig = require('../src/config/prisma');
prismaConfig.getPrisma = () => currentDb.prisma;

const audits = [];
const auditService = require('../src/services/audit.service');
auditService.tryWriteAuditLog = async (entry) => {
  audits.push(entry);
};

const ADMINS = {
  super: { adminUserId: 1, status: 'ACTIVE', roles: ['SUPER_ADMIN'], permissions: [], isSuperAdmin: true },
  services: { adminUserId: 2, status: 'ACTIVE', roles: ['SERVICE_MANAGER'], permissions: ['services.approve'], isSuperAdmin: false },
  reviewer: { adminUserId: 3, status: 'ACTIVE', roles: ['REVIEWER'], permissions: ['roles.review'], isSuperAdmin: false },
  other: { adminUserId: 4, status: 'ACTIVE', roles: ['SUPPORT'], permissions: ['users.view'], isSuperAdmin: false },
};
const authMiddleware = require('../src/middleware/auth');
const realAuthenticateUser = authMiddleware.authenticateUser;
const realAuthenticateAdmin = authMiddleware.authenticateAdmin;
authMiddleware.authenticateUser = async (req, res, next) => {
  const user = req.get('X-Test-User');
  if (!user) return realAuthenticateUser(req, res, next); // the real check: 401 before any lookup
  req.auth = { userId: user, userPublicId: `u-${user}`, sessionId: 1, sessionPublicId: 's', sessionType: 'APP' };
  req.activeRoles = (req.get('X-Test-Roles') || 'SERVICE_PROVIDER').split(',').filter(Boolean);
  return next();
};
authMiddleware.authenticateAdmin = async (req, res, next) => {
  const who = req.get('X-Test-Admin');
  if (!who) return realAuthenticateAdmin(req, res, next);
  req.auth = { userId: 900, userPublicId: 'admin', sessionId: 1, sessionPublicId: 's', sessionType: 'ADMIN' };
  req.admin = { ...ADMINS[who] };
  return next();
};

const errorHandler = require('../src/middleware/errorHandler');
const rules = require('../src/services/providerCoverage/settings');
const store = require('../src/services/providerCoverage/settingsStore');
const validators = require('../src/validators/providerCoverage.validators');
const coverageService = require('../src/services/providerCoverage.service');
const adminCoverage = require('../src/services/admin/providerCoverage.service');
const providerApplication = require('../src/services/providerApplication.service');
const roleRequests = require('../src/services/admin/roleRequests.service');
const { profileSchemas, describeFields } = require('../src/validators/roleProfile.validators');
const { buildCandidatesSql } = require('../src/services/discovery/query');
const geo = require('../src/services/discovery/geo');

const SETTINGS = (over = {}) => ({ defaultRadiusKm: 10, maxRadiusKm: 50, maxAreasPerListing: 5, allowProviderCoverageUpdatesAfterApproval: true, ...over });

const rejectsWith = (promise, status, code) =>
  assert.rejects(promise, (err) => {
    assert.equal(err.statusCode, status, `expected HTTP ${status}, got ${err.statusCode} (${err.errorCode || err.message})`);
    if (code) assert.equal(err.errorCode, code);
    return true;
  });

beforeEach(() => {
  currentDb = makeDb();
  audits.length = 0;
  store.clearProviderCoverageSettingsCache();
});

// =================================================================================
describe('Provider coverage settings rules (pure)', () => {
  test('defaults are valid and the default radius is not above the maximum', () => {
    const d = rules.DEFAULT_PROVIDER_COVERAGE_SETTINGS;
    assert.deepEqual({ ...d }, { defaultRadiusKm: 10, maxRadiusKm: 50, maxAreasPerListing: 5, allowProviderCoverageUpdatesAfterApproval: true });
    assert.deepEqual(rules.parseProviderCoverageSettings({ ...d }), { ...d });
    assert.equal(rules.SETTING_KEY, 'provider_coverage', 'separate row from the customer discovery settings');
  });

  test('defaultRadiusKm above maxRadiusKm is rejected', () => {
    assert.throws(
      () => rules.parseProviderCoverageSettings(SETTINGS({ defaultRadiusKm: 60, maxRadiusKm: 50 })),
      (err) => err.statusCode === 400 && err.errorCode === 'VALIDATION_ERROR' && err.details[0].field === 'defaultRadiusKm'
    );
    assert.doesNotThrow(() => rules.parseProviderCoverageSettings(SETTINGS({ defaultRadiusKm: 50, maxRadiusKm: 50 })));
  });

  test('limits: radius > 0, <= 200, 2 decimals; areas 0..20 whole; boolean switch; unknown keys rejected', () => {
    for (const bad of [
      SETTINGS({ maxRadiusKm: 0 }),
      SETTINGS({ maxRadiusKm: 200.01 }),
      SETTINGS({ defaultRadiusKm: 1.234 }),
      SETTINGS({ maxAreasPerListing: 21 }),
      SETTINGS({ maxAreasPerListing: -1 }),
      SETTINGS({ maxAreasPerListing: 1.5 }),
      SETTINGS({ allowProviderCoverageUpdatesAfterApproval: 'yes' }),
      { ...SETTINGS(), extra: 1 },
    ]) {
      assert.throws(() => rules.parseProviderCoverageSettings(bad), /Invalid provider coverage settings/, JSON.stringify(bad));
    }
    assert.doesNotThrow(() => rules.parseProviderCoverageSettings(SETTINGS({ maxRadiusKm: 200, maxAreasPerListing: 0 })));
  });

  test('resolve: missing keys take defaults; an invalid stored value is never used', () => {
    assert.equal(rules.resolveProviderCoverageSettings(null).source, 'default');
    const partial = rules.resolveProviderCoverageSettings({ maxRadiusKm: 30 });
    assert.equal(partial.source, 'stored');
    assert.equal(partial.settings.maxRadiusKm, 30);
    assert.equal(partial.settings.defaultRadiusKm, 10);
    const bad = rules.resolveProviderCoverageSettings({ defaultRadiusKm: 40, maxRadiusKm: 20 });
    assert.equal(bad.source, 'default');
    assert.deepEqual(bad.settings, { ...rules.DEFAULT_PROVIDER_COVERAGE_SETTINGS });
    assert.ok(bad.invalid.length);
    assert.ok(rules.resolveProviderCoverageSettings([1]).invalid);
  });

  test('isAboveMax compares hundredths of a km (DECIMAL(7,2))', () => {
    assert.equal(rules.isAboveMax(50, 50), false);
    assert.equal(rules.isAboveMax('50.00', 50), false);
    assert.equal(rules.isAboveMax(50.01, 50), true);
    assert.equal(rules.isAboveMax(10.1, '10.10'), false);
    assert.equal(rules.isAboveMax(null, 50), false);
  });
});

// =================================================================================
describe('Validators', () => {
  test('settings body: expectedVersion required, default <= max', () => {
    const ok = validators.coverageSettingsBody.safeParse({ ...SETTINGS(), expectedVersion: 'default' });
    assert.equal(ok.success, true);
    assert.equal(validators.coverageSettingsBody.safeParse(SETTINGS()).success, false);
    assert.equal(validators.coverageSettingsBody.safeParse({ ...SETTINGS(), expectedVersion: 'xyz' }).success, false);
    assert.equal(validators.coverageSettingsBody.safeParse({ ...SETTINGS({ defaultRadiusKm: 70 }), expectedVersion: 'default' }).success, false);
  });

  test('base location: coordinate pair required and in range; country code upper-cased', () => {
    const ok = validators.baseLocationBody.safeParse({ latitude: 22.5726, longitude: 88.3639, city: 'Kolkata', postalCode: '700001', countryCode: 'in' });
    assert.equal(ok.success, true, JSON.stringify(ok.error?.issues));
    assert.equal(ok.data.countryCode, 'IN');
    assert.equal(validators.baseLocationBody.safeParse({ latitude: 22.5 }).success, false, 'longitude missing');
    assert.equal(validators.baseLocationBody.safeParse({ longitude: 88.3 }).success, false, 'latitude missing');
    assert.equal(validators.baseLocationBody.safeParse({ latitude: 91, longitude: 88 }).success, false);
    assert.equal(validators.baseLocationBody.safeParse({ latitude: 22, longitude: 181 }).success, false);
    assert.equal(validators.baseLocationBody.safeParse({ latitude: 22, longitude: 88, countryCode: 'IND' }).success, false);
    assert.equal(validators.baseLocationBody.safeParse({ latitude: 22, longitude: 88, extra: 1 }).success, false);
  });

  test('area: areaType required and must carry its descriptive field', () => {
    const base = { latitude: 22.5, longitude: 88.3, radiusKm: 3 };
    assert.equal(validators.createListingAreaBody.safeParse({ ...base, areaType: 'LOCALITY', label: 'Salt Lake' }).success, true);
    assert.equal(validators.createListingAreaBody.safeParse({ ...base, areaType: 'PIN_CODE', postalCode: '700091' }).success, true);
    assert.equal(validators.createListingAreaBody.safeParse({ ...base, areaType: 'CITY', city: 'Kolkata' }).success, true);
    assert.equal(validators.createListingAreaBody.safeParse({ ...base, areaType: 'PIN_CODE' }).success, false);
    assert.equal(validators.createListingAreaBody.safeParse({ ...base, areaType: 'CITY', label: 'x' }).success, false);
    assert.equal(validators.createListingAreaBody.safeParse({ ...base, label: 'x' }).success, false, 'areaType required');
    assert.equal(validators.createListingAreaBody.safeParse({ ...base, areaType: 'POLYGON', label: 'x' }).success, false);
    assert.equal(validators.createListingAreaBody.safeParse({ ...base, areaType: 'CITY', city: 'K', radiusKm: 0 }).success, false);
    assert.equal(validators.updateListingAreaBody.safeParse({}).success, false);
    assert.equal(validators.updateListingAreaBody.safeParse({ radiusKm: 4 }).success, true);
  });

  test('radius bodies: > 0, <= 200, 2 decimals', () => {
    assert.equal(validators.listingCoverageBody.safeParse({ coverageRadiusKm: 12.5 }).success, true);
    for (const v of [0, -1, 200.5, 1.234, '10']) assert.equal(validators.listingCoverageBody.safeParse({ coverageRadiusKm: v }).success, false, String(v));
    assert.equal(validators.adminCoverageRadiusBody.safeParse({ coverageRadiusKm: 20, note: 'Corrected' }).success, true);
  });

  test('application profile: base location fields and one radius per service', () => {
    const schema = profileSchemas.SERVICE_PROVIDER;
    const ok = schema.safeParse({
      fullName: 'Provider',
      phone: '6290677852',
      servicePublicIds: [SVC],
      baseLatitude: 22.5726,
      baseLongitude: 88.3639,
      baseCity: 'Kolkata',
      basePostalCode: '700001',
      baseCountryCode: 'in',
      serviceCoverage: [{ servicePublicId: SVC.toUpperCase(), coverageRadiusKm: 15 }],
    });
    assert.equal(ok.success, true, JSON.stringify(ok.error?.issues));
    assert.equal(ok.data.baseCountryCode, 'IN');
    assert.equal(ok.data.serviceCoverage[0].servicePublicId, SVC);
    const dup = schema.safeParse({ fullName: 'P', phone: '6290677852', serviceCoverage: [{ servicePublicId: SVC, coverageRadiusKm: 5 }, { servicePublicId: SVC, coverageRadiusKm: 6 }] });
    assert.equal(dup.success, false, 'a service can appear only once');
    const names = describeFields('SERVICE_PROVIDER').map((f) => f.name);
    for (const n of ['baseLatitude', 'baseLongitude', 'baseLocality', 'baseCity', 'baseDistrict', 'baseState', 'basePostalCode', 'baseCountryCode', 'serviceCoverage']) {
      assert.ok(names.includes(n), n);
    }
  });
});

// =================================================================================
describe('Settings store (in-memory Prisma)', () => {
  test('no row: defaults, version "default"; runtime reads are cached, fresh bypasses the cache', async () => {
    const { prisma, state } = currentDb;
    const view = await store.getAdminView({ admin: ADMINS.super }, { prisma });
    assert.equal(view.source, 'default');
    assert.equal(view.version, 'default');
    assert.equal(view.canEdit, true);
    const first = await store.getProviderCoverageSettings({ prisma });
    assert.equal(first.settings.maxRadiusKm, 50);
    state.settingsRow = { settingValue: JSON.stringify(SETTINGS({ maxRadiusKm: 20 })), updatedAt: new Date(), updatedByAdminId: 1n };
    assert.equal((await store.getProviderCoverageSettings({ prisma })).settings.maxRadiusKm, 50, 'cached');
    assert.equal((await store.getProviderCoverageSettings({ prisma, fresh: true })).settings.maxRadiusKm, 20, 'fresh read');
  });

  test('first save creates the row (Super Admin), audits the change, clears the cache', async () => {
    const { prisma, state } = currentDb;
    const saved = await store.updateProviderCoverageSettings(
      { admin: ADMINS.super, data: { ...SETTINGS({ maxRadiusKm: 30, defaultRadiusKm: 8 }), expectedVersion: 'default' } },
      { prisma, audit: async (e) => audits.push(e) }
    );
    assert.deepEqual(saved.changed.sort(), ['defaultRadiusKm', 'maxRadiusKm']);
    assert.equal(JSON.parse(state.settingsRow.settingValue).maxRadiusKm, 30);
    assert.equal(state.calls.locks, 1, 'row locked FOR UPDATE');
    assert.equal(audits[0].action, 'PROVIDER_COVERAGE_SETTINGS_UPDATED');
    assert.deepEqual(audits[0].metadata.after, { defaultRadiusKm: 8, maxRadiusKm: 30 });
    assert.equal((await store.getProviderCoverageSettings({ prisma })).settings.maxRadiusKm, 30);
  });

  test('stale expectedVersion -> 409 SETTINGS_CHANGED; unique-key race -> 409; unchanged save is not audited', async () => {
    const { prisma, state } = currentDb;
    state.settingsRow = { settingValue: JSON.stringify(SETTINGS()), updatedAt: new Date('2026-12-17T10:00:00Z'), updatedByAdminId: 1n };
    await rejectsWith(
      store.updateProviderCoverageSettings({ admin: ADMINS.super, data: { ...SETTINGS(), expectedVersion: 'default' } }, { prisma, audit: async (e) => audits.push(e) }),
      409,
      'SETTINGS_CHANGED'
    );
    const version = store.versionOf(state.settingsRow);
    const same = await store.updateProviderCoverageSettings({ admin: ADMINS.super, data: { ...SETTINGS(), expectedVersion: version } }, { prisma, audit: async (e) => audits.push(e) });
    assert.deepEqual(same.changed, []);
    assert.equal(audits.length, 0);

    const racing = { ...prisma, $transaction: async () => Promise.reject(Object.assign(new Error('dup'), { code: 'P2002' })) };
    await rejectsWith(store.updateProviderCoverageSettings({ admin: ADMINS.super, data: { ...SETTINGS(), expectedVersion: 'default' } }, { prisma: racing }), 409, 'SETTINGS_CHANGED');
  });

  test('invalid values are refused before anything is written', async () => {
    const { prisma, state } = currentDb;
    await rejectsWith(
      store.updateProviderCoverageSettings({ admin: ADMINS.super, data: { ...SETTINGS({ defaultRadiusKm: 60 }), expectedVersion: 'default' } }, { prisma }),
      400,
      'VALIDATION_ERROR'
    );
    assert.equal(state.settingsRow, null);
  });
});

// =================================================================================
describe('Provider application coverage input (resolveCoverageInput)', () => {
  const selection = { categoryId: 1, catalogIds: [7, 8] };
  const profile = (over = {}) => ({ servicePublicIds: [SVC, SVC_OTHER], ...over });

  test('radius per selected service; missing radius = none (Admin default later)', () => {
    const r = providerApplication.resolveCoverageInput(profile({ serviceCoverage: [{ servicePublicId: SVC, coverageRadiusKm: 12.5 }] }), selection, SETTINGS());
    assert.equal(r.radiusByCatalogId.get('7'), 12.5);
    assert.equal(r.radiusByCatalogId.has('8'), false);
    assert.equal(r.baseLocationProvided, false);
  });

  test('base coordinates must come as a pair and not 0,0', () => {
    assert.throws(() => providerApplication.resolveCoverageInput(profile({ baseLatitude: 22.5 }), selection, SETTINGS()), (e) => e.details[0].field === 'profile.baseLongitude');
    assert.throws(() => providerApplication.resolveCoverageInput(profile({ baseLongitude: 88.3 }), selection, SETTINGS()), (e) => e.details[0].field === 'profile.baseLatitude');
    assert.throws(() => providerApplication.resolveCoverageInput(profile({ baseLatitude: 0, baseLongitude: 0 }), selection, SETTINGS()), (e) => e.errorCode === 'VALIDATION_ERROR');
    assert.equal(providerApplication.resolveCoverageInput(profile({ baseLatitude: 22.5, baseLongitude: 88.3 }), selection, SETTINGS()).baseLocationProvided, true);
  });

  test('a radius for a service that was not selected, or with no selection, is refused', () => {
    const other = '22222222-2222-4222-8222-000000000099';
    assert.throws(() => providerApplication.resolveCoverageInput(profile({ serviceCoverage: [{ servicePublicId: other, coverageRadiusKm: 5 }] }), selection, SETTINGS()), (e) => e.details[0].field === 'profile.serviceCoverage');
    assert.throws(() => providerApplication.resolveCoverageInput({ serviceCoverage: [{ servicePublicId: SVC, coverageRadiusKm: 5 }] }, null, SETTINGS()), (e) => e.details[0].field === 'profile.serviceCoverage');
  });

  test('a radius above the current maximum is refused (400), never capped', () => {
    assert.throws(
      () => providerApplication.resolveCoverageInput(profile({ serviceCoverage: [{ servicePublicId: SVC, coverageRadiusKm: 60 }] }), selection, SETTINGS()),
      (e) => e.statusCode === 400 && e.errorCode === 'COVERAGE_RADIUS_ABOVE_MAXIMUM' && /60 km is above the maximum of 50 km/.test(e.details[0].message)
    );
  });
});

// =================================================================================
// Mocked mysql2 connection for listing sync / approval.
const syncConn = ({ requested, existing = [], listingRadii = [] }) => {
  const inserted = [];
  const statements = [];
  const conn = {
    inserted,
    statements,
    async execute(sql, params) {
      statements.push(sql.replace(/\s+/g, ' ').trim());
      if (sql.includes('FROM users u JOIN provider_profiles p')) {
        return [[{ user_id: 50, public_id: 'u-50', profile_id: 5, status: 'PENDING', created_at: new Date() }]];
      }
      if (sql.includes('FROM provider_profiles WHERE id = ?')) return [[{ id: 5, service_category_id: 2, headline: 'AC pro', bio: 'AC', visit_charge: null }]];
      if (sql.includes('AS radius_km') && sql.includes('FROM provider_requested_services')) {
        return [requested.filter((r) => r.coverage_radius_km !== null).map((r) => ({ public_id: r.public_id, name: r.name, radius_km: r.coverage_radius_km }))];
      }
      if (sql.includes('AS radius_km') && sql.includes('FROM service_listings')) return [listingRadii];
      if (sql.includes('FROM provider_requested_services prs') && sql.includes('sc.pricing_type')) return [requested];
      if (sql.includes('FROM provider_requested_services prs')) return [requested.map((r) => ({ public_id: r.public_id, name: r.name, coverage_radius_km: r.coverage_radius_km }))];
      if (sql.includes('SELECT id FROM service_listings WHERE provider_id = ?')) return [existing.includes(params[1]) ? [{ id: 1 }] : []];
      if (sql.includes('INSERT IGNORE INTO service_listings')) {
        inserted.push(params);
        return [{ affectedRows: 1 }];
      }
      if (sql.includes('SELECT id FROM roles')) return [[{ id: 3 }]];
      return [{ affectedRows: 1 }];
    },
  };
  return conn;
};
const catalogRow = (id, publicId, name, radius) => ({
  service_catalog_id: id,
  public_id: publicId,
  category_id: 2,
  name,
  description: null,
  pricing_type: 'QUOTE',
  price: null,
  currency: 'INR',
  catalog_status: 'ACTIVE',
  is_published: 1,
  category_type: 'SERVICE',
  category_is_active: 1,
  coverage_radius_km: radius,
});

describe('Listing creation from an approved application (syncApprovedProviderListings)', () => {
  test('selected radius is copied; no radius -> the Admin default', async () => {
    const conn = syncConn({ requested: [catalogRow(7, SVC, 'AC Repair', '12.50'), catalogRow(8, SVC_OTHER, 'Plumbing', null)] });
    const r = await providerApplication.syncApprovedProviderListings(conn, 5, { coverageSettings: SETTINGS({ defaultRadiusKm: 8 }) });
    assert.equal(r.createdCount, 2);
    assert.equal(conn.inserted[0][11], 12.5, 'selected radius');
    assert.equal(conn.inserted[1][11], 8, 'Admin default');
    assert.deepEqual(r.created.map((c) => c.radiusSource), ['SELECTED', 'DEFAULT']);
  });

  test('an existing listing is never touched (repeated approval / reconciliation)', async () => {
    const conn = syncConn({ requested: [catalogRow(7, SVC, 'AC Repair', '12.50')], existing: [7] });
    const r = await providerApplication.syncApprovedProviderListings(conn, 5, { coverageSettings: SETTINGS({ defaultRadiusKm: 8 }) });
    assert.deepEqual(r, { createdCount: 0, skippedCount: 1, created: [] });
    assert.equal(conn.statements.some((s) => /UPDATE service_listings/.test(s)), false, 'no UPDATE of any listing');
  });

  test('a radius above the maximum refuses the whole call before the first insert', async () => {
    const conn = syncConn({ requested: [catalogRow(7, SVC, 'AC Repair', '20'), catalogRow(8, SVC_OTHER, 'Plumbing', '70')] });
    await assert.rejects(providerApplication.syncApprovedProviderListings(conn, 5, { coverageSettings: SETTINGS() }), (e) => {
      assert.equal(e.statusCode, 409);
      assert.equal(e.errorCode, 'COVERAGE_RADIUS_ABOVE_MAXIMUM');
      assert.deepEqual(e.details.services.map((s) => [s.serviceName, s.savedRadiusKm, s.maxRadiusKm]), [['Plumbing', 70, 50]]);
      return true;
    });
    assert.equal(conn.inserted.length, 0);
  });

  test('reconciliation reports blocked providers instead of capping their radius', async () => {
    const conn = syncConn({ requested: [catalogRow(7, SVC, 'AC Repair', '70')] });
    const original = conn.execute.bind(conn);
    conn.execute = async (sql, params) => (sql.includes('SELECT DISTINCT p.id') ? [[{ id: 5 }]] : original(sql, params));
    const r = await providerApplication.reconcileApprovedProviderListings(conn, { coverageSettings: SETTINGS() });
    assert.equal(r.createdCount, 0);
    assert.equal(r.blocked.length, 1);
    assert.equal(r.blocked[0].services[0].savedRadiusKm, 70);
    assert.equal(conn.inserted.length, 0);
    await assert.rejects(providerApplication.reconcileApprovedProviderListings(conn), /coverageSettings/);
  });

  test('findRadiusViolations: requested radii and non-archived listing radii above the maximum', async () => {
    const conn = syncConn({
      requested: [catalogRow(7, SVC, 'AC Repair', '55'), catalogRow(8, SVC_OTHER, 'Plumbing', '50')],
      listingRadii: [{ public_id: SVC, name: 'AC Repair', radius_km: '60.00' }],
    });
    const v = await providerApplication.findRadiusViolations(conn, 5, 50);
    assert.deepEqual(v, [
      { servicePublicId: SVC, serviceName: 'AC Repair', savedRadiusKm: 55, source: 'REQUESTED_SERVICE' },
      { servicePublicId: SVC, serviceName: 'AC Repair', savedRadiusKm: 60, source: 'SERVICE_LISTING' },
    ]);
    assert.ok(conn.statements.some((s) => s.includes("l.status <> 'ARCHIVED'")));
  });
});

// =================================================================================
describe('Admin provider approval (roleRequests.decide)', () => {
  const run = (conn, settings) =>
    roleRequests.decide(
      { admin: ADMINS.reviewer, userPublicId: 'u-50', roleKey: 'SERVICE_PROVIDER', decision: 'APPROVE' },
      { coverageSettings: settings, withTransaction: (fn) => fn(conn) }
    );

  test('refused while a saved radius is above the CURRENT maximum: service, radius and maximum reported; nothing changed', async () => {
    const conn = syncConn({ requested: [catalogRow(7, SVC, 'AC Repair', '40')] });
    await assert.rejects(run(conn, SETTINGS({ maxRadiusKm: 30, defaultRadiusKm: 10 })), (e) => {
      assert.equal(e.statusCode, 409);
      assert.equal(e.errorCode, 'COVERAGE_RADIUS_ABOVE_MAXIMUM');
      assert.equal(e.details.maxRadiusKm, 30);
      assert.deepEqual(e.details.services[0], { servicePublicId: SVC, serviceName: 'AC Repair', savedRadiusKm: 40, source: 'REQUESTED_SERVICE', maxRadiusKm: 30 });
      return true;
    });
    assert.equal(conn.statements.some((s) => s.startsWith('UPDATE provider_profiles')), false, 'status unchanged');
    assert.equal(conn.statements.some((s) => /UPDATE provider_requested_services|coverage_radius_km = /.test(s)), false, 'radius never rewritten');
    assert.equal(conn.inserted.length, 0);
  });

  test('approved within the maximum: status set, role granted, listing created with the selected radius', async () => {
    const conn = syncConn({ requested: [catalogRow(7, SVC, 'AC Repair', '25')] });
    const r = await run(conn, SETTINGS({ maxRadiusKm: 30 }));
    assert.equal(r.status, 'APPROVED');
    assert.ok(conn.statements.some((s) => s.startsWith('UPDATE provider_profiles SET verification_status = ?')));
    assert.ok(conn.statements.some((s) => s.startsWith('INSERT INTO user_roles')));
    assert.equal(conn.inserted[0][11], 25);
  });
});

// =================================================================================
describe('Admin radius correction (correctServiceRadius)', () => {
  const USER = '11111111-1111-4111-8111-000000000050';
  const prismaFor = (db, { profile = true, catalog = true } = {}) => {
    const p = {
    ...db.prisma,
    $transaction: async (fn) => fn(p),
    providerProfile: { ...db.prisma.providerProfile, findFirst: async () => (profile ? { id: 5n, userId: 50n, verificationStatus: 'PENDING' } : null) },
    serviceCatalog: { findUnique: async () => (catalog ? { id: 7n, publicId: SVC, name: 'AC Repair' } : null) },
    providerRequestedService: {
      ...db.prisma.providerRequestedService,
      findFirst: async ({ where }) => {
        const row = db.state.requested.find((r) => matches(r, where));
        return row ? { ...row } : null; // a copy, like Prisma
      },
    },
    };
    return p;
  };

  test('updates the requested-service and listing radius, keeps the listing status, audits', async () => {
    const db = currentDb;
    db.state.requested[0].coverageRadiusKm = dec('70');
    db.state.listings[0].serviceRadiusKm = dec('70');
    const res = await adminCoverage.correctServiceRadius(
      { admin: ADMINS.reviewer, userPublicId: USER, servicePublicId: SVC, data: { coverageRadiusKm: 25, note: 'Agreed with provider' } },
      { prisma: prismaFor(db), coverageSettings: SETTINGS(), audit: async (e) => audits.push(e) }
    );
    assert.equal(res.coverageRadiusKm, 25);
    assert.deepEqual(res.previous, { requestedServiceRadiusKm: 70, listingRadiusKm: 70 });
    assert.equal(res.listingStatus, 'PUBLISHED');
    assert.equal(db.state.requested[0].coverageRadiusKm, 25);
    assert.equal(db.state.listings[0].serviceRadiusKm, 25);
    assert.equal(db.state.listings[0].status, 'PUBLISHED');
    assert.deepEqual(db.state.calls.listingUpdates[0].data, { serviceRadiusKm: 25 }, 'only the radius changes');
    assert.equal(audits[0].action, 'PROVIDER_COVERAGE_RADIUS_CORRECTED');
    assert.equal(audits[0].metadata.note, 'Agreed with provider');
  });

  test('the new radius must be within the current maximum; unknown provider / service / pair -> 404', async () => {
    const db = currentDb;
    await rejectsWith(
      adminCoverage.correctServiceRadius({ admin: ADMINS.reviewer, userPublicId: USER, servicePublicId: SVC, data: { coverageRadiusKm: 60 } }, { prisma: prismaFor(db), coverageSettings: SETTINGS() }),
      400,
      'COVERAGE_RADIUS_ABOVE_MAXIMUM'
    );
    await rejectsWith(adminCoverage.correctServiceRadius({ admin: ADMINS.reviewer, userPublicId: USER, servicePublicId: SVC, data: { coverageRadiusKm: 5 } }, { prisma: prismaFor(db, { profile: false }), coverageSettings: SETTINGS() }), 404, 'PROVIDER_NOT_FOUND');
    await rejectsWith(adminCoverage.correctServiceRadius({ admin: ADMINS.reviewer, userPublicId: USER, servicePublicId: SVC, data: { coverageRadiusKm: 5 } }, { prisma: prismaFor(db, { catalog: false }), coverageSettings: SETTINGS() }), 404, 'SERVICE_NOT_FOUND');
    db.state.requested = [];
    db.state.listings = db.state.listings.filter((l) => l.providerId !== 5n);
    await rejectsWith(adminCoverage.correctServiceRadius({ admin: ADMINS.reviewer, userPublicId: USER, servicePublicId: SVC, data: { coverageRadiusKm: 5 } }, { prisma: prismaFor(db), coverageSettings: SETTINGS() }), 404, 'COVERAGE_SERVICE_NOT_FOUND');
  });
});

// =================================================================================
describe('Provider coverage service (in-memory Prisma)', () => {
  const as = (deps = {}) => ({ prisma: currentDb.prisma, coverageSettings: SETTINGS(), ...deps });

  test('effective centre: listing pin, else Base Location, else none', () => {
    assert.equal(coverageService.effectiveCentre({ latitude: dec('22.5'), longitude: dec('88.3') }, {}), 'LISTING');
    assert.equal(coverageService.effectiveCentre({ latitude: dec('0'), longitude: dec('0') }, { baseLatitude: dec('22.5'), baseLongitude: dec('88.3') }), 'BASE_LOCATION');
    assert.equal(coverageService.effectiveCentre({ latitude: null, longitude: dec('88.3') }, { baseLatitude: null, baseLongitude: null }), null);
  });

  test('base location: read, replace, updatedAt set, 0,0 refused, status untouched', async () => {
    const now = new Date('2026-12-17T09:00:00Z');
    const before = await coverageService.getBaseLocation({ userId: PROVIDER_USER }, as());
    assert.equal(before.baseLocation.isSet, false);
    const r = await coverageService.updateBaseLocation({ userId: PROVIDER_USER, data: { latitude: 22.5726, longitude: 88.3639, city: 'Kolkata', countryCode: 'IN' } }, as({ now: () => now }));
    assert.equal(r.baseLocation.isSet, true);
    assert.equal(r.baseLocation.city, 'Kolkata');
    assert.equal(r.baseLocation.locality, null, 'PUT replaces: omitted fields become empty');
    assert.equal(r.baseLocation.updatedAt, now);
    assert.equal('verificationStatus' in currentDb.state.calls.profileUpdates[0], false);
    await rejectsWith(coverageService.updateBaseLocation({ userId: PROVIDER_USER, data: { latitude: 0, longitude: 0 } }, as()), 400, 'VALIDATION_ERROR');
  });

  test('switch off: an APPROVED provider cannot change base location, radius or areas (403); reads still work', async () => {
    const off = as({ coverageSettings: SETTINGS({ allowProviderCoverageUpdatesAfterApproval: false }) });
    await rejectsWith(coverageService.updateBaseLocation({ userId: PROVIDER_USER, data: { latitude: 22.5, longitude: 88.3 } }, off), 403, 'COVERAGE_UPDATES_DISABLED');
    await rejectsWith(coverageService.updateListingRadius({ userId: PROVIDER_USER, listingId: 12, data: { coverageRadiusKm: 5 } }, off), 403, 'COVERAGE_UPDATES_DISABLED');
    await rejectsWith(coverageService.createListingArea({ userId: PROVIDER_USER, listingId: 12, data: { areaType: 'CITY', city: 'K', latitude: 22.5, longitude: 88.3, radiusKm: 3 } }, off), 403, 'COVERAGE_UPDATES_DISABLED');
    await rejectsWith(coverageService.deleteListingArea({ userId: PROVIDER_USER, listingId: 12, areaId: 1 }, off), 403, 'COVERAGE_UPDATES_DISABLED');
    const read = await coverageService.getListingCoverage({ userId: PROVIDER_USER, listingId: 12 }, off);
    assert.equal(read.coverageRadiusKm, 10);
    assert.equal(currentDb.state.calls.profileUpdates.length + currentDb.state.calls.listingUpdates.length, 0);
  });

  test('radius: saved to the listing and the requested service, no re-review; above max 400; archived 409', async () => {
    const r = await coverageService.updateListingRadius({ userId: PROVIDER_USER, listingId: 12, data: { coverageRadiusKm: 25 } }, as());
    assert.equal(r.coverageRadiusKm, 25);
    assert.equal(r.listing.status, 'PUBLISHED', 'status unchanged');
    assert.deepEqual(currentDb.state.calls.listingUpdates[0].data, { serviceRadiusKm: 25 });
    assert.equal(currentDb.state.requested[0].coverageRadiusKm, 25);
    await rejectsWith(coverageService.updateListingRadius({ userId: PROVIDER_USER, listingId: 12, data: { coverageRadiusKm: 50.01 } }, as()), 400, 'COVERAGE_RADIUS_ABOVE_MAXIMUM');
    await rejectsWith(coverageService.updateListingRadius({ userId: PROVIDER_USER, listingId: 13, data: { coverageRadiusKm: 5 } }, as()), 409, 'LISTING_ARCHIVED');
  });

  test('a radius saved before the maximum was lowered is kept and flagged, never changed', async () => {
    currentDb.state.listings[0].serviceRadiusKm = dec('45');
    const r = await coverageService.getListingCoverage({ userId: PROVIDER_USER, listingId: 12 }, as({ coverageSettings: SETTINGS({ maxRadiusKm: 30 }) }));
    assert.equal(r.coverageRadiusKm, 45);
    assert.equal(r.radiusAboveCurrentMaximum, true);
    assert.equal(currentDb.state.listings[0].serviceRadiusKm.toString(), '45');
  });

  test('ownership: another provider\'s listing or area is 404; no provider profile is 403', async () => {
    await rejectsWith(coverageService.getListingCoverage({ userId: PROVIDER_USER, listingId: 20 }, as()), 404, 'LISTING_NOT_FOUND');
    await rejectsWith(coverageService.updateListingArea({ userId: PROVIDER_USER, listingId: 12, areaId: 2, data: { radiusKm: 4 } }, as()), 404, 'SERVICE_AREA_NOT_FOUND');
    await rejectsWith(coverageService.deleteListingArea({ userId: PROVIDER_USER, listingId: 12, areaId: 2 }, as()), 404, 'SERVICE_AREA_NOT_FOUND');
    await rejectsWith(coverageService.getOverview({ userId: 77 }, as()), 403, 'PROVIDER_PROFILE_REQUIRED');
    assert.equal(currentDb.state.areas.find((a) => a.id === 2n).radiusKm.toString(), '5');
  });

  test('areas: created for the listing\'s service (circle), limit per listing, duplicates refused, legacy areas separate', async () => {
    const two = as({ coverageSettings: SETTINGS({ maxAreasPerListing: 2 }) });
    const a = await coverageService.createListingArea({ userId: PROVIDER_USER, listingId: 12, data: { areaType: 'PIN_CODE', postalCode: '700091', latitude: 22.58, longitude: 88.42, radiusKm: 3 } }, two);
    assert.equal(a.shape, 'CIRCLE');
    assert.equal(a.areaType, 'PIN_CODE');
    const stored = currentDb.state.areas.find((x) => x.id === BigInt(a.id));
    assert.equal(stored.serviceCatalogId, 7n);
    assert.equal(stored.providerId, 5n);
    assert.ok(currentDb.state.calls.locks >= 1, 'provider row locked for the count check');

    await rejectsWith(coverageService.createListingArea({ userId: PROVIDER_USER, listingId: 12, data: { areaType: 'CITY', city: 'Kolkata', latitude: 22.58, longitude: 88.42, radiusKm: 3 } }, two), 409, 'SERVICE_AREA_DUPLICATE');
    await coverageService.createListingArea({ userId: PROVIDER_USER, listingId: 12, data: { areaType: 'CITY', city: 'Kolkata', latitude: 22.57, longitude: 88.36, radiusKm: 6 } }, two);
    await assert.rejects(coverageService.createListingArea({ userId: PROVIDER_USER, listingId: 12, data: { areaType: 'LOCALITY', label: 'Howrah', latitude: 22.59, longitude: 88.31, radiusKm: 2 } }, two), (e) => {
      assert.equal(e.statusCode, 409);
      assert.equal(e.errorCode, 'SERVICE_AREA_LIMIT');
      assert.deepEqual(e.details, { maxAreasPerListing: 2, areasUsed: 2 });
      return true;
    });
    await rejectsWith(coverageService.createListingArea({ userId: PROVIDER_USER, listingId: 12, data: { areaType: 'CITY', city: 'K', latitude: 22.5, longitude: 88.3, radiusKm: 51 } }, as()), 400, 'COVERAGE_RADIUS_ABOVE_MAXIMUM');

    const list = await coverageService.listListingAreas({ userId: PROVIDER_USER, listingId: 12 }, two);
    assert.equal(list.items.length, 2, 'the legacy provider-wide area is not one of the listing areas');
    assert.equal(list.limit, 2);
    assert.ok(currentDb.state.areas.some((x) => x.id === 1n), 'legacy area preserved');

    const overview = await coverageService.getOverview({ userId: PROVIDER_USER }, two);
    assert.equal(overview.providerWideServiceAreas, 1);
    assert.equal(overview.services.find((s) => s.listingId === 12).additionalServiceAreas, 2);
    assert.equal(overview.services.find((s) => s.listingId === 12).effectiveCentre, null);
  });

  test('maxAreasPerListing 0: Additional Service Areas are turned off', async () => {
    await rejectsWith(
      coverageService.createListingArea({ userId: PROVIDER_USER, listingId: 12, data: { areaType: 'CITY', city: 'K', latitude: 22.5, longitude: 88.3, radiusKm: 3 } }, as({ coverageSettings: SETTINGS({ maxAreasPerListing: 0 }) })),
      409,
      'SERVICE_AREA_LIMIT'
    );
  });

  test('area update: merged values must keep the type label; a kept radius above a lowered max stays; a new one is checked; delete', async () => {
    const a = await coverageService.createListingArea({ userId: PROVIDER_USER, listingId: 12, data: { areaType: 'CITY', city: 'Kolkata', latitude: 22.57, longitude: 88.36, radiusKm: 40 } }, as());
    const lowered = as({ coverageSettings: SETTINGS({ maxRadiusKm: 30, defaultRadiusKm: 10 }) });
    const renamed = await coverageService.updateListingArea({ userId: PROVIDER_USER, listingId: 12, areaId: a.id, data: { city: 'Calcutta' } }, lowered);
    assert.equal(renamed.city, 'Calcutta');
    assert.equal(renamed.radiusKm, 40, 'unchanged radius kept');
    await rejectsWith(coverageService.updateListingArea({ userId: PROVIDER_USER, listingId: 12, areaId: a.id, data: { radiusKm: 35 } }, lowered), 400, 'COVERAGE_RADIUS_ABOVE_MAXIMUM');
    await rejectsWith(coverageService.updateListingArea({ userId: PROVIDER_USER, listingId: 12, areaId: a.id, data: { areaType: 'PIN_CODE' } }, as()), 400, 'VALIDATION_ERROR');
    await rejectsWith(coverageService.updateListingArea({ userId: PROVIDER_USER, listingId: 12, areaId: 1, data: { radiusKm: 3 } }, as()), 404, 'SERVICE_AREA_NOT_FOUND');
    const del = await coverageService.deleteListingArea({ userId: PROVIDER_USER, listingId: 12, areaId: a.id }, as());
    assert.deepEqual(del, { id: a.id, deleted: true });
    await rejectsWith(coverageService.deleteListingArea({ userId: PROVIDER_USER, listingId: 12, areaId: 1 }, as()), 404, 'SERVICE_AREA_NOT_FOUND');
  });

  test('a provider not yet APPROVED is not blocked by the post-approval switch', () => {
    assert.doesNotThrow(() => coverageService.assertUpdatesAllowed({ verificationStatus: 'PENDING' }, SETTINGS({ allowProviderCoverageUpdatesAfterApproval: false })));
    assert.throws(() => coverageService.assertUpdatesAllowed({ verificationStatus: 'APPROVED' }, SETTINGS({ allowProviderCoverageUpdatesAfterApproval: false })), /turned off/);
  });
});

// =================================================================================
describe('Discovery coverage SQL', () => {
  const base = { serviceCatalogId: 7n, lat: 22.5726, lng: 88.3639, excludeUserId: 99n, searchRadiusKm: 10, box: geo.boundingBox(22.5726, 88.3639, 10) };

  test('area candidates use a box of the largest possible area radius (bound parameters)', () => {
    const sql = buildCandidatesSql(base);
    const areaBox = geo.boundingBox(22.5726, 88.3639, rules.COVERAGE_RADIUS_LIMIT_KM);
    for (const v of [areaBox.minLat, areaBox.maxLat, areaBox.minLng, areaBox.maxLng, 10000]) assert.ok(sql.values.includes(v), String(v));
    assert.equal(sql.sql.includes('22.5726'), false, 'coordinates are bound, never concatenated');
    assert.match(sql.sql, /COALESCE\(c\.centre_m, a\.area_m\) AS distance_m/);
  });

  test('listingId narrows to one listing with the same rules (booking check)', () => {
    const one = buildCandidatesSql({ ...base, listingId: 12n, limit: 1 });
    assert.match(one.sql, /AND l\.id = \?/);
    assert.ok(one.values.includes(12n));
    assert.equal(buildCandidatesSql(base).sql.includes('AND l.id = ?'), false);
  });
});

// =================================================================================
describe('HTTP routes (stubbed logins, in-memory Prisma)', () => {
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
      if (payload) req.write(payload);
      req.end();
    });
  const provider = (roles = 'SERVICE_PROVIDER') => ({ 'X-Test-User': String(PROVIDER_USER), 'X-Test-Roles': roles });
  const admin = (who) => ({ 'X-Test-Admin': who });

  test('every coverage route requires login (401 before any lookup)', async () => {
    await withServer(async (server) => {
      for (const [m, p] of [
        ['GET', '/api/provider/coverage'],
        ['PUT', '/api/provider/coverage/base-location'],
        ['PATCH', '/api/provider/services/12/coverage'],
        ['POST', '/api/provider/services/12/service-areas'],
        ['DELETE', '/api/provider/services/12/service-areas/1'],
        ['GET', '/api/admin/settings/provider-coverage'],
        ['PUT', '/api/admin/settings/provider-coverage'],
        ['PATCH', `/api/admin/provider-coverage/${SVC}/services/${SVC}`],
      ]) {
        const r = await call(server, m, p);
        assert.equal(r.status, 401, `${m} ${p}`);
      }
    });
  });

  test('provider routes need the SERVICE_PROVIDER role', async () => {
    await withServer(async (server) => {
      const r = await call(server, 'GET', '/api/provider/coverage', { headers: provider('CUSTOMER') });
      assert.equal(r.status, 403);
      assert.match(JSON.stringify(r.json), /ROLE_REQUIRED/);
    });
  });

  test('provider flow: overview, base location, radius, area CRUD', async () => {
    await withServer(async (server) => {
      let r = await call(server, 'GET', '/api/provider/coverage', { headers: provider() });
      assert.equal(r.status, 200);
      assert.equal(r.json.data.settings.maxRadiusKm, 50);
      assert.equal(r.json.data.baseLocation.isSet, false);

      r = await call(server, 'PUT', '/api/provider/coverage/base-location', { headers: provider(), body: { latitude: 22.5726, longitude: 88.3639, city: 'Kolkata' } });
      assert.equal(r.status, 200);
      assert.equal(r.json.data.baseLocation.isSet, true);
      r = await call(server, 'PUT', '/api/provider/coverage/base-location', { headers: provider(), body: { latitude: 22.5726 } });
      assert.equal(r.status, 400);

      r = await call(server, 'GET', '/api/provider/services/12/coverage', { headers: provider() });
      assert.equal(r.json.data.effectiveCentre, 'BASE_LOCATION');

      r = await call(server, 'PATCH', '/api/provider/services/12/coverage', { headers: provider(), body: { coverageRadiusKm: 60 } });
      assert.equal(r.status, 400);
      r = await call(server, 'PATCH', '/api/provider/services/12/coverage', { headers: provider(), body: { coverageRadiusKm: 15 } });
      assert.equal(r.status, 200);
      assert.equal(r.json.data.coverageRadiusKm, 15);

      r = await call(server, 'POST', '/api/provider/services/12/service-areas', { headers: provider(), body: { areaType: 'LOCALITY', label: 'Salt Lake', latitude: 22.58, longitude: 88.42, radiusKm: 3 } });
      assert.equal(r.status, 201);
      const id = r.json.data.area.id;
      r = await call(server, 'POST', '/api/provider/services/12/service-areas', { headers: provider(), body: { areaType: 'LOCALITY', latitude: 22.58, longitude: 88.42, radiusKm: 3 } });
      assert.equal(r.status, 400, 'LOCALITY needs a label');
      r = await call(server, 'GET', '/api/provider/services/12/service-areas', { headers: provider() });
      assert.equal(r.json.data.items.length, 1);
      r = await call(server, 'PATCH', `/api/provider/services/12/service-areas/${id}`, { headers: provider(), body: { radiusKm: 4 } });
      assert.equal(r.status, 200);
      assert.equal(r.json.data.area.radiusKm, 4);
      r = await call(server, 'DELETE', `/api/provider/services/12/service-areas/${id}`, { headers: provider() });
      assert.equal(r.status, 200);
      r = await call(server, 'GET', '/api/provider/services/20/coverage', { headers: provider() });
      assert.equal(r.status, 404, 'another provider\'s listing');
      r = await call(server, 'GET', '/api/provider/services/abc/coverage', { headers: provider() });
      assert.equal(r.status, 400);
    });
  });

  test('stored switch off -> 403 on provider updates (read via the settings row)', async () => {
    currentDb.state.settingsRow = { settingValue: JSON.stringify(SETTINGS({ allowProviderCoverageUpdatesAfterApproval: false })), updatedAt: new Date(), updatedByAdminId: 1n };
    await withServer(async (server) => {
      const r = await call(server, 'PATCH', '/api/provider/services/12/coverage', { headers: provider(), body: { coverageRadiusKm: 5 } });
      assert.equal(r.status, 403);
      const legacy = await call(server, 'POST', '/api/provider/service-areas', { headers: provider(), body: { label: 'x', latitude: 22.5, longitude: 88.3, radiusKm: 2 } });
      assert.equal(legacy.status, 403, 'the legacy provider-wide area API follows the same switch');
    });
  });

  test('admin settings: services.approve reads, only Super Admin saves, stale version 409', async () => {
    await withServer(async (server) => {
      let r = await call(server, 'GET', '/api/admin/settings/provider-coverage', { headers: admin('other') });
      assert.equal(r.status, 403);
      r = await call(server, 'GET', '/api/admin/settings/provider-coverage', { headers: admin('services') });
      assert.equal(r.status, 200);
      assert.equal(r.json.data.version, 'default');
      assert.equal(r.json.data.canEdit, false);

      const body = { ...SETTINGS({ maxRadiusKm: 40 }), expectedVersion: 'default' };
      r = await call(server, 'PUT', '/api/admin/settings/provider-coverage', { headers: admin('services'), body });
      assert.equal(r.status, 403);
      r = await call(server, 'PUT', '/api/admin/settings/provider-coverage', { headers: admin('super'), body: { ...body, defaultRadiusKm: 45 } });
      assert.equal(r.status, 400, 'default above max');
      r = await call(server, 'PUT', '/api/admin/settings/provider-coverage', { headers: admin('super'), body });
      assert.equal(r.status, 200);
      assert.equal(r.json.data.settings.maxRadiusKm, 40);
      assert.deepEqual(r.json.data.changed, ['maxRadiusKm']);
      assert.equal(audits.at(-1).action, 'PROVIDER_COVERAGE_SETTINGS_UPDATED');
      r = await call(server, 'PUT', '/api/admin/settings/provider-coverage', { headers: admin('super'), body });
      assert.equal(r.status, 409, 'second save with the old version');
    });
  });

  test('admin radius correction needs roles.review', async () => {
    await withServer(async (server) => {
      const path = `/api/admin/provider-coverage/11111111-1111-4111-8111-000000000050/services/${SVC}`;
      let r = await call(server, 'PATCH', path, { headers: admin('services'), body: { coverageRadiusKm: 20 } });
      assert.equal(r.status, 403);
      r = await call(server, 'PATCH', path, { headers: admin('reviewer'), body: { coverageRadiusKm: 201 } });
      assert.equal(r.status, 400);
    });
  });
});
