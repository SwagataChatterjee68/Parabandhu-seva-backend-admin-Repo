// Non-destructive unit & HTTP route-level tests for Admin Service Categories & Service Catalog.
// Uses mocked Prisma clients — never writes to or modifies parabandhu_seva or parabandhu_seva_test.
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-only-jwt-secret-not-used-anywhere-else-0123456789abcdef';

const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');

const categoriesService = require('../src/services/admin/serviceCategories.service');
const catalogService = require('../src/services/admin/serviceCatalog.service');
const validators = require('../src/validators/adminService.validators');
const { requirePermission } = require('../src/middleware/auth');
const { validate } = require('../src/middleware/validate');
const errorHandler = require('../src/middleware/errorHandler');
const ApiError = require('../src/utils/ApiError');

const noopAudit = async () => {};
const adminCtx = { adminUserId: 1, roles: ['SUPER_ADMIN'], permissions: ['services.approve'], isSuperAdmin: true };
const makeFakeDecimal = (v) => ({ toFixed: (n) => Number(v).toFixed(n) });

const httpCall = (server, method, path, { headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const { port } = server.address();
    const h = { ...headers };
    let payload;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      h['content-type'] = 'application/json';
      h['content-length'] = Buffer.byteLength(payload);
    }
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: h, agent: false }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });

describe('Admin Service Validators', () => {
  test('category create/update/status validation rejects invalid inputs and unknown fields', () => {
    assert.equal(validators.createCategoryBody.safeParse({ name: 'Home Cleaning' }).success, true);
    assert.equal(validators.createCategoryBody.safeParse({ name: 'A' }).success, false);
    assert.equal(validators.createCategoryBody.safeParse({ name: 'Cleaning', extra: 1 }).success, false);
    assert.equal(validators.createCategoryBody.safeParse({ name: 'Cleaning', slug: 'Bad Slug!' }).success, false);
    assert.equal(validators.updateCategoryBody.safeParse({}).success, false);
    assert.equal(validators.categoryStatusBody.safeParse({ isActive: 'yes' }).success, false);
    assert.equal(validators.categoryIdParams.safeParse({ id: 'abc' }).success, false);
    assert.equal(validators.categoryIdParams.safeParse({ id: '12' }).success, true);
  });

  test('service create/update/publish/status validation enforces schema rules', () => {
    const valid = validators.createServiceBody.safeParse({
      name: 'AC Repair',
      categoryId: 5,
      pricingType: 'FIXED',
      price: 499,
      currency: 'inr',
      imageUrl: 'https://cdn.example.com/ac.jpg',
    });
    assert.equal(valid.success, true);
    assert.equal(valid.data.currency, 'INR');
    assert.equal(valid.data.price, '499.00');

    assert.equal(validators.createServiceBody.safeParse({ name: 'AC', categoryId: 5, price: -10 }).success, false);
    assert.equal(validators.createServiceBody.safeParse({ name: 'AC', categoryId: 5, currency: 'IN' }).success, false);
    assert.equal(validators.createServiceBody.safeParse({ name: 'AC', categoryId: 5, pricingType: 'INVALID' }).success, false);
    assert.equal(validators.createServiceBody.safeParse({ name: 'AC', categoryId: 5, imageUrl: 'ftp://bad.com/a.jpg' }).success, false);
    assert.equal(validators.servicePublicIdParams.safeParse({ publicId: 'not-a-uuid' }).success, false);
    assert.equal(validators.servicePublishBody.safeParse({ isPublished: true }).success, true);
    assert.equal(validators.serviceStatusBody.safeParse({ status: 'PAUSED' }).success, false);
  });
});

