// Service provider application: profile fields from the app's "Become Service
// Provider" form, and the server-side check of the chosen Service Category /
// Service Catalog services. No database: validators are pure, and the service
// runs against a mocked mysql2 connection (single-database policy).
require('./helpers/setup');

const assert = require('node:assert/strict');
const { test, describe } = require('node:test');
const { profileSchemas, describeFields } = require('../src/validators/roleProfile.validators');
const providerApplication = require('../src/services/providerApplication.service');

const AC_SERVICE = '3f2b6c1e-8a4d-4b7e-9c1a-2d5e6f708192';
const OTHER_SERVICE = '7c9d0e1f-2a3b-4c5d-8e6f-708192a3b4c5';

// Exactly what the Flutter form sends.
const appPayload = () => ({
  fullName: 'Swagata Chatterjee Provider',
  phone: '6290677852',
  serviceCategoryId: 1,
  servicePublicIds: [AC_SERVICE],
  experienceYears: 5,
  serviceArea: 'Andul, Howrah',
  visitCharge: 500,
  address: 'Andul Chowdhury Para Andul Howrah',
  availableTimings: '6 days (10 am to 7 pm)',
  headline: 'I am an AC service mechanic',
  bio: 'AC servicing',
});

// Mocked mysql2 connection: answers SELECTs from `tables`, records every statement.
const mockConn = ({ categories = [], catalog = [] } = {}) => {
  const calls = [];
  return {
    calls,
    async execute(sql, params) {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (sql.includes('FROM categories')) return [categories.filter((c) => c.id === params[0])];
      if (sql.includes('FROM service_catalog')) {
        const wanted = params.map((p) => p.toLowerCase());
        return [catalog.filter((s) => wanted.includes(s.public_id))];
      }
      return [{ affectedRows: 1 }];
    },
  };
};

const expectValidation = async (promise, field) => {
  await assert.rejects(promise, (err) => {
    assert.equal(err.statusCode, 400);
    assert.equal(err.errorCode, 'VALIDATION_ERROR');
    assert.equal(err.details[0].field, `profile.${field}`);
    return true;
  });
};

describe('SERVICE_PROVIDER profile schema', () => {
  const schema = profileSchemas.SERVICE_PROVIDER;

  test('accepts the app form and normalizes it', () => {
    const r = schema.safeParse(appPayload());
    assert.equal(r.success, true, JSON.stringify(r.error?.issues));
    assert.equal(r.data.phone, '+916290677852');
    assert.equal(r.data.visitCharge, '500.00');
    assert.deepEqual(r.data.servicePublicIds, [AC_SERVICE]);
    assert.equal(r.data.serviceCategoryId, 1);
  });

  test('older clients sending only headline / bio / experienceYears still pass', () => {
    assert.equal(schema.safeParse({ headline: 'Electrician', experienceYears: 3 }).success, true);
    assert.equal(schema.safeParse({}).success, true);
  });

  test('still rejects unknown fields', () => {
    const r = schema.safeParse({ ...appPayload(), isAdmin: true });
    assert.equal(r.success, false);
    assert.equal(r.error.issues[0].code, 'unrecognized_keys');
  });

  test('rejects bad ids, bad phones and too many services; de-duplicates ids', () => {
    assert.equal(schema.safeParse({ serviceCategoryId: 0 }).success, false);
    assert.equal(schema.safeParse({ serviceCategoryId: '1' }).success, false);
    assert.equal(schema.safeParse({ servicePublicIds: ['not-a-uuid'] }).success, false);
    assert.equal(schema.safeParse({ phone: '12345' }).success, false);
    const many = Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    assert.equal(schema.safeParse({ servicePublicIds: many }).success, false);
    const dup = schema.safeParse({ servicePublicIds: [AC_SERVICE, AC_SERVICE.toUpperCase()] });
    assert.deepEqual(dup.data.servicePublicIds, [AC_SERVICE]);
  });

  test('GET /api/roles describes the new fields', () => {
    const names = describeFields('SERVICE_PROVIDER').map((f) => f.name);
    for (const n of ['fullName', 'phone', 'serviceCategoryId', 'servicePublicIds', 'serviceArea', 'visitCharge', 'address', 'availableTimings']) {
      assert.ok(names.includes(n), n);
    }
    const list = describeFields('SERVICE_PROVIDER').find((f) => f.name === 'servicePublicIds');
    assert.equal(list.maxItems, 50);
  });
});

