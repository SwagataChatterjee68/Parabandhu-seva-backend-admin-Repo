// Non-destructive unit & HTTP route-level tests for Admin Local Jobs (job categories + jobs).
// Uses mocked Prisma clients - never writes to or modifies parabandhu_seva or parabandhu_seva_test.
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-only-jwt-secret-not-used-anywhere-else-0123456789abcdef';

const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');

const categoriesService = require('../src/services/admin/jobCategories.service');
const jobsService = require('../src/services/admin/jobs.service');
const validators = require('../src/validators/adminJob.validators');
const { requirePermission } = require('../src/middleware/auth');
const { validate } = require('../src/middleware/validate');
const errorHandler = require('../src/middleware/errorHandler');
const ApiError = require('../src/utils/ApiError');

const admin = { adminUserId: 9, roles: ['MODERATOR'], permissions: ['jobs.manage'], isSuperAdmin: false };
const futureDate = () => new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const pastDate = () => new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);

/** Records every audit entry instead of writing it. */
const auditLog = () => {
  const entries = [];
  const audit = async (e) => entries.push(e);
  return { entries, audit };
};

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

const validJob = (over = {}) => ({
  title: 'Delivery boy for grocery shop',
  description: 'Deliver groceries within 3 km on a cycle or bike.',
  categoryId: 4,
  companyName: 'Maa Tara Stores',
  contactPhone: '9876543210',
  jobType: 'FULL_TIME',
  ...over,
});

/** A stored job row as Prisma returns it (with the service's include). */
const jobRow = (over = {}) => ({
  id: 11n,
  publicId: '11111111-1111-4111-8111-111111111111',
  employerId: null,
  categoryId: 4n,
  companyName: 'Maa Tara Stores',
  contactName: null,
  contactPhone: '+919876543210',
  contactEmail: null,
  title: 'Delivery boy',
  description: 'Deliver groceries within 3 km.',
  jobType: 'FULL_TIME',
  workplaceType: 'ONSITE',
  vacancies: 2,
  minExperienceYears: null,
  salaryMin: { toFixed: () => '9000.00' },
  salaryMax: { toFixed: () => '12000.00' },
  salaryPeriod: 'MONTHLY',
  currency: 'INR',
  address: null,
  locality: 'Salt Lake',
  city: 'Kolkata',
  state: 'West Bengal',
  pincode: '700091',
  applicationDeadline: null,
  status: 'DRAFT',
  rejectionReason: null,
  publishedAt: null,
  createdByAdminId: 9n,
  createdAt: new Date('2026-12-14T06:00:00Z'),
  updatedAt: new Date('2026-12-14T06:00:00Z'),
  category: { id: 4n, name: 'Delivery Partner', slug: 'delivery-partner', isActive: true },
  employer: null,
  createdByAdmin: { user: { fullName: 'Asha Admin' } },
  _count: { jobApplications: 0 },
  ...over,
});

/** A Prisma mock whose job.update merges the data into the stored row. */
const jobPrisma = (row, { category = { id: 4n, name: 'Delivery Partner', isActive: true } } = {}) => {
  const calls = { update: [], create: [], delete: [] };
  return {
    calls,
    category: { findFirst: async () => category },
    job: {
      findUnique: async () => row,
      update: async ({ data }) => {
        calls.update.push(data);
        return { ...row, ...data };
      },
      create: async ({ data }) => {
        calls.create.push(data);
        return jobRow({ ...data, id: 12n, category: { ...category, slug: 'delivery-partner' } });
      },
      delete: async (args) => {
        calls.delete.push(args);
        return row;
      },
    },
  };
};