describe('HTTP Route-Level Authorization', () => {
  test('real app rejects unauthenticated requests to Service Module routes with 401 AUTH_REQUIRED', async () => {
    const app = require('../src/app');
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const r1 = await httpCall(server, 'GET', '/api/admin/services');
      assert.equal(r1.status, 401);
      assert.equal(r1.json.code, 'AUTH_REQUIRED');

      const r2 = await httpCall(server, 'POST', '/api/admin/service-categories', { body: { name: 'Test' } });
      assert.equal(r2.status, 401);
      assert.equal(r2.json.code, 'AUTH_REQUIRED');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('route middleware enforces services.approve (403 without permission, 200 with permission or SUPER_ADMIN)', async () => {
    const router = express();
    router.use(express.json());
    router.use((req, res, next) => {
      const mode = req.headers['x-test-admin'];
      if (!mode) return next(new ApiError(401, 'Authentication required', undefined, 'AUTH_REQUIRED'));
      if (mode === 'no-perm') req.admin = { adminUserId: 2, roles: ['MODERATOR'], permissions: ['users.view'], isSuperAdmin: false };
      if (mode === 'with-perm') req.admin = { adminUserId: 3, roles: ['MODERATOR'], permissions: ['services.approve'], isSuperAdmin: false };
      if (mode === 'super') req.admin = { adminUserId: 1, roles: ['SUPER_ADMIN'], permissions: [], isSuperAdmin: true };
      next();
    });
    router.get('/services', requirePermission('services.approve'), validate({ query: validators.serviceListQuery }), (req, res) => {
      res.json({ success: true, data: { items: [] } });
    });
    router.use(errorHandler);

    const server = await new Promise((resolve) => {
      const s = router.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const unauth = await httpCall(server, 'GET', '/services');
      assert.equal(unauth.status, 401);

      const denied = await httpCall(server, 'GET', '/services', { headers: { 'x-test-admin': 'no-perm' } });
      assert.equal(denied.status, 403);
      assert.equal(denied.json.code, 'PERMISSION_DENIED');

      const allowed = await httpCall(server, 'GET', '/services', { headers: { 'x-test-admin': 'with-perm' } });
      assert.equal(allowed.status, 200);

      const superAllowed = await httpCall(server, 'GET', '/services', { headers: { 'x-test-admin': 'super' } });
      assert.equal(superAllowed.status, 200);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('Service Categories Service (Mocked Prisma)', () => {
  test('list filters strictly by categoryType=SERVICE and paginates', async () => {
    let capturedWhere;
    const mockPrisma = {
      category: {
        findMany: async ({ where }) => {
          capturedWhere = where;
          return [{ id: 1n, parentId: null, categoryType: 'SERVICE', name: 'Plumbing', slug: 'plumbing', description: null, sortOrder: 1, isActive: true }];
        },
        count: async () => 1,
      },
    };

    const res = await categoriesService.list({ q: 'Plumb', isActive: true, page: 1, pageSize: 10 }, { prisma: mockPrisma });
    assert.equal(capturedWhere.categoryType, 'SERVICE');
    assert.equal(capturedWhere.isActive, true);
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0].id, 1);
    assert.deepEqual(res.pagination, { page: 1, pageSize: 10, total: 1 });
  });

  test('prevents direct self-parenting, 2-level cycles, and multi-level cycles; allows valid parent', async () => {
    // Tree: 1 (root) -> 2 -> 3
    const nodes = new Map([
      [1n, { id: 1n, parentId: null, categoryType: 'SERVICE', name: 'Root', slug: 'root', isActive: true }],
      [2n, { id: 2n, parentId: 1n, categoryType: 'SERVICE', name: 'Child', slug: 'child', isActive: true }],
      [3n, { id: 3n, parentId: 2n, categoryType: 'SERVICE', name: 'Grandchild', slug: 'grandchild', isActive: true }],
      [4n, { id: 4n, parentId: null, categoryType: 'SERVICE', name: 'Other', slug: 'other', isActive: true }],
    ]);

    const mockPrisma = {
      category: {
        findFirst: async ({ where }) => {
          const n = nodes.get(where.id);
          if (!n || (where.categoryType && n.categoryType !== where.categoryType)) return null;
          return n;
        },
        update: async ({ where, data }) => ({ ...nodes.get(where.id), ...data }),
      },
      $transaction: async (fn) => fn(mockPrisma),
    };

    // Direct self-parenting: 1 -> 1
    await assert.rejects(
      () => categoriesService.update({ admin: adminCtx, id: 1, data: { parentId: 1 } }, { prisma: mockPrisma, audit: noopAudit }),
      (err) => err.statusCode === 400 && err.errorCode === 'INVALID_PARENT_CATEGORY'
    );

    // 2-level cycle: 1 -> 2 (since 2 -> 1)
    await assert.rejects(
      () => categoriesService.update({ admin: adminCtx, id: 1, data: { parentId: 2 } }, { prisma: mockPrisma, audit: noopAudit }),
      (err) => err.statusCode === 400 && err.errorCode === 'CATEGORY_CYCLE_DETECTED'
    );

    // Multi-level cycle: 1 -> 3 (since 3 -> 2 -> 1)
    await assert.rejects(
      () => categoriesService.update({ admin: adminCtx, id: 1, data: { parentId: 3 } }, { prisma: mockPrisma, audit: noopAudit }),
      (err) => err.statusCode === 400 && err.errorCode === 'CATEGORY_CYCLE_DETECTED'
    );

    // Valid parent assignment: 4 -> 2
    const updated = await categoriesService.update(
      { admin: adminCtx, id: 4, data: { parentId: 2 } },
      { prisma: mockPrisma, audit: noopAudit }
    );
    assert.equal(updated.parentId, 2);
  });

  test('update handles duplicate slug (P2002), non-SERVICE category (404), and invalid parent (400)', async () => {
    const missingPrisma = { category: { findFirst: async () => null } };
    await assert.rejects(
      () => categoriesService.update({ admin: adminCtx, id: 50, data: { name: 'X' } }, { prisma: missingPrisma, audit: noopAudit }),
      (err) => err.statusCode === 404 && err.errorCode === 'CATEGORY_NOT_FOUND'
    );

    const badParentPrisma = {
      category: {
        findFirst: async ({ where }) => (where.id === 1n ? { id: 1n, categoryType: 'SERVICE', slug: 'a' } : null),
      },
    };
    await assert.rejects(
      () => categoriesService.update({ admin: adminCtx, id: 1, data: { parentId: 999 } }, { prisma: badParentPrisma, audit: noopAudit }),
      (err) => err.statusCode === 400 && err.errorCode === 'INVALID_PARENT_CATEGORY'
    );

    const dupPrisma = {
      category: {
        findFirst: async () => ({ id: 1n, categoryType: 'SERVICE', slug: 'a' }),
        update: async () => {
          const e = new Error('Dup');
          e.code = 'P2002';
          throw e;
        },
      },
      $transaction: async (fn) => fn(dupPrisma),
    };
    await assert.rejects(
      () => categoriesService.update({ admin: adminCtx, id: 1, data: { slug: 'taken' } }, { prisma: dupPrisma, audit: noopAudit }),
      (err) => err.statusCode === 409 && err.errorCode === 'CATEGORY_SLUG_EXISTS'
    );
  });

  test('deactivating a category unpublishes its published ServiceCatalog records inside a transaction', async () => {
    let updateManyArgs = null;
    let txUsed = false;
    const catRow = { id: 7n, parentId: null, categoryType: 'SERVICE', name: 'Cleaning', slug: 'cleaning', description: null, sortOrder: 0, isActive: true };

    const mockPrisma = {
      category: {
        findFirst: async () => catRow,
        update: async ({ data }) => ({ ...catRow, ...data }),
      },
      serviceCatalog: {
        updateMany: async (args) => {
          updateManyArgs = args;
          return { count: 3 };
        },
      },
      $transaction: async (fn) => {
        txUsed = true;
        return fn(mockPrisma);
      },
    };

    const res = await categoriesService.setStatus({ admin: adminCtx, id: 7, isActive: false }, { prisma: mockPrisma, audit: noopAudit });
    assert.equal(txUsed, true);
    assert.equal(res.isActive, false);
    assert.deepEqual(updateManyArgs, {
      where: { categoryId: 7n, isPublished: true },
      data: { isPublished: false, publishedAt: null },
    });
  });

  test('getById and remove enforce SERVICE type and block deletion when in use', async () => {
    const notServicePrisma = { category: { findFirst: async () => null } };
    await assert.rejects(
      () => categoriesService.getById(99, { prisma: notServicePrisma }),
      (err) => err.statusCode === 404 && err.errorCode === 'CATEGORY_NOT_FOUND'
    );

    const inUsePrisma = {
      category: {
        findFirst: async () => ({ id: 5n, categoryType: 'SERVICE', slug: 'plumbing' }),
        count: async () => 0,
      },
      serviceCatalog: { count: async () => 2 },
      serviceListing: { count: async () => 0 },
    };
    await assert.rejects(
      () => categoriesService.remove({ admin: adminCtx, id: 5 }, { prisma: inUsePrisma, audit: noopAudit }),
      (err) => err.statusCode === 409 && err.errorCode === 'CATEGORY_IN_USE'
    );
  });
});

describe('Service Catalog Service (Mocked Prisma)', () => {
  test('create generates publicId server-side, validates SERVICE category, and sets publishedAt when published', async () => {
    const mockPrisma = {
      category: {
        findFirst: async ({ where }) => (where.id === 3n ? { id: 3n, name: 'Electrical', slug: 'electrical', isActive: true } : null),
      },
      serviceCatalog: {
        create: async ({ data }) => ({
          id: 101n,
          ...data,
          price: data.price ? makeFakeDecimal(data.price) : null,
          createdAt: new Date(),
          updatedAt: new Date(),
          category: { id: 3n, name: 'Electrical', slug: 'electrical', isActive: true },
        }),
      },
    };

    const created = await catalogService.create(
      {
        admin: adminCtx,
        data: {
          name: 'Fan Installation',
          categoryId: 3,
          pricingType: 'FIXED',
          price: '350.00',
          currency: 'INR',
          status: 'ACTIVE',
          isPublished: true,
        },
      },
      { prisma: mockPrisma, audit: noopAudit }
    );

    assert.match(created.publicId, /^[0-9a-f-]{36}$/);
    assert.equal(created.slug, 'fan-installation');
    assert.equal(created.price, '350.00');
    assert.equal(created.isPublished, true);
    assert.ok(created.publishedAt instanceof Date);
  });

  test('update handles FIXED->FREE, HOURLY->QUOTE, ACTIVE->INACTIVE, duplicate slug, and invalid category', async () => {
    const existingRow = {
      id: 10n,
      publicId: '11111111-1111-4111-8111-111111111111',
      categoryId: 3n,
      name: 'AC Servicing',
      slug: 'ac-servicing',
      description: null,
      imageUrl: null,
      pricingType: 'FIXED',
      price: makeFakeDecimal('500.00'),
      currency: 'INR',
      status: 'ACTIVE',
      isPublished: true,
      publishedAt: new Date('2026-12-10T00:00:00Z'),
      createdAt: new Date(),
      updatedAt: new Date(),
      category: { id: 3n, name: 'Electrical', slug: 'electrical', isActive: true },
    };

    const mockPrisma = {
      category: {
        findFirst: async ({ where }) => (where.id === 3n ? existingRow.category : null),
      },
      serviceCatalog: {
        findUnique: async () => existingRow,
        update: async ({ data }) => ({
          ...existingRow,
          ...data,
          price: data.price !== undefined ? (data.price === null ? null : makeFakeDecimal(data.price)) : existingRow.price,
        }),
      },
    };

    // FIXED -> FREE clears price
    const freeRes = await catalogService.update(
      { admin: adminCtx, publicId: existingRow.publicId, data: { pricingType: 'FREE' } },
      { prisma: mockPrisma, audit: noopAudit }
    );
    assert.equal(freeRes.pricingType, 'FREE');
    assert.equal(freeRes.price, null);

    // HOURLY -> QUOTE (optional price allowed)
    const quoteRes = await catalogService.update(
      { admin: adminCtx, publicId: existingRow.publicId, data: { pricingType: 'QUOTE', price: null } },
      { prisma: mockPrisma, audit: noopAudit }
    );
    assert.equal(quoteRes.pricingType, 'QUOTE');
    assert.equal(quoteRes.price, null);

    // ACTIVE -> INACTIVE clears isPublished & publishedAt
    const inactiveRes = await catalogService.update(
      { admin: adminCtx, publicId: existingRow.publicId, data: { status: 'INACTIVE' } },
      { prisma: mockPrisma, audit: noopAudit }
    );
    assert.equal(inactiveRes.status, 'INACTIVE');
    assert.equal(inactiveRes.isPublished, false);
    assert.equal(inactiveRes.publishedAt, null);

    // Invalid category during update
    await assert.rejects(
      () => catalogService.update({ admin: adminCtx, publicId: existingRow.publicId, data: { categoryId: 999 } }, { prisma: mockPrisma, audit: noopAudit }),
      (err) => err.statusCode === 400 && err.errorCode === 'INVALID_CATEGORY'
    );

    // Duplicate slug during update
    const dupUpdatePrisma = {
      ...mockPrisma,
      serviceCatalog: {
        ...mockPrisma.serviceCatalog,
        update: async () => {
          const e = new Error('Dup');
          e.code = 'P2002';
          throw e;
        },
      },
    };
    await assert.rejects(
      () => catalogService.update({ admin: adminCtx, publicId: existingRow.publicId, data: { slug: 'taken' } }, { prisma: dupUpdatePrisma, audit: noopAudit }),
      (err) => err.statusCode === 409 && err.errorCode === 'SERVICE_SLUG_EXISTS'
    );
  });

  test('publish/unpublish lifecycle and deactivating clears publishedAt', async () => {
    const baseRow = {
      id: 10n,
      publicId: '11111111-1111-4111-8111-111111111111',
      categoryId: 3n,
      name: 'Wiring Check',
      slug: 'wiring-check',
      description: null,
      imageUrl: null,
      pricingType: 'QUOTE',
      price: null,
      currency: 'INR',
      status: 'ACTIVE',
      isPublished: false,
      publishedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      category: { id: 3n, name: 'Electrical', slug: 'electrical', isActive: true },
    };

    const mockPrisma = {
      serviceCatalog: {
        findUnique: async () => baseRow,
        update: async ({ data }) => ({ ...baseRow, ...data }),
      },
    };

    const pub = await catalogService.setPublish(
      { admin: adminCtx, publicId: baseRow.publicId, isPublished: true },
      { prisma: mockPrisma, audit: noopAudit }
    );
    assert.equal(pub.isPublished, true);
    assert.ok(pub.publishedAt instanceof Date);

    const unpub = await catalogService.setPublish(
      { admin: adminCtx, publicId: baseRow.publicId, isPublished: false },
      { prisma: mockPrisma, audit: noopAudit }
    );
    assert.equal(unpub.isPublished, false);
    assert.equal(unpub.publishedAt, null);

    const deactivated = await catalogService.setStatus(
      { admin: adminCtx, publicId: baseRow.publicId, status: 'INACTIVE' },
      { prisma: mockPrisma, audit: noopAudit }
    );
    assert.equal(deactivated.status, 'INACTIVE');
    assert.equal(deactivated.isPublished, false);
    assert.equal(deactivated.publishedAt, null);
  });

  test('list supports search, category/status/isPublished filters, sorting, and pagination', async () => {
    let capturedArgs;
    const mockPrisma = {
      serviceCatalog: {
        findMany: async (args) => {
          capturedArgs = args;
          return [];
        },
        count: async () => 0,
      },
    };

    const res = await catalogService.list(
      { q: 'AC', categoryId: 3, status: 'ACTIVE', isPublished: true, sort: 'name_asc', page: 2, pageSize: 15 },
      { prisma: mockPrisma }
    );

    assert.equal(capturedArgs.where.categoryId, 3n);
    assert.equal(capturedArgs.where.status, 'ACTIVE');
    assert.equal(capturedArgs.where.isPublished, true);
    assert.equal(capturedArgs.skip, 15);
    assert.equal(capturedArgs.take, 15);
    assert.deepEqual(capturedArgs.orderBy, [{ name: 'asc' }, { id: 'asc' }]);
    assert.deepEqual(res.pagination, { page: 2, pageSize: 15, total: 0 });
  });
});

describe('Phase 6.14 Service Details Management', () => {
  const publicCatalog = require('../src/services/catalog.service');

  test('validates includedServices, excludedServices, structured additionalCharges, termsAndConditions, and serviceInstructions', () => {
    const valid = validators.createServiceBody.parse({
      name: 'AC Repair',
      categoryId: 1,
      pricingType: 'QUOTE',
      includedServices: ['  AC inspection ', 'Basic servicing'],
      excludedServices: ['Spare parts'],
      additionalCharges: [{ title: 'Gas Refill', description: 'Charged separately' }, { title: 'PCB Repair' }],
      termsAndConditions: '  15 days warranty  ',
      serviceInstructions: '',
    });
    assert.deepEqual(valid.includedServices, ['AC inspection', 'Basic servicing']);
    assert.deepEqual(valid.excludedServices, ['Spare parts']);
    assert.deepEqual(valid.additionalCharges, [
      { title: 'Gas Refill', description: 'Charged separately' },
      { title: 'PCB Repair', description: null },
    ]);
    assert.equal(valid.termsAndConditions, '15 days warranty');
    assert.equal(valid.serviceInstructions, null);

    // Rejects string items in additionalCharges, price field on additionalCharges, empty items, >50 items
    assert.equal(validators.createServiceBody.safeParse({ name: 'AC', categoryId: 1, additionalCharges: ['Gas Refill'] }).success, false);
    assert.equal(
      validators.createServiceBody.safeParse({ name: 'AC', categoryId: 1, additionalCharges: [{ title: 'Gas', price: 500 }] }).success,
      false
    );
    assert.equal(validators.createServiceBody.safeParse({ name: 'AC', categoryId: 1, includedServices: ['   '] }).success, false);
    assert.equal(
      validators.createServiceBody.safeParse({ name: 'AC', categoryId: 1, includedServices: Array.from({ length: 51 }, (_, i) => `Item ${i}`) }).success,
      false
    );
    assert.equal(
      validators.createServiceBody.safeParse({ name: 'AC', categoryId: 1, termsAndConditions: 'x'.repeat(10001) }).success,
      false
    );
  });

  test('Admin create/update persists service details and Customer GET returns complete details without Admin price or internal id', async () => {
    const stored = {
      id: 10n,
      publicId: '11111111-1111-4111-8111-000000000010',
      categoryId: 2n,
      name: 'AC Repair & Servicing',
      slug: 'ac-repair-servicing',
      description: 'Split & window AC',
      includedServices: null,
      excludedServices: null,
      additionalCharges: null,
      termsAndConditions: null,
      serviceInstructions: null,
      imageUrl: null,
      pricingType: 'FIXED',
      price: { toFixed: () => '499.00', toString: () => '499.00' },
      currency: 'INR',
      status: 'ACTIVE',
      isPublished: true,
      publishedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      category: { id: 2n, name: 'AC Repair', slug: 'ac-repair', isActive: true },
    };

    const mockPrisma = {
      category: { findFirst: async () => ({ id: 2n, name: 'AC Repair', slug: 'ac-repair', isActive: true }) },
      serviceListing: { count: async () => 0 },
      serviceCatalog: {
        create: async ({ data }) => {
          Object.assign(stored, data);
          return { ...stored };
        },
        findUnique: async ({ where }) => (where.slug ? null : { ...stored }),
        findFirst: async ({ where }) => (where.status === 'ACTIVE' && stored.isPublished ? { ...stored } : null),
        update: async ({ data }) => {
          Object.assign(stored, data);
          return { ...stored };
        },
      },
    };
    const noopAudit = async () => {};
    const adminCtx = { adminUserId: 1 };

    const created = await catalogService.create(
      {
        admin: adminCtx,
        data: validators.createServiceBody.parse({
          name: 'AC Repair & Servicing',
          categoryId: 2,
          pricingType: 'FIXED',
          price: 499,
          isPublished: true,
          includedServices: ['AC inspection'],
          excludedServices: ['Spare parts'],
          additionalCharges: [{ title: 'Gas Refill', description: 'Charged separately' }],
          termsAndConditions: '15 days warranty',
          serviceInstructions: 'Keep power on',
        }),
      },
      { prisma: mockPrisma, audit: noopAudit }
    );
    assert.deepEqual(created.includedServices, ['AC inspection']);
    assert.deepEqual(created.additionalCharges, [{ title: 'Gas Refill', description: 'Charged separately' }]);

    // Update clears optional fields
    const updated = await catalogService.update(
      {
        admin: adminCtx,
        publicId: stored.publicId,
        data: validators.updateServiceBody.parse({
          includedServices: ['AC inspection', 'Filter cleaning'],
          termsAndConditions: null,
        }),
      },
      { prisma: mockPrisma, audit: noopAudit }
    );
    assert.deepEqual(updated.includedServices, ['AC inspection', 'Filter cleaning']);
    assert.equal(updated.termsAndConditions, null);

    // Customer GET returns complete details, pricingType, [] for empty arrays, NO price, NO catalog internal id
    const cust = await publicCatalog.getService(stored.publicId, { prisma: mockPrisma });
    assert.deepEqual(cust.includedServices, ['AC inspection', 'Filter cleaning']);
    assert.deepEqual(cust.excludedServices, ['Spare parts']);
    assert.deepEqual(cust.additionalCharges, [{ title: 'Gas Refill', description: 'Charged separately' }]);
    assert.equal(cust.termsAndConditions, null);
    assert.equal(cust.serviceInstructions, 'Keep power on');
    assert.equal(cust.pricingType, 'FIXED');
    assert.equal(cust.price, undefined);
    assert.equal(cust.id, undefined);

    // Inactive/unpublished service returns 404
    stored.isPublished = false;
    await assert.rejects(() => publicCatalog.getService(stored.publicId, { prisma: mockPrisma }), (e) => e.statusCode === 404);
  });

  test('Provider app token cannot access Admin Service Catalog mutation endpoints (401)', async () => {
    const { signAccessToken } = require('../src/utils/tokens');
    const config = require('../src/config/env');
    const appToken = signAccessToken({ userPublicId: 'u-prov', sessionPublicId: 's-prov', audience: config.auth.appAudience });
    const app = express();
    app.use(express.json());
    app.use('/api/admin', require('../src/routes/admin.routes'));
    app.use(errorHandler);
    await new Promise((resolve) => {
      const server = app.listen(0, '127.0.0.1', async () => {
        try {
          const res = await httpCall(server, 'POST', '/api/admin/services', {
            headers: { authorization: `Bearer ${appToken}`, 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Hack', categoryId: 1 }),
          });
          assert.equal(res.status, 401);
        } finally {
          server.close(resolve);
        }
      });
    });
  });
});
