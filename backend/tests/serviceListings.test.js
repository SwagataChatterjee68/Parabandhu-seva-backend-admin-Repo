// Phase 6.3: ServiceCatalog <-> ServiceListing relationship.
// Database-free: validators, shared rules, and the provider/admin services with
// MOCKED Prisma clients, plus unauthenticated route checks (rejected before any
// database lookup). Nothing here connects to parabandhu_seva.
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-only-jwt-secret-not-used-anywhere-else-0123456789abcdef';

const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');

const rules = require('../src/services/serviceListing.rules');
const providerService = require('../src/services/providerListing.service');
const adminListings = require('../src/services/admin/serviceListings.service');
const catalogService = require('../src/services/admin/serviceCatalog.service');
const providerValidators = require('../src/validators/provider.validators');
const adminValidators = require('../src/validators/adminService.validators');
const errorHandler = require('../src/middleware/errorHandler');

const SVC = '22222222-2222-4222-8222-000000000001';
const dec = (v) => ({ toFixed: (n) => Number(v).toFixed(n), toString: () => String(v) });

const catalogRow = (over = {}) => ({
  id: 7n,
  publicId: SVC,
  name: 'AC Repair',
  slug: 'ac-repair',
  description: 'Split and window AC',
  imageUrl: null,
  pricingType: 'FIXED',
  price: dec('499'),
  currency: 'INR',
  status: 'ACTIVE',
  isPublished: true,
  category: { id: 3n, name: 'Appliances', slug: 'appliances', isActive: true, categoryType: 'SERVICE' },
  ...over,
});

const listingRow = (over = {}) => ({
  id: 12n,
  providerId: 5n,
  serviceCatalogId: 7n,
  categoryId: 3n,
  serviceType: 'LOCAL',
  title: 'AC servicing',
  slug: 'ac-servicing-abcd1234',
  description: 'Home AC servicing',
  pricingModel: 'FIXED',
  basePrice: dec('450'),
  currency: 'INR',
  status: 'PENDING_APPROVAL',
  approvalNote: null,
  approvedBy: null,
  approvedAt: null,
  latitude: null,
  longitude: null,
  serviceRadiusKm: dec('10'),
  createdAt: new Date('2026-12-14T10:00:00Z'),
  updatedAt: new Date('2026-12-14T10:00:00Z'),
  serviceCatalog: catalogRow(),
  provider: { id: 5n, verificationStatus: 'APPROVED', user: { publicId: '11111111-1111-4111-8111-000000000005', fullName: 'Test Provider' } },
  ...over,
});