describe('Admin Job Validators', () => {
  test('job category bodies: name rules, slug format and unknown fields', () => {
    assert.equal(validators.createJobCategoryBody.safeParse({ name: 'Driver' }).success, true);
    assert.equal(validators.createJobCategoryBody.safeParse({ name: 'D' }).success, false);
    assert.equal(validators.createJobCategoryBody.safeParse({ name: 'Driver', slug: 'Bad Slug' }).success, false);
    assert.equal(validators.createJobCategoryBody.safeParse({ name: 'Driver', parentId: 2 }).success, false);
    assert.equal(validators.updateJobCategoryBody.safeParse({}).success, false);
    assert.equal(validators.jobCategoryStatusBody.safeParse({ isActive: 'no' }).success, false);
  });

  test('create job: defaults, normalised phone and money, DRAFT by default', () => {
    const r = validators.createJobBody.safeParse(validJob({ salaryMin: 9000, salaryMax: '12000' }));
    assert.equal(r.success, true, JSON.stringify(r.error?.issues));
    assert.equal(r.data.status, 'DRAFT');
    assert.equal(r.data.vacancies, 1);
    assert.equal(r.data.workplaceType, 'ONSITE');
    assert.equal(r.data.salaryPeriod, 'MONTHLY');
    assert.equal(r.data.salaryMin, '9000.00');
    assert.equal(r.data.contactPhone, '+919876543210');
  });

  test('create job: contact, salary range, deadline, PIN code and status rules', () => {
    const issues = (body) => validators.createJobBody.safeParse(body).error?.issues.map((i) => i.path.join('.')) ?? [];
    assert.deepEqual(issues(validJob({ contactPhone: undefined })), ['contactPhone']);
    assert.ok(validators.createJobBody.safeParse(validJob({ contactPhone: undefined, contactEmail: 'hr@shop.example.com' })).success);
    assert.deepEqual(issues(validJob({ salaryMin: 15000, salaryMax: 9000 })), ['salaryMax']);
    assert.deepEqual(issues(validJob({ applicationDeadline: pastDate() })), ['applicationDeadline']);
    assert.ok(validators.createJobBody.safeParse(validJob({ applicationDeadline: futureDate() })).success);
    assert.ok(issues(validJob({ applicationDeadline: '2026-02-30' })).includes('applicationDeadline'));
    assert.deepEqual(issues(validJob({ pincode: '12345' })), ['pincode']);
    assert.deepEqual(issues(validJob({ status: 'CLOSED' })), ['status']);
    assert.deepEqual(issues(validJob({ companyName: undefined })), ['companyName']);
    assert.deepEqual(issues(validJob({ vacancies: 0 })), ['vacancies']);
    assert.deepEqual(issues(validJob({ contactPhone: '123' })), ['contactPhone']);
    assert.equal(validators.createJobBody.safeParse(validJob({ employerId: 3 })).success, false, 'unknown fields are rejected');
  });

  test('update, status and list query', () => {
    assert.equal(validators.updateJobBody.safeParse({}).success, false);
    assert.equal(validators.updateJobBody.safeParse({ status: 'PUBLISHED' }).success, false, 'status changes go through /status');
    assert.equal(validators.updateJobBody.safeParse({ contactEmail: '' }).data.contactEmail, null);
    assert.equal(validators.jobStatusBody.safeParse({ status: 'PENDING_APPROVAL' }).success, false);
    assert.equal(validators.jobStatusBody.safeParse({ status: 'REJECTED', reason: 'Fake company' }).success, true);
    assert.equal(validators.jobListQuery.safeParse({ source: 'ADMIN', status: 'PUBLISHED', sort: 'deadline' }).success, true);
    assert.equal(validators.jobListQuery.safeParse({ status: 'OPEN' }).success, false);
    assert.equal(validators.jobPublicIdParams.safeParse({ publicId: 'nope' }).success, false);
  });
});