describe('resolveServiceSelection (server-side check of the chosen category / services)', () => {
  const tables = {
    categories: [{ id: 1 }], // only ACTIVE SERVICE categories are returned by the real query
    catalog: [
      { id: 11, public_id: AC_SERVICE, category_id: 1 },
      { id: 22, public_id: OTHER_SERVICE, category_id: 2 },
    ],
  };

  test('no selection in the payload: nothing to do', async () => {
    const conn = mockConn(tables);
    assert.equal(await providerApplication.resolveServiceSelection(conn, { headline: 'x' }), null);
    assert.equal(conn.calls.length, 0);
  });

  test('valid category + services resolve to catalog row ids', async () => {
    const conn = mockConn(tables);
    const r = await providerApplication.resolveServiceSelection(conn, { serviceCategoryId: 1, servicePublicIds: [AC_SERVICE] });
    assert.deepEqual(r, { categoryId: 1, catalogIds: [11] });
    // Only active SERVICE categories and ACTIVE + published services are considered.
    assert.match(conn.calls[0].sql, /category_type = 'SERVICE' AND is_active = 1/);
    assert.match(conn.calls[1].sql, /status = 'ACTIVE' AND is_published = 1/);
  });

  test('category without services is allowed (empty selection)', async () => {
    const r = await providerApplication.resolveServiceSelection(mockConn(tables), { serviceCategoryId: 1 });
    assert.deepEqual(r, { categoryId: 1, catalogIds: [] });
  });

  test('services without a category are rejected', async () => {
    await expectValidation(
      providerApplication.resolveServiceSelection(mockConn(tables), { servicePublicIds: [AC_SERVICE] }),
      'serviceCategoryId'
    );
  });

  test('unknown, inactive or non-SERVICE category is rejected', async () => {
    await expectValidation(
      providerApplication.resolveServiceSelection(mockConn(tables), { serviceCategoryId: 99, servicePublicIds: [] }),
      'serviceCategoryId'
    );
  });

  test('unpublished / inactive / unknown service is rejected', async () => {
    const missing = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    await expectValidation(
      providerApplication.resolveServiceSelection(mockConn(tables), { serviceCategoryId: 1, servicePublicIds: [missing] }),
      'servicePublicIds'
    );
  });

  test('a service from another category is rejected', async () => {
    await expectValidation(
      providerApplication.resolveServiceSelection(mockConn(tables), {
        serviceCategoryId: 1,
        servicePublicIds: [AC_SERVICE, OTHER_SERVICE],
      }),
      'servicePublicIds'
    );
  });
});

describe('replaceRequestedServices', () => {
  test('replaces the stored selection of one application', async () => {
    const conn = mockConn();
    await providerApplication.replaceRequestedServices(conn, 7, [11, 12]);
    assert.equal(conn.calls.length, 2);
    assert.match(conn.calls[0].sql, /^DELETE FROM provider_requested_services WHERE provider_profile_id = \?$/);
    assert.deepEqual(conn.calls[0].params, [7]);
    assert.match(conn.calls[1].sql, /^INSERT INTO provider_requested_services \(provider_profile_id, service_catalog_id, coverage_radius_km\)/);
    // No radius chosen: NULL (the Admin default applies when the listing is created).
    assert.deepEqual(conn.calls[1].params, [7, 11, null, 7, 12, null]);
  });

  test('stores the coverage radius chosen for each service (Phase 6.9)', async () => {
    const conn = mockConn();
    await providerApplication.replaceRequestedServices(conn, 7, [11, 12], new Map([['12', 7.5]]));
    assert.deepEqual(conn.calls[1].params, [7, 11, null, 7, 12, 7.5]);
  });

  test('an empty selection only clears', async () => {
    const conn = mockConn();
    await providerApplication.replaceRequestedServices(conn, 7, []);
    assert.equal(conn.calls.length, 1);
  });
});