// Mock Prisma: a provider (user 50 -> profile 5) and an in-memory listing store.
const makePrisma = ({ catalog = catalogRow(), listings = [listingRow()], profile = { id: 5n, verificationStatus: 'APPROVED' } } = {}) => {
  const store = listings.map((l) => ({ ...l }));
  const calls = { create: [], updateMany: [], findMany: [], count: [] };
  const matches = (row, where = {}) =>
    Object.entries(where).every(([k, v]) => (typeof v === 'bigint' || typeof v === 'string' ? row[k] === v : true));
  const prisma = {
    // No stored provider_coverage row: the documented defaults apply (default 10 km, max 50 km).
    platformSetting: { findUnique: async () => null },
    providerProfile: {
      findUnique: async ({ where }) => (profile && where.userId === 50n ? profile : null),
    },
    serviceCatalog: {
      findUnique: async ({ where }) => (catalog && where.publicId === catalog.publicId ? catalog : null),
      findMany: async (args) => {
        calls.findMany.push(args);
        return catalog ? [catalog] : [];
      },
      count: async () => (catalog ? 1 : 0),
    },
    serviceListing: {
      findFirst: async ({ where }) => store.find((r) => matches(r, where)) || null,
      findUnique: async ({ where }) => store.find((r) => r.id === where.id) || null,
      findMany: async (args) => {
        calls.findMany.push(args);
        return store.filter((r) => matches(r, args.where));
      },
      count: async (args) => {
        calls.count.push(args);
        return store.filter((r) => matches(r, args.where)).length;
      },
      create: async ({ data }) => {
        calls.create.push(data);
        if (store.some((r) => r.providerId === data.providerId && r.serviceCatalogId === data.serviceCatalogId)) {
          const err = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        const row = listingRow({ ...data, id: 99n, serviceCatalog: catalog });
        store.push(row);
        return row;
      },
      updateMany: async ({ where, data }) => {
        calls.updateMany.push({ where, data });
        const row = store.find((r) => matches(r, where));
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  };
  return { prisma, calls, store };
};

const rejectsWith = (fn, status, code) =>
  assert.rejects(fn, (err) => {
    assert.equal(err.statusCode, status, `expected HTTP ${status}, got ${err.statusCode} (${err.errorCode || err.message})`);
    if (code) assert.equal(err.errorCode, code);
    return true;
  });

describe('Validators', () => {
  test('create listing: servicePublicId + pricingModel required, unknown fields and currency rejected', () => {
    const ok = providerValidators.createListingBody.safeParse({ servicePublicId: SVC, pricingModel: 'FIXED', basePrice: 450 });
    assert.equal(ok.success, true);
    assert.equal(ok.data.basePrice, '450.00');
    assert.equal(providerValidators.createListingBody.safeParse({ servicePublicId: SVC }).success, false);
    assert.equal(providerValidators.createListingBody.safeParse({ servicePublicId: 'nope', pricingModel: 'FREE' }).success, false);
    assert.equal(providerValidators.createListingBody.safeParse({ servicePublicId: SVC, pricingModel: 'FREE', currency: 'USD' }).success, false);
    assert.equal(providerValidators.createListingBody.safeParse({ servicePublicId: SVC, pricingModel: 'FIXED', basePrice: -1 }).success, false);
    assert.equal(providerValidators.createListingBody.safeParse({ servicePublicId: SVC, pricingModel: 'QUOTE', serviceRadiusKm: 0 }).success, false);
    assert.equal(providerValidators.createListingBody.safeParse({ servicePublicId: SVC, pricingModel: 'QUOTE', latitude: 91 }).success, false);
  });

  test('update listing cannot change the catalog service; status actions are an enum', () => {
    assert.equal(providerValidators.updateListingBody.safeParse({}).success, false);
    assert.equal(providerValidators.updateListingBody.safeParse({ servicePublicId: SVC }).success, false);
    assert.equal(providerValidators.updateListingBody.safeParse({ title: 'New title' }).success, true);
    assert.equal(providerValidators.listingStatusBody.safeParse({ action: 'PAUSE' }).success, true);
    assert.equal(providerValidators.listingStatusBody.safeParse({ action: 'PUBLISH' }).success, false);
    assert.equal(providerValidators.listingParams.safeParse({ serviceId: 'abc' }).success, false);
  });

  test('admin decision body', () => {
    assert.equal(adminValidators.listingDecisionBody.safeParse({ decision: 'APPROVE' }).success, true);
    assert.equal(adminValidators.listingDecisionBody.safeParse({ decision: 'ACTIVATE' }).success, false);
    assert.equal(adminValidators.listingDecisionBody.safeParse({ decision: 'REJECT', note: 'x'.repeat(501) }).success, false);
    assert.equal(adminValidators.listingDecisionBody.safeParse({ decision: 'REJECT', note: '   ' }).data.note, undefined);
  });
});

describe('Shared rules', () => {
  test('catalog eligibility: active, published, active SERVICE category', () => {
    assert.deepEqual(rules.catalogEligibility(catalogRow()), { eligible: true, reasons: [] });
    assert.deepEqual(rules.catalogEligibility(catalogRow({ status: 'INACTIVE' })).reasons, ['CATALOG_INACTIVE']);
    assert.deepEqual(rules.catalogEligibility(catalogRow({ isPublished: false })).reasons, ['CATALOG_UNPUBLISHED']);
    assert.deepEqual(
      rules.catalogEligibility(catalogRow({ category: { id: 3n, isActive: false, categoryType: 'SERVICE' } })).reasons,
      ['CATEGORY_INACTIVE']
    );
    assert.deepEqual(
      rules.catalogEligibility(catalogRow({ category: { id: 3n, isActive: true, categoryType: 'PRODUCT' } })).reasons,
      ['CATEGORY_NOT_SERVICE']
    );
  });

  test('pricing rules for FIXED / HOURLY / QUOTE / FREE are reported on basePrice', () => {
    assert.doesNotThrow(() => rules.validateListingPricing('FIXED', '10.00'));
    assert.doesNotThrow(() => rules.validateListingPricing('QUOTE', null));
    assert.doesNotThrow(() => rules.validateListingPricing('QUOTE', '5.00'));
    assert.doesNotThrow(() => rules.validateListingPricing('FREE', null));
    for (const [model, price] of [['FIXED', null], ['HOURLY', null], ['FREE', '1.00']]) {
      assert.throws(() => rules.validateListingPricing(model, price), (err) => err.details[0].field === 'basePrice');
    }
  });

  test('location: latitude and longitude together; radius (0, 200]', () => {
    assert.doesNotThrow(() => rules.validateLocation({ latitude: 22.5, longitude: 88.3, serviceRadiusKm: 200 }));
    assert.throws(() => rules.validateLocation({ latitude: 22.5 }));
    assert.throws(() => rules.validateLocation({ serviceRadiusKm: 201 }));
  });

  test('DTO keeps provider pricing separate from catalog default pricing', () => {
    const dto = rules.toListingDto(listingRow(), { includeProvider: true });
    assert.deepEqual(dto.pricing, { pricingModel: 'FIXED', basePrice: '450.00', currency: 'INR' });
    assert.deepEqual(dto.catalog.defaultPricing, { pricingType: 'FIXED', price: '499.00', currency: 'INR' });
    assert.equal(dto.catalog.eligibleForListings, true);
    assert.equal(dto.provider.verificationStatus, 'APPROVED');
    assert.equal(rules.toListingDto(listingRow()).provider, undefined, 'provider details are admin-only');
  });
});

describe('Provider listing service (mocked Prisma)', () => {
  test('create: PENDING_APPROVAL, category/currency from catalog, pricing ONLY from provider', async () => {
    const { prisma, calls } = makePrisma({ listings: [] });
    const dto = await providerService.create(
      { userId: 50, data: { servicePublicId: SVC, pricingModel: 'HOURLY', basePrice: '200.00' } },
      { prisma }
    );
    const data = calls.create[0];
    assert.equal(data.status, 'PENDING_APPROVAL');
    assert.equal(data.providerId, 5n);
    assert.equal(data.serviceCatalogId, 7n);
    assert.equal(data.categoryId, 3n);
    assert.equal(data.currency, 'INR');
    assert.equal(data.pricingModel, 'HOURLY');
    assert.equal(data.basePrice, '200.00', 'catalog price 499 must not be copied');
    assert.equal(data.title, 'AC Repair', 'title defaults to the catalog name');
    assert.equal(data.description, 'Split and window AC');
    assert.equal(data.serviceType, 'LOCAL');
    assert.match(data.slug, /^ac-repair-[0-9a-f]{8}$/);
    assert.equal(data.serviceRadiusKm, 10, 'no radius given: the Admin default radius is used');
    assert.equal(dto.status, 'PENDING_APPROVAL');
  });

  test('create: a radius above the Admin maximum is refused, never capped (Phase 6.9)', async () => {
    const coverageSettings = { defaultRadiusKm: 10, maxRadiusKm: 25, maxAreasPerListing: 5, allowProviderCoverageUpdatesAfterApproval: true };
    const { prisma, calls } = makePrisma({ listings: [] });
    await rejectsWith(
      () => providerService.create({ userId: 50, data: { servicePublicId: SVC, pricingModel: 'QUOTE', serviceRadiusKm: 30 } }, { prisma, coverageSettings }),
      400,
      'COVERAGE_RADIUS_ABOVE_MAXIMUM'
    );
    assert.equal(calls.create.length, 0);
    await providerService.create({ userId: 50, data: { servicePublicId: SVC, pricingModel: 'QUOTE', serviceRadiusKm: 25 } }, { prisma, coverageSettings });
    assert.equal(calls.create[0].serviceRadiusKm, 25, 'a radius equal to the maximum is allowed');
  });

  test('create: FIXED without a price is rejected (no fallback to the catalog price)', async () => {
    const { prisma, calls } = makePrisma({ listings: [] });
    await rejectsWith(() => providerService.create({ userId: 50, data: { servicePublicId: SVC, pricingModel: 'FIXED' } }, { prisma }), 400, 'VALIDATION_ERROR');
    assert.equal(calls.create.length, 0);
  });

  test('create: inactive, unpublished or missing catalog services are refused', async () => {
    for (const catalog of [catalogRow({ status: 'INACTIVE' }), catalogRow({ isPublished: false })]) {
      const { prisma, calls } = makePrisma({ catalog, listings: [] });
      await rejectsWith(
        () => providerService.create({ userId: 50, data: { servicePublicId: SVC, pricingModel: 'QUOTE' } }, { prisma }),
        409,
        'SERVICE_CATALOG_UNAVAILABLE'
      );
      assert.equal(calls.create.length, 0);
    }
    const { prisma } = makePrisma({ catalog: null, listings: [] });
    await rejectsWith(() => providerService.create({ userId: 50, data: { servicePublicId: SVC, pricingModel: 'QUOTE' } }, { prisma }), 404, 'SERVICE_NOT_FOUND');
  });

  test('create: a second listing for the same catalog service is 409', async () => {
    const { prisma } = makePrisma();
    await rejectsWith(
      () => providerService.create({ userId: 50, data: { servicePublicId: SVC, pricingModel: 'QUOTE' } }, { prisma }),
      409,
      'LISTING_ALREADY_EXISTS'
    );
  });

  test('a user without a provider profile gets 403', async () => {
    const { prisma } = makePrisma({ profile: null });
    await rejectsWith(() => providerService.listOwn({ userId: 50, query: {} }, { prisma }), 403, 'PROVIDER_PROFILE_REQUIRED');
  });

  test('ownership: list/get/update only ever query the signed-in provider', async () => {
    const other = listingRow({ id: 13n, providerId: 6n });
    const { prisma, calls } = makePrisma({ listings: [listingRow(), other] });
    const list = await providerService.listOwn({ userId: 50, query: {} }, { prisma });
    assert.equal(calls.findMany.at(-1).where.providerId, 5n);
    assert.deepEqual(list.items.map((i) => i.id), [12]);
    await rejectsWith(() => providerService.getOwn({ userId: 50, listingId: 13 }, { prisma }), 404, 'LISTING_NOT_FOUND');
    await rejectsWith(() => providerService.update({ userId: 50, listingId: 13, data: { title: 'Hijack' } }, { prisma }), 404, 'LISTING_NOT_FOUND');
    assert.equal(calls.updateMany.length, 0);
  });

  test('editing a PUBLISHED listing sends it back to PENDING_APPROVAL and clears approval', async () => {
    const { prisma, calls } = makePrisma({ listings: [listingRow({ status: 'PUBLISHED', approvedBy: 1n, approvedAt: new Date() })] });
    const res = await providerService.update({ userId: 50, listingId: 12, data: { basePrice: '475.00' } }, { prisma });
    const { where, data } = calls.updateMany[0];
    assert.deepEqual(where, { id: 12n, providerId: 5n, status: 'PUBLISHED' });
    assert.equal(data.status, 'PENDING_APPROVAL');
    assert.equal(data.approvedBy, null);
    assert.equal(data.approvedAt, null);
    assert.equal(data.basePrice, '475.00');
    assert.equal(res.resubmitted, true);
  });

  test('editing a PENDING listing keeps its status; switching to FREE clears the price', async () => {
    const { prisma, calls } = makePrisma();
    const res = await providerService.update({ userId: 50, listingId: 12, data: { pricingModel: 'FREE' } }, { prisma });
    const { data } = calls.updateMany[0];
    assert.equal(data.status, undefined);
    assert.equal(data.pricingModel, 'FREE');
    assert.equal(data.basePrice, null);
    assert.equal(res.resubmitted, false);
    await rejectsWith(
      () => providerService.update({ userId: 50, listingId: 12, data: { pricingModel: 'FREE', basePrice: '5.00' } }, { prisma }),
      400,
      'VALIDATION_ERROR'
    );
  });

  test('re-review after edit is refused when the catalog service is no longer available', async () => {
    const { prisma, calls } = makePrisma({ listings: [listingRow({ status: 'PUBLISHED', serviceCatalog: catalogRow({ isPublished: false }) })] });
    await rejectsWith(() => providerService.update({ userId: 50, listingId: 12, data: { title: 'Better title' } }, { prisma }), 409, 'SERVICE_CATALOG_UNAVAILABLE');
    assert.equal(calls.updateMany.length, 0);
  });

  test('status actions: PAUSE, RESUME (only if approved before), SUBMIT, invalid transitions', async () => {
    let m = makePrisma({ listings: [listingRow({ status: 'PUBLISHED', approvedAt: new Date() })] });
    assert.equal((await providerService.changeStatus({ userId: 50, listingId: 12, action: 'PAUSE' }, { prisma: m.prisma })).status, 'PAUSED');
    assert.equal((await providerService.changeStatus({ userId: 50, listingId: 12, action: 'RESUME' }, { prisma: m.prisma })).status, 'PUBLISHED');

    m = makePrisma({ listings: [listingRow({ status: 'PAUSED', approvedAt: null })] });
    await rejectsWith(() => providerService.changeStatus({ userId: 50, listingId: 12, action: 'RESUME' }, { prisma: m.prisma }), 409, 'LISTING_NOT_APPROVED');

    m = makePrisma({ listings: [listingRow({ status: 'PAUSED', approvedAt: new Date(), serviceCatalog: catalogRow({ status: 'INACTIVE' }) })] });
    await rejectsWith(() => providerService.changeStatus({ userId: 50, listingId: 12, action: 'RESUME' }, { prisma: m.prisma }), 409, 'SERVICE_CATALOG_UNAVAILABLE');

    m = makePrisma({ listings: [listingRow({ status: 'REJECTED', approvalNote: 'Fix it' })] });
    const submitted = await providerService.changeStatus({ userId: 50, listingId: 12, action: 'SUBMIT' }, { prisma: m.prisma });
    assert.equal(submitted.status, 'PENDING_APPROVAL');
    assert.equal(m.calls.updateMany[0].data.approvalNote, null);

    m = makePrisma();
    await rejectsWith(() => providerService.changeStatus({ userId: 50, listingId: 12, action: 'PAUSE' }, { prisma: m.prisma }), 409, 'INVALID_LISTING_TRANSITION');
  });

  test('a concurrent status change is reported as 409 instead of overwriting', async () => {
    const { prisma } = makePrisma({ listings: [listingRow({ status: 'PUBLISHED', approvedAt: new Date() })] });
    prisma.serviceListing.updateMany = async () => ({ count: 0 });
    await rejectsWith(() => providerService.changeStatus({ userId: 50, listingId: 12, action: 'PAUSE' }, { prisma }), 409, 'LISTING_STATUS_CHANGED');
  });

  test('catalog lookup only asks for ACTIVE + published services in active SERVICE categories', async () => {
    const { prisma, calls } = makePrisma();
    const res = await providerService.listAvailableCatalog({ q: 'AC', page: 1, pageSize: 10 }, { prisma });
    const { where } = calls.findMany[0];
    assert.equal(where.status, 'ACTIVE');
    assert.equal(where.isPublished, true);
    assert.deepEqual(where.category, { isActive: true, categoryType: 'SERVICE' });
    assert.equal(res.items[0].defaultPricing.price, '499.00');
  });
});

describe('Admin listing review (mocked Prisma)', () => {
  const admin = { adminUserId: 1, permissions: ['services.approve'] };

  test('list: listings of one catalog service with provider and catalog pricing apart', async () => {
    const { prisma, calls } = makePrisma();
    const res = await adminListings.listForService({ publicId: SVC, query: { status: 'PENDING_APPROVAL' } }, { prisma });
    assert.equal(calls.findMany[0].where.serviceCatalogId, 7n);
    assert.equal(calls.findMany[0].where.status, 'PENDING_APPROVAL');
    assert.equal(res.service.defaultPricing.price, '499.00');
    assert.equal(res.items[0].pricing.basePrice, '450.00');
    assert.equal(res.items[0].provider.fullName, 'Test Provider');
    await rejectsWith(() => adminListings.listForService({ publicId: '22222222-2222-4222-8222-000000000009', query: {} }, { prisma }), 404, 'SERVICE_NOT_FOUND');
  });

  test('APPROVE: PENDING -> PUBLISHED, records approver, audit-logged', async () => {
    const { prisma, calls } = makePrisma();
    const audits = [];
    const dto = await adminListings.decide(
      { admin, actorUserId: 77, listingId: 12, decision: 'APPROVE' },
      { prisma, audit: async (e) => audits.push(e) }
    );
    const { where, data } = calls.updateMany[0];
    assert.deepEqual(where, { id: 12n, status: 'PENDING_APPROVAL' });
    assert.equal(data.status, 'PUBLISHED');
    assert.equal(data.approvedBy, 77n);
    assert.ok(data.approvedAt instanceof Date);
    assert.equal(dto.status, 'PUBLISHED');
    assert.equal(audits[0].action, 'SERVICE_LISTING_APPROVED');
    assert.equal(audits[0].targetId, 12);
  });

  test('APPROVE is refused when the listing radius is above the CURRENT maximum (no capping)', async () => {
    const coverageSettings = { defaultRadiusKm: 5, maxRadiusKm: 8, maxAreasPerListing: 5, allowProviderCoverageUpdatesAfterApproval: true };
    const { prisma, calls, store } = makePrisma();
    await assert.rejects(
      () => adminListings.decide({ admin, actorUserId: 77, listingId: 12, decision: 'APPROVE' }, { prisma, coverageSettings, audit: async () => {} }),
      (err) => {
        assert.equal(err.statusCode, 409);
        assert.equal(err.errorCode, 'COVERAGE_RADIUS_ABOVE_MAXIMUM');
        assert.equal(err.details.maxRadiusKm, 8);
        assert.equal(err.details.services[0].serviceName, 'AC Repair');
        assert.equal(err.details.services[0].savedRadiusKm, 10);
        return true;
      }
    );
    assert.equal(calls.updateMany.length, 0, 'no status change');
    assert.equal(store[0].serviceRadiusKm.toString(), '10', 'the saved radius is untouched');
  });

  test('APPROVE is refused for an unavailable catalog service or an unapproved provider', async () => {
    let m = makePrisma({ listings: [listingRow({ serviceCatalog: catalogRow({ status: 'INACTIVE' }) })] });
    await rejectsWith(() => adminListings.decide({ admin, actorUserId: 77, listingId: 12, decision: 'APPROVE' }, { prisma: m.prisma, audit: async () => {} }), 409, 'SERVICE_CATALOG_UNAVAILABLE');
    m = makePrisma({ listings: [listingRow({ provider: { id: 5n, verificationStatus: 'SUSPENDED', user: null } })] });
    await rejectsWith(() => adminListings.decide({ admin, actorUserId: 77, listingId: 12, decision: 'APPROVE' }, { prisma: m.prisma, audit: async () => {} }), 409, 'PROVIDER_NOT_APPROVED');
    m = makePrisma({ listings: [listingRow({ status: 'PUBLISHED' })] });
    await rejectsWith(() => adminListings.decide({ admin, actorUserId: 77, listingId: 12, decision: 'APPROVE' }, { prisma: m.prisma, audit: async () => {} }), 409, 'INVALID_LISTING_TRANSITION');
    assert.equal(m.calls.updateMany.length, 0);
  });

  test('REJECT needs a note and can deactivate a PUBLISHED listing', async () => {
    const { prisma, calls } = makePrisma({ listings: [listingRow({ status: 'PUBLISHED', approvedAt: new Date() })] });
    await rejectsWith(() => adminListings.decide({ admin, actorUserId: 77, listingId: 12, decision: 'REJECT' }, { prisma, audit: async () => {} }), 400, 'VALIDATION_ERROR');
    const dto = await adminListings.decide({ admin, actorUserId: 77, listingId: 12, decision: 'REJECT', note: 'Misleading photos' }, { prisma, audit: async () => {} });
    assert.equal(calls.updateMany[0].data.status, 'REJECTED');
    assert.equal(dto.approval.note, 'Misleading photos');
  });
});

describe('Catalog guard', () => {
  test('a catalog service with provider listings cannot move to another category', async () => {
    const existing = { ...catalogRow(), categoryId: 3n };
    const prisma = {
      serviceCatalog: { findUnique: async () => existing, update: async () => assert.fail('must not update') },
      category: { findFirst: async () => ({ id: 4n, name: 'Other', slug: 'other', isActive: true }) },
      serviceListing: { count: async ({ where }) => (where.serviceCatalogId === 7n ? 2 : 0) },
    };
    await rejectsWith(
      () => catalogService.update({ admin: { adminUserId: 1 }, publicId: SVC, data: { categoryId: 4 } }, { prisma, audit: async () => {} }),
      409,
      'SERVICE_HAS_LISTINGS'
    );
  });
});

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

  test('provider and admin listing routes require authentication', async () => {
    await withServer(async (server) => {
      for (const [method, path, body] of [
        ['GET', '/api/provider/service-catalog'],
        ['GET', '/api/provider/services'],
        ['POST', '/api/provider/services', { servicePublicId: SVC, pricingModel: 'QUOTE' }],
        ['PATCH', '/api/provider/services/12', { title: 'x' }],
        ['POST', '/api/provider/services/12/status', { action: 'PAUSE' }],
        ['GET', `/api/admin/services/${SVC}/listings`],
        ['GET', '/api/admin/service-listings'],
        ['GET', '/api/admin/service-listings/12'],
        ['POST', '/api/admin/service-listings/12/decision', { decision: 'APPROVE' }],
      ]) {
        const res = await call(server, method, path, body);
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.json.success, false);
      }
    });
  });

  test('adminListings.listAll and getById return counts, filters, and detail (mocked Prisma)', async () => {
    const detailRow = listingRow({
      id: 25n,
      status: 'PENDING_APPROVAL',
      pricingModel: 'FIXED',
      basePrice: dec('200'),
      serviceListingImages: [{ id: 1n, imageUrl: 'https://cdn.example.com/ac.jpg', sortOrder: 0 }],
      provider: {
        id: 1n,
        verificationStatus: 'APPROVED',
        displayName: 'Swagata Chatterjee Provider',
        headline: 'AC mechanic',
        bio: 'I am an AC mechanic',
        experienceYears: 2,
        serviceArea: 'Andul',
        availableTimings: '10 am to 7 pm',
        user: { publicId: 'user-1', fullName: 'Swagata Chatterjee' },
      },
    });
    let capturedWhere;
    const prisma = {
      serviceListing: {
        findMany: async ({ where }) => {
          capturedWhere = where;
          return [detailRow];
        },
        count: async (arg) => {
          if (!arg) return 5;
          if (arg.where?.status === 'PENDING_APPROVAL') return 2;
          return 1;
        },
        findUnique: async ({ where }) => (where.id === 25n ? detailRow : null),
      },
    };

    const parsed = adminValidators.allServiceListingsQuery.parse({
      q: 'Swagata',
      categoryId: '3',
      servicePublicId: SVC,
      status: 'PENDING_APPROVAL',
      sort: 'updatedAt_desc',
      page: '1',
      pageSize: '20',
    });
    const listRes = await adminListings.listAll({ query: parsed }, { prisma });
    assert.equal(listRes.items.length, 1);
    assert.deepEqual(listRes.counts, { total: 5, pendingApproval: 2 });
    assert.equal(capturedWhere.status, 'PENDING_APPROVAL');
    assert.equal(capturedWhere.categoryId, 3n);
    assert.deepEqual(capturedWhere.serviceCatalog, { publicId: SVC });
    assert.equal(capturedWhere.OR.length, 4);

    const detail = await adminListings.getById({ listingId: 25 }, { prisma });
    assert.equal(detail.provider.displayName, 'Swagata Chatterjee Provider');
    assert.equal(detail.provider.experienceYears, 2);
    assert.equal(detail.images.length, 1);
    assert.equal(detail.pricing.basePrice, '200.00');
    assert.equal(detail.catalog.defaultPricing.price, '499.00');

    await assert.rejects(() => adminListings.getById({ listingId: 999 }, { prisma }), (err) => err.statusCode === 404 && err.errorCode === 'LISTING_NOT_FOUND');
  });
});