describe('HTTP Route-Level Authorization (jobs)', () => {
  test('real app: Local Jobs routes require an admin session (401 AUTH_REQUIRED)', async () => {
    const app = require('../src/app');
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      for (const [method, path] of [
        ['GET', '/api/admin/jobs'],
        ['POST', '/api/admin/jobs'],
        ['GET', '/api/admin/job-categories'],
        ['POST', '/api/admin/job-categories/defaults'],
      ]) {
        const r = await httpCall(server, method, path, { body: method === 'POST' ? {} : undefined });
        assert.equal(r.status, 401, `${method} ${path}`);
        assert.equal(r.json.code, 'AUTH_REQUIRED');
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('jobs.manage is required (403 without it; allowed with it or as SUPER_ADMIN)', async () => {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      const mode = req.headers['x-test-admin'];
      if (mode === 'no-perm') req.admin = { adminUserId: 2, roles: ['MODERATOR'], permissions: ['services.approve'], isSuperAdmin: false };
      if (mode === 'with-perm') req.admin = admin;
      if (mode === 'super') req.admin = { adminUserId: 1, roles: ['SUPER_ADMIN'], permissions: [], isSuperAdmin: true };
      next();
    });
    app.post('/jobs', requirePermission('jobs.manage'), validate({ body: validators.createJobBody }), (req, res) => res.json({ ok: true }));
    app.use(errorHandler);
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      assert.equal((await httpCall(server, 'POST', '/jobs', { headers: { 'x-test-admin': 'no-perm' }, body: validJob() })).status, 403);
      assert.equal((await httpCall(server, 'POST', '/jobs', { headers: { 'x-test-admin': 'with-perm' }, body: validJob() })).status, 200);
      assert.equal((await httpCall(server, 'POST', '/jobs', { headers: { 'x-test-admin': 'super' }, body: validJob() })).status, 200);
      const bad = await httpCall(server, 'POST', '/jobs', { headers: { 'x-test-admin': 'super' }, body: validJob({ contactPhone: undefined }) });
      assert.equal(bad.status, 400);
      assert.equal(bad.json.code, 'VALIDATION_ERROR');
      assert.equal(bad.json.details[0].field, 'contactPhone');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('Job Categories Service (Mocked Prisma)', () => {
  test('list is limited to JOB categories and adds job counts', async () => {
    let where;
    const prisma = {
      category: {
        findMany: async (args) => {
          where = args.where;
          return [
            { id: 4n, parentId: null, categoryType: 'JOB', name: 'Driver', slug: 'driver', description: null, sortOrder: 10, isActive: true },
            { id: 5n, parentId: null, categoryType: 'JOB', name: 'Cook', slug: 'cook', description: null, sortOrder: 20, isActive: false },
          ];
        },
        count: async () => 2,
      },
      job: { groupBy: async () => [{ categoryId: 4n, _count: { _all: 3 } }] },
    };
    const res = await categoriesService.list({ q: 'dr', isActive: true, page: 1, pageSize: 20 }, { prisma });
    assert.equal(where.categoryType, 'JOB');
    assert.equal(where.isActive, true);
    assert.equal(res.items[0].jobCount, 3);
    assert.equal(res.items[1].jobCount, 0);
    assert.equal(res.pagination.total, 2);
  });

  test('create stores a flat JOB category, derives the slug and audits; duplicate slug -> 409', async () => {
    let data;
    const { entries, audit } = auditLog();
    const prisma = { category: { create: async (args) => ({ id: 7n, ...(data = args.data) }) } };
    const dto = await categoriesService.create({ admin, data: { name: 'Security Guard' } }, { prisma, audit });
    assert.equal(data.categoryType, 'JOB');
    assert.equal(data.parentId, null);
    assert.equal(dto.slug, 'security-guard');
    assert.equal(entries[0].action, 'JOB_CATEGORY_CREATED');

    const dup = { category: { create: async () => Promise.reject(Object.assign(new Error('dup'), { code: 'P2002' })) } };
    await assert.rejects(categoriesService.create({ admin, data: { name: 'Driver' } }, { prisma: dup, audit }), (e) => e.statusCode === 409 && e.errorCode === 'CATEGORY_SLUG_EXISTS');
  });

  test('defaults add only the missing common categories and can be run again safely', async () => {
    let inserted = [];
    const { entries, audit } = auditLog();
    const prisma = {
      category: {
        findMany: async () => [{ slug: 'driver' }, { slug: 'cook' }],
        createMany: async ({ data }) => {
          inserted = data;
          return { count: data.length };
        },
      },
    };
    const res = await categoriesService.createDefaults({ admin }, { prisma, audit });
    const total = categoriesService.DEFAULT_JOB_CATEGORIES.length;
    assert.equal(res.added, total - 2);
    assert.equal(res.skipped, 2);
    assert.ok(inserted.every((c) => c.categoryType === 'JOB' && c.slug !== 'driver' && c.slug !== 'cook'));
    assert.equal(entries.length, 1);

    const allThere = { category: { findMany: async () => categoriesService.DEFAULT_JOB_CATEGORIES.map((c) => ({ slug: c.slug })), createMany: async () => assert.fail('nothing to insert') } };
    assert.deepEqual(await categoriesService.createDefaults({ admin }, { prisma: allThere, audit }), { added: 0, skipped: total });
  });

  test('a category used by jobs cannot be deleted; an unused one can', async () => {
    const cat = { id: 4n, categoryType: 'JOB', slug: 'driver' };
    const { audit } = auditLog();
    const inUse = { category: { findFirst: async () => cat, delete: async () => assert.fail('must not delete') }, job: { count: async () => 2 } };
    await assert.rejects(categoriesService.remove({ admin, id: 4 }, { prisma: inUse, audit }), (e) => e.statusCode === 409 && e.errorCode === 'CATEGORY_IN_USE');

    let deleted = false;
    const unused = { category: { findFirst: async () => cat, delete: async () => (deleted = true) }, job: { count: async () => 0 } };
    assert.deepEqual(await categoriesService.remove({ admin, id: 4 }, { prisma: unused, audit }), { id: 4, deleted: true });
    assert.equal(deleted, true);

    const missing = { category: { findFirst: async () => null } };
    await assert.rejects(categoriesService.getById(99, { prisma: missing }), (e) => e.statusCode === 404);
  });
});

describe('Jobs Service (Mocked Prisma)', () => {
  test('list applies filters and returns counts per status for the same search', async () => {
    const seen = {};
    const prisma = {
      job: {
        findMany: async (args) => {
          seen.findMany = args;
          return [jobRow()];
        },
        count: async (args) => {
          seen.count = args;
          return 1;
        },
        groupBy: async (args) => {
          seen.groupBy = args;
          return [{ status: 'DRAFT', _count: { _all: 1 } }, { status: 'PUBLISHED', _count: { _all: 4 } }];
        },
      },
    };
    const res = await jobsService.list({ q: 'delivery', status: 'DRAFT', source: 'ADMIN', categoryId: 4, page: 2, pageSize: 10 }, { prisma });
    assert.equal(seen.findMany.where.status, 'DRAFT');
    assert.equal(seen.findMany.where.employerId, null);
    assert.equal(seen.findMany.where.categoryId, 4n);
    assert.equal(seen.findMany.skip, 10);
    assert.equal(seen.groupBy.where.status, undefined, 'status counts ignore the status filter');
    assert.deepEqual(res.statusCounts, { DRAFT: 1, PENDING_APPROVAL: 0, PUBLISHED: 4, CLOSED: 0, REJECTED: 0 });
    const [job] = res.items;
    assert.equal(job.source, 'ADMIN');
    assert.equal(job.salaryMin, '9000.00');
    assert.equal(job.category.name, 'Delivery Partner');
    assert.equal(job.createdBy, 'Asha Admin');
    assert.equal(typeof job.vacancies, 'number');
    assert.doesNotThrow(() => JSON.stringify(res), 'no BigInt leaks into the response');
  });

  test('create: admin job with public id, creator and DRAFT; PUBLISHED sets publishedAt', async () => {
    const { entries, audit } = auditLog();
    const prisma = jobPrisma(jobRow());
    const draft = await jobsService.create({ admin, data: validJob({ status: 'DRAFT', applicationDeadline: futureDate() }) }, { prisma, audit });
    const stored = prisma.calls.create[0];
    assert.match(stored.publicId, /^[0-9a-f-]{36}$/);
    assert.equal(stored.employerId, null);
    assert.equal(stored.createdByAdminId, 9n);
    assert.equal(stored.status, 'DRAFT');
    assert.equal(stored.publishedAt, null);
    assert.ok(stored.applicationDeadline instanceof Date);
    assert.equal(draft.status, 'DRAFT');
    assert.equal(entries[0].action, 'JOB_CREATED');

    await jobsService.create({ admin, data: validJob({ status: 'PUBLISHED' }) }, { prisma, audit });
    assert.equal(prisma.calls.create[1].status, 'PUBLISHED');
    assert.ok(prisma.calls.create[1].publishedAt instanceof Date);
  });

  test('create: category must be an active JOB category', async () => {
    const none = jobPrisma(null, { category: null });
    await assert.rejects(jobsService.create({ admin, data: validJob() }, { prisma: none, audit: async () => {} }), (e) => e.errorCode === 'INVALID_CATEGORY');
    const inactive = jobPrisma(null, { category: { id: 4n, name: 'Cook', isActive: false } });
    await assert.rejects(jobsService.create({ admin, data: validJob() }, { prisma: inactive, audit: async () => {} }), (e) => e.errorCode === 'CATEGORY_INACTIVE');
  });

  test('update: admin job keeps a company and a contact; salary range uses stored values', async () => {
    const noop = async () => {};
    const prisma = jobPrisma(jobRow());
    await assert.rejects(jobsService.update({ admin, publicId: 'x', data: { contactPhone: null } }, { prisma, audit: noop }), (e) => e.details[0].field === 'contactPhone');
    await assert.rejects(jobsService.update({ admin, publicId: 'x', data: { salaryMax: '5000.00' } }, { prisma, audit: noop }), (e) => e.details[0].field === 'salaryMax');
    const ok = await jobsService.update({ admin, publicId: 'x', data: { contactPhone: null, contactEmail: 'hr@shop.example.com', vacancies: 3 } }, { prisma, audit: noop });
    assert.equal(ok.vacancies, 3);
    assert.equal(ok.contactEmail, 'hr@shop.example.com');
  });

  test('update: a published job cannot get a past deadline', async () => {
    const prisma = jobPrisma(jobRow({ status: 'PUBLISHED', publishedAt: new Date() }));
    await assert.rejects(
      jobsService.update({ admin, publicId: 'x', data: { applicationDeadline: pastDate() } }, { prisma, audit: async () => {} }),
      (e) => e.errorCode === 'JOB_DEADLINE_PASSED'
    );
  });

  test('status: publish, close, reopen and unpublish follow the allowed flow', async () => {
    const { entries, audit } = auditLog();
    const publish = jobPrisma(jobRow({ status: 'DRAFT' }));
    const published = await jobsService.setStatus({ admin, publicId: 'x', status: 'PUBLISHED' }, { prisma: publish, audit });
    assert.equal(published.status, 'PUBLISHED');
    assert.ok(publish.calls.update[0].publishedAt instanceof Date);

    const close = jobPrisma(jobRow({ status: 'PUBLISHED', publishedAt: new Date('2026-12-01T00:00:00Z') }));
    assert.equal((await jobsService.setStatus({ admin, publicId: 'x', status: 'CLOSED' }, { prisma: close, audit })).status, 'CLOSED');

    const unpublish = jobPrisma(jobRow({ status: 'PUBLISHED', publishedAt: new Date() }));
    await jobsService.setStatus({ admin, publicId: 'x', status: 'DRAFT' }, { prisma: unpublish, audit });
    assert.equal(unpublish.calls.update[0].publishedAt, null);

    assert.deepEqual(entries.map((e) => e.action), ['JOB_PUBLISHED', 'JOB_CLOSED', 'JOB_UNPUBLISHED']);
    assert.deepEqual(entries[1].metadata, { publicId: 'x', from: 'PUBLISHED', to: 'CLOSED' });
  });

  test('status: invalid transitions, same status and reject without reason are refused', async () => {
    const noop = async () => {};
    await assert.rejects(
      jobsService.setStatus({ admin, publicId: 'x', status: 'REJECTED', reason: 'Spam' }, { prisma: jobPrisma(jobRow({ status: 'CLOSED' })), audit: noop }),
      (e) => e.statusCode === 409 && e.errorCode === 'INVALID_STATUS_TRANSITION'
    );
    await assert.rejects(
      jobsService.setStatus({ admin, publicId: 'x', status: 'DRAFT' }, { prisma: jobPrisma(jobRow({ status: 'DRAFT' })), audit: noop }),
      (e) => e.errorCode === 'JOB_STATUS_UNCHANGED'
    );
    await assert.rejects(
      jobsService.setStatus({ admin, publicId: 'x', status: 'REJECTED' }, { prisma: jobPrisma(jobRow({ status: 'PENDING_APPROVAL', employerId: 3n })), audit: noop }),
      (e) => e.statusCode === 400 && e.details[0].field === 'reason'
    );
    const rejected = jobPrisma(jobRow({ status: 'PENDING_APPROVAL', employerId: 3n }));
    const job = await jobsService.setStatus({ admin, publicId: 'x', status: 'REJECTED', reason: 'Company could not be verified' }, { prisma: rejected, audit: noop });
    assert.equal(job.rejectionReason, 'Company could not be verified');
    assert.equal(job.source, 'EMPLOYER');
  });

  test('status: cannot publish with an inactive category or a past deadline', async () => {
    const noop = async () => {};
    await assert.rejects(
      jobsService.setStatus({ admin, publicId: 'x', status: 'PUBLISHED' }, { prisma: jobPrisma(jobRow({ category: { id: 4n, name: 'Cook', slug: 'cook', isActive: false } })), audit: noop }),
      (e) => e.errorCode === 'CATEGORY_INACTIVE_CANNOT_PUBLISH'
    );
    await assert.rejects(
      jobsService.setStatus({ admin, publicId: 'x', status: 'PUBLISHED' }, { prisma: jobPrisma(jobRow({ applicationDeadline: new Date(`${pastDate()}T00:00:00Z`) })), audit: noop }),
      (e) => e.errorCode === 'JOB_DEADLINE_PASSED'
    );
  });

  test('delete: only jobs without applications; missing job -> 404', async () => {
    const noop = async () => {};
    const withApps = jobPrisma(jobRow({ _count: { jobApplications: 2 } }));
    await assert.rejects(jobsService.remove({ admin, publicId: 'x' }, { prisma: withApps, audit: noop }), (e) => e.errorCode === 'JOB_HAS_APPLICATIONS');
    assert.equal(withApps.calls.delete.length, 0);

    const empty = jobPrisma(jobRow());
    assert.deepEqual(await jobsService.remove({ admin, publicId: 'x' }, { prisma: empty, audit: noop }), { publicId: 'x', deleted: true });

    await assert.rejects(jobsService.getByPublicId('x', { prisma: jobPrisma(null) }), (e) => e instanceof ApiError && e.statusCode === 404 && e.errorCode === 'JOB_NOT_FOUND');
  });
});