describe('syncApprovedProviderListings & reconciliation', () => {
  const { computeServicesSection } = require('../src/services/admin/dashboard.service');

  test('buildInitialListingValues preserves visitCharge as FIXED and falls back to catalog', () => {
    const catalog = {
      service_catalog_id: 1,
      category_id: 2,
      name: 'AC Repair & Servicing',
      description: 'Full AC service',
      pricing_type: 'QUOTE',
      price: null,
      currency: 'INR',
    };
    const withCharge = providerApplication.buildInitialListingValues(
      { visit_charge: '200.00', headline: 'AC pro', bio: 'I am an AC mechanic' },
      catalog
    );
    assert.equal(withCharge.pricingModel, 'FIXED');
    assert.equal(withCharge.basePrice, '200.00');
    assert.equal(withCharge.description, 'I am an AC mechanic');
    assert.equal(withCharge.status, 'PENDING_APPROVAL');

    const zeroCharge = providerApplication.buildInitialListingValues({ visit_charge: 0 }, catalog);
    assert.equal(zeroCharge.pricingModel, 'FREE');
    assert.equal(zeroCharge.basePrice, null);

    const noCharge = providerApplication.buildInitialListingValues({ visit_charge: null }, { ...catalog, pricing_type: 'HOURLY', price: '350.00' });
    assert.equal(noCharge.pricingModel, 'HOURLY');
    assert.equal(noCharge.basePrice, '350.00');
  });

  test('syncApprovedProviderListings creates PENDING_APPROVAL listing and prevents duplicates on retry', async () => {
    const inserted = [];
    const existingPairs = new Set();
    const conn = {
      async execute(sql, params) {
        if (sql.includes('FROM provider_profiles WHERE id = ?')) {
          return [[{ id: 1, service_category_id: 2, headline: 'AC pro', bio: 'AC mechanic', visit_charge: '200.00' }]];
        }
        if (sql.includes('FROM provider_requested_services prs')) {
          return [[
            {
              service_catalog_id: 1,
              category_id: 2,
              name: 'AC Repair & Servicing',
              description: 'Catalog desc',
              pricing_type: 'QUOTE',
              price: null,
              currency: 'INR',
              catalog_status: 'ACTIVE',
              is_published: 1,
              category_type: 'SERVICE',
              category_is_active: 1,
            },
            {
              service_catalog_id: 99,
              category_id: 2,
              name: 'Unpublished Service',
              description: null,
              pricing_type: 'QUOTE',
              price: null,
              currency: 'INR',
              catalog_status: 'ACTIVE',
              is_published: 0,
              category_type: 'SERVICE',
              category_is_active: 1,
            },
          ]];
        }
        if (sql.includes('FROM service_listings WHERE provider_id = ?')) {
          const key = `${params[0]}:${params[1]}`;
          return [existingPairs.has(key) ? [{ id: 10 }] : []];
        }
        if (sql.includes('INSERT IGNORE INTO service_listings')) {
          const key = `${params[0]}:${params[2]}`;
          if (existingPairs.has(key)) return [{ affectedRows: 0 }];
          existingPairs.add(key);
          inserted.push(params);
          return [{ affectedRows: 1 }];
        }
        return [[]];
      },
    };

    const opts = { coverageSettings: { defaultRadiusKm: 10, maxRadiusKm: 50, maxAreasPerListing: 5, allowProviderCoverageUpdatesAfterApproval: true } };
    const first = await providerApplication.syncApprovedProviderListings(conn, 1, opts);
    assert.equal(first.createdCount, 1);
    assert.equal(first.skippedCount, 1);
    assert.equal(inserted.length, 1);
    assert.equal(inserted[0][7], 'FIXED');
    assert.equal(inserted[0][8], '200.00');
    assert.equal(inserted[0][10], 'PENDING_APPROVAL');
    assert.equal(inserted[0][11], 10, 'no radius chosen: the Admin default radius');

    // Second call (repeated approval / retry) creates nothing
    const second = await providerApplication.syncApprovedProviderListings(conn, 1, opts);
    assert.deepEqual(second, { createdCount: 0, skippedCount: 2, created: [] });
    assert.equal(inserted.length, 1);

    // Phase 6.9: the coverage settings are required (never guessed).
    await assert.rejects(providerApplication.syncApprovedProviderListings(conn, 1), /coverageSettings/);
  });

  test('computeServicesSection returns distinct counts and handles empty tables', async () => {
    const empty = await computeServicesSection(async () => ({}));
    assert.deepEqual(empty, {
      total: 0,
      active: 0,
      pendingApproval: 0,
      activeCategories: 0,
      activeServices: 0,
      activeProviderListings: 0,
    });

    const populated = await computeServicesSection(async (sql) => {
      if (sql.includes('active_categories')) return { active_categories: 2 };
      if (sql.includes('active_services')) return { active_services: 5 };
      return { total: 4, pending_approval: 1, active_provider_listings: 3 };
    });
    assert.deepEqual(populated, {
      total: 4,
      active: 5,
      pendingApproval: 1,
      activeCategories: 2,
      activeServices: 5,
      activeProviderListings: 3,
    });
  });
});
