// App Local Jobs (/api/jobs, /api/notifications) + admin Government notices and
// app-posted job moderation.
// NO DATABASE: runs under NODE_ENV=test (single-database policy). Every service gets a
// mocked Prisma object; the HTTP tests use the real routers, validators, requireRole and
// error handler with a header-driven login stub (X-Test-User / X-Test-Roles).
//
//   node --test tests/localJobs.test.js      (part of `npm run test:safe`)
const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');

// --- Login stub BEFORE the routers are loaded (they capture authenticateUser) -------
const authMiddleware = require('../src/middleware/auth');
const realAuthenticateUser = authMiddleware.authenticateUser;
authMiddleware.authenticateUser = async (req, res, next) => {
  const user = req.get('X-Test-User');
  if (!user) return realAuthenticateUser(req, res, next); // real check: 401 before any lookup
  req.auth = { userId: user, userPublicId: `u-${user}`, sessionId: 1, sessionPublicId: 's', sessionType: 'APP' };
  req.activeRoles = (req.get('X-Test-Roles') || 'CUSTOMER').split(',').filter(Boolean);
  const selected = req.get('X-Active-Role');
  if (selected) req.selectedRole = selected.toUpperCase();
  return next();
};

let currentPrisma = {};
const prismaConfig = require('../src/config/prisma');
prismaConfig.getPrisma = () => currentPrisma;

const jobsValidators = require('../src/validators/jobs.validators');
const govtValidators = require('../src/validators/govtNotice.validators');
const adminValidators = require('../src/validators/adminJob.validators');
const publicJobs = require('../src/services/jobs/publicJobs.service');
const applications = require('../src/services/jobs/jobApplications.service');
const postedJobs = require('../src/services/jobs/postedJobs.service');
const alerts = require('../src/services/jobs/jobAlerts.service');
const notifications = require('../src/services/notification.service');
const govtNotices = require('../src/services/govtNotices.service');
const govtNoticePush = require('../src/services/govtNoticePush.service');
const { FirebaseConfigError } = require('../src/config/firebase');
const adminJobs = require('../src/services/admin/jobs.service');
const jobCategories = require('../src/services/admin/jobCategories.service');
const errorHandler = require('../src/middleware/errorHandler');

const JOB_ID = '11111111-1111-4111-8111-111111111111';
const future = (days = 10) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const past = (days = 3) => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const asDate = (s) => new Date(`${s}T00:00:00.000Z`);

const rejectsWith = (promise, statusCode, errorCode) =>
  assert.rejects(promise, (err) => {
    assert.equal(err.statusCode, statusCode, `status ${err.statusCode} (${err.errorCode}): ${err.message}`);
    if (errorCode) assert.equal(err.errorCode, errorCode);
    return true;
  });

const jobRow = (over = {}) => ({
  id: 11n,
  publicId: JOB_ID,
  employerId: null,
  categoryId: 4n,
  postedByUserId: null,
  companyName: 'Maa Tara Stores',
  contactName: 'Ratan',
  contactPhone: '+919876543210',
  contactEmail: null,
  title: 'Sales staff for grocery shop',
  description: 'Handle the counter and billing. Morning shift, Salt Lake.',
  jobType: 'FULL_TIME',
  workplaceType: 'ONSITE',
  vacancies: 2,
  minExperienceYears: null,
  salaryMin: { toFixed: () => '9000.00' },
  salaryMax: { toFixed: () => '12000.00' },
  salaryPeriod: 'MONTHLY',
  currency: 'INR',
  address: '12 Market Road',
  locality: 'Salt Lake',
  city: 'Kolkata',
  state: 'West Bengal',
  pincode: '700091',
  applicationDeadline: null,
  status: 'PUBLISHED',
  rejectionReason: null,
  publishedAt: new Date('2026-12-18T06:00:00Z'),
  createdByAdminId: null,
  createdAt: new Date('2026-12-14T06:00:00Z'),
  updatedAt: new Date('2026-12-14T06:00:00Z'),
  category: { id: 4n, name: 'Sales / Retail', slug: 'sales-retail', icon: 'sales', isActive: true },
  _count: { jobApplications: 0 },
  ...over,
});

/** Records notifications instead of saving them. */
const notificationSink = () => {
  const sent = [];
  return {
    sent,
    notification: {
      create: async ({ data }) => sent.push(data),
      createMany: async ({ data }) => {
        sent.push(...data);
        return { count: data.length };
      },
    },
  };
};

// =================================================================================
describe('Local Jobs validators', () => {
  const fields = (r) => r.error.issues.map((i) => i.path.join('.') || '(body)');
  const job = (over = {}) => ({
    title: 'Sales staff',
    description: 'Counter sales and billing in a grocery shop.',
    categoryId: 4,
    companyName: 'Maa Tara Stores',
    contactPhone: '9876543210',
    jobType: 'FULL_TIME',
    ...over,
  });

  test('post a job: defaults, contact rule, no status from the app, deadline not in the past', () => {
    const r = jobsValidators.postJobBody.safeParse(job());
    assert.equal(r.success, true, JSON.stringify(r.error?.issues));
    assert.equal(r.data.vacancies, 1);
    assert.equal(r.data.contactPhone, '+919876543210');
    assert.deepEqual(fields(jobsValidators.postJobBody.safeParse(job({ contactPhone: undefined }))), ['contactPhone']);
    assert.deepEqual(fields(jobsValidators.postJobBody.safeParse(job({ status: 'PUBLISHED' }))), ['(body)'], 'status cannot be set');
    assert.deepEqual(fields(jobsValidators.postJobBody.safeParse(job({ applicationDeadline: past() }))), ['applicationDeadline']);
    assert.deepEqual(fields(jobsValidators.updatePostedJobBody.safeParse({ applicationDeadline: past() })), ['applicationDeadline']);
  });

  test('apply: empty body is fine; message length and resume link are checked', () => {
    assert.equal(jobsValidators.applyBody.safeParse({}).success, true);
    assert.equal(jobsValidators.applyBody.safeParse({ coverLetter: 'I have 2 years experience', resumeUrl: 'https://x.in/cv.pdf' }).success, true);
    assert.deepEqual(fields(jobsValidators.applyBody.safeParse({ resumeUrl: 'ftp://x' })), ['resumeUrl']);
    assert.deepEqual(fields(jobsValidators.applyBody.safeParse({ coverLetter: 'x'.repeat(2001) })), ['coverLetter']);
    assert.deepEqual(fields(jobsValidators.applyBody.safeParse({ status: 'SELECTED' })), ['(body)']);
  });

  test('job search query: filters, sort and PIN code', () => {
    const r = jobsValidators.jobListQuery.safeParse({ q: ' sales ', category: 'Sales-Retail', jobType: 'PART_TIME', minSalary: '8000', page: '2' });
    assert.equal(r.success, true, JSON.stringify(r.error?.issues));
    assert.equal(r.data.q, 'sales');
    assert.equal(r.data.category, 'sales-retail');
    assert.equal(r.data.minSalary, 8000);
    assert.equal(r.data.sort, 'newest');
    assert.deepEqual(fields(jobsValidators.jobListQuery.safeParse({ pincode: '12345' })), ['pincode']);
    assert.deepEqual(fields(jobsValidators.jobListQuery.safeParse({ sort: 'random' })), ['sort']);
  });

  test('job alert needs at least one criterion; poster can only set the 4 review statuses', () => {
    assert.deepEqual(fields(jobsValidators.createAlertBody.safeParse({})), ['categoryId']);
    assert.equal(jobsValidators.createAlertBody.safeParse({ keyword: 'driver' }).data.isActive, true);
    assert.equal(jobsValidators.posterApplicationStatusBody.safeParse({ status: 'SHORTLISTED' }).success, true);
    assert.equal(jobsValidators.posterApplicationStatusBody.safeParse({ status: 'WITHDRAWN' }).success, false);
    assert.equal(jobsValidators.posterApplicationStatusBody.safeParse({ status: 'APPLIED' }).success, false);
  });

  test('category icon must be a known key; empty string clears it', () => {
    assert.equal(adminValidators.createJobCategoryBody.safeParse({ name: 'Sales / Retail', icon: 'sales' }).success, true);
    assert.equal(adminValidators.createJobCategoryBody.safeParse({ name: 'Sales / Retail', icon: 'rocket' }).success, false);
    assert.equal(adminValidators.updateJobCategoryBody.safeParse({ icon: '' }).data.icon, null);
    assert.equal(adminValidators.jobListQuery.safeParse({ source: 'USER' }).success, true);
  });

  test('govt notices: tabs, state rule, date order, statuses', () => {
    const list = govtValidators.publicNoticeListQuery.safeParse({});
    assert.equal(list.data.tab, 'ALL');
    assert.equal(list.data.upcoming, false);
    assert.equal(govtValidators.publicNoticeListQuery.safeParse({ tab: 'EXAM_UPDATES', upcoming: 'true' }).data.upcoming, true);
    assert.equal(govtValidators.publicNoticeListQuery.safeParse({ tab: 'WB' }).success, false);
    const base = { title: 'WBPSC Clerkship 2027', organization: 'WBPSC', scope: 'STATE' };
    assert.deepEqual(fields(govtValidators.createNoticeBody.safeParse(base)), ['stateName']);
    const ok = govtValidators.createNoticeBody.safeParse({ ...base, stateName: 'West Bengal', officialUrl: '' });
    assert.equal(ok.success, true, JSON.stringify(ok.error?.issues));
    assert.equal(ok.data.status, 'DRAFT');
    assert.equal(ok.data.noticeType, 'RECRUITMENT');
    assert.equal(ok.data.officialUrl, null);
    assert.deepEqual(
      fields(govtValidators.createNoticeBody.safeParse({ ...base, scope: 'CENTRAL', applicationStartDate: '2027-02-10', lastDate: '2027-02-01' })),
      ['lastDate']
    );
    assert.equal(govtValidators.noticeStatusBody.safeParse({ status: 'ARCHIVED' }).success, true);
  });
});

// =================================================================================
describe('Public job browsing (mocked Prisma)', () => {
  test('categories: active JOB categories in admin order with open job counts and icons', async () => {
    let findArgs;
    const prisma = {
      category: {
        findMany: async (args) => {
          findArgs = args;
          return [
            { id: 1n, name: 'Reception / Office', slug: 'reception-office', icon: 'reception', description: null },
            { id: 2n, name: 'Sales / Retail', slug: 'sales-retail', icon: 'sales', description: 'Shops' },
          ];
        },
        count: async () => 8,
      },
      job: { groupBy: async () => [{ categoryId: 2n, _count: { _all: 5 } }] },
    };
    const r = await publicJobs.listCategories({ limit: 2 }, { prisma });
    assert.deepEqual(findArgs.where, { categoryType: 'JOB', isActive: true });
    assert.equal(findArgs.take, 2);
    assert.equal(r.total, 8);
    assert.deepEqual(r.items[1], { id: 2, name: 'Sales / Retail', slug: 'sales-retail', icon: 'sales', description: 'Shops', jobCount: 5 });
    assert.equal(r.items[0].jobCount, 0);
  });

  test('search: only open published jobs; unknown category slug returns an empty page without a job query', async () => {
    let where;
    const prisma = {
      category: { findFirst: async () => null },
      job: {
        findMany: async (a) => {
          where = a.where;
          return [jobRow()];
        },
        count: async () => 1,
      },
    };
    const empty = await publicJobs.listJobs({ category: 'no-such', page: 1, pageSize: 20 }, { prisma });
    assert.deepEqual(empty, { items: [], pagination: { page: 1, pageSize: 20, total: 0 } });
    assert.equal(where, undefined);

    const r = await publicJobs.listJobs({ q: 'sales', city: 'Kolkata', page: 1, pageSize: 20 }, { prisma });
    assert.equal(where.AND[0].status, 'PUBLISHED');
    assert.equal(where.AND[0].OR[0].applicationDeadline, null, 'deadline not passed');
    assert.equal(r.items.length, 1);
    const card = r.items[0];
    assert.equal(card.category.icon, 'sales');
    assert.equal(card.salaryMin, '9000.00');
    assert.equal(card.contactPhone, undefined, 'no contact details in lists');
    assert.ok(card.descriptionPreview.length <= 160);
  });

  test('details: 404 for jobs that are not published; past deadline shows acceptingApplications=false', async () => {
    const prismaFor = (row) => ({ job: { findUnique: async () => row } });
    await rejectsWith(publicJobs.getJob(JOB_ID, { prisma: prismaFor(null) }), 404, 'JOB_NOT_FOUND');
    await rejectsWith(publicJobs.getJob(JOB_ID, { prisma: prismaFor(jobRow({ status: 'PENDING_APPROVAL' })) }), 404, 'JOB_NOT_FOUND');
    const open = await publicJobs.getJob(JOB_ID, { prisma: prismaFor(jobRow()) });
    assert.equal(open.acceptingApplications, true);
    assert.equal(open.contactPhone, undefined, 'no contact details before applying');
    const late = await publicJobs.getJob(JOB_ID, { prisma: prismaFor(jobRow({ applicationDeadline: asDate(past()) })) });
    assert.equal(late.acceptingApplications, false);
  });
});

// =================================================================================
describe('Applying to jobs (mocked Prisma)', () => {
  const applyPrisma = ({ job = jobRow(), existing = null, createError = null } = {}) => {
    const sink = notificationSink();
    const calls = { create: [], update: [] };
    return {
      calls,
      sent: sink.sent,
      notification: sink.notification,
      job: { findUnique: async () => job },
      user: { findUnique: async () => ({ fullName: 'Rina Das' }) },
      jobApplication: {
        findUnique: async () => existing,
        create: async ({ data }) => {
          if (createError) throw createError;
          calls.create.push(data);
          return { id: 70n, appliedAt: new Date(), ...data };
        },
        update: async ({ data }) => {
          calls.update.push(data);
          return { ...existing, ...data };
        },
      },
    };
  };

  test('apply: creates APPLIED, returns the employer contact, notifies an app poster', async () => {
    const prisma = applyPrisma({ job: jobRow({ postedByUserId: 900n }) });
    const r = await applications.apply({ userId: '501', publicId: JOB_ID, data: { coverLetter: 'Hello' } }, { prisma });
    assert.equal(prisma.calls.create[0].status, 'APPLIED');
    assert.equal(prisma.calls.create[0].applicantId, 501n);
    assert.equal(r.application.contact.contactPhone, '+919876543210');
    assert.equal(r.reapplied, false);
    assert.equal(prisma.sent.length, 1);
    assert.equal(prisma.sent[0].userId, 900n);
    assert.equal(prisma.sent[0].notificationType, 'JOB_APPLICATION_RECEIVED');
    assert.match(prisma.sent[0].body, /Rina Das/);
  });

  test('apply: admin-posted job sends no notification', async () => {
    const prisma = applyPrisma();
    await applications.apply({ userId: '501', publicId: JOB_ID }, { prisma });
    assert.equal(prisma.sent.length, 0);
  });

  test('apply: blocked for closed, past-deadline and own jobs, and twice', async () => {
    await rejectsWith(applications.apply({ userId: '501', publicId: JOB_ID }, { prisma: applyPrisma({ job: jobRow({ status: 'CLOSED' }) }) }), 409, 'JOB_NOT_OPEN');
    await rejectsWith(
      applications.apply({ userId: '501', publicId: JOB_ID }, { prisma: applyPrisma({ job: jobRow({ applicationDeadline: asDate(past()) }) }) }),
      409,
      'JOB_DEADLINE_PASSED'
    );
    await rejectsWith(applications.apply({ userId: '501', publicId: JOB_ID }, { prisma: applyPrisma({ job: jobRow({ postedByUserId: 501n }) }) }), 409, 'OWN_JOB');
    await rejectsWith(
      applications.apply({ userId: '501', publicId: JOB_ID }, { prisma: applyPrisma({ existing: { id: 70n, status: 'SHORTLISTED' } }) }),
      409,
      'ALREADY_APPLIED'
    );
    const race = Object.assign(new Error('dup'), { code: 'P2002' });
    await rejectsWith(applications.apply({ userId: '501', publicId: JOB_ID }, { prisma: applyPrisma({ createError: race }) }), 409, 'ALREADY_APPLIED');
    await rejectsWith(applications.apply({ userId: '501', publicId: JOB_ID }, { prisma: applyPrisma({ job: null }) }), 404, 'JOB_NOT_FOUND');
  });

  test('apply again after withdrawing reuses the same application', async () => {
    const prisma = applyPrisma({ existing: { id: 70n, status: 'WITHDRAWN', appliedAt: new Date('2026-12-01') } });
    const r = await applications.apply({ userId: '501', publicId: JOB_ID, data: {} }, { prisma });
    assert.equal(r.reapplied, true);
    assert.equal(prisma.calls.create.length, 0);
    assert.equal(prisma.calls.update[0].status, 'APPLIED');
  });

  test('my status: applied / saved / can apply flags', async () => {
    const prisma = {
      job: { findUnique: async () => jobRow() },
      jobApplication: { findUnique: async () => null },
      savedJob: { findUnique: async () => ({ userId: 501n }) },
    };
    const fresh = await applications.getMyStatus({ userId: '501', publicId: JOB_ID }, { prisma });
    assert.equal(fresh.canApply, true);
    assert.equal(fresh.isSaved, true);
    assert.equal(fresh.contact, null);

    prisma.jobApplication.findUnique = async () => ({ id: 70n, status: 'APPLIED', appliedAt: new Date() });
    const applied = await applications.getMyStatus({ userId: '501', publicId: JOB_ID }, { prisma });
    assert.equal(applied.hasApplied, true);
    assert.equal(applied.canApply, false);
    assert.equal(applied.cannotApplyReason, 'ALREADY_APPLIED');
    assert.equal(applied.contact.contactName, 'Ratan');

    // closed job: still visible to an applicant, 404 for others
    prisma.job.findUnique = async () => jobRow({ status: 'CLOSED' });
    assert.equal((await applications.getMyStatus({ userId: '501', publicId: JOB_ID }, { prisma })).jobStatus, 'CLOSED');
    prisma.jobApplication.findUnique = async () => null;
    await rejectsWith(applications.getMyStatus({ userId: '501', publicId: JOB_ID }, { prisma }), 404, 'JOB_NOT_FOUND');
  });

  test('withdraw: only my own, only while APPLIED/SHORTLISTED/INTERVIEW; poster is told', async () => {
    const sink = notificationSink();
    let row = { id: 70n, applicantId: 501n, status: 'SHORTLISTED', appliedAt: new Date(), job: jobRow({ postedByUserId: 900n }) };
    let where;
    const prisma = {
      ...sink,
      jobApplication: {
        findFirst: async (a) => {
          where = a.where;
          return row;
        },
        update: async ({ data }) => ({ ...row, ...data }),
      },
    };
    const r = await applications.withdraw({ userId: '501', applicationId: 70 }, { prisma });
    assert.deepEqual(where, { id: 70n, applicantId: 501n });
    assert.equal(r.status, 'WITHDRAWN');
    assert.equal(r.canWithdraw, false);
    assert.equal(sink.sent[0].notificationType, 'JOB_APPLICATION_WITHDRAWN');

    row = { ...row, status: 'SELECTED' };
    await rejectsWith(applications.withdraw({ userId: '501', applicationId: 70 }, { prisma }), 409, 'APPLICATION_NOT_WITHDRAWABLE');
    row = { ...row, status: 'WITHDRAWN' };
    await rejectsWith(applications.withdraw({ userId: '501', applicationId: 70 }, { prisma }), 409, 'APPLICATION_ALREADY_WITHDRAWN');
    row = null;
    await rejectsWith(applications.withdraw({ userId: '501', applicationId: 70 }, { prisma }), 404, 'APPLICATION_NOT_FOUND');
  });

  test('save / unsave: idempotent; only published jobs can be saved', async () => {
    let saved = null;
    const created = [];
    const prisma = {
      job: { findUnique: async () => jobRow() },
      savedJob: {
        findUnique: async () => saved,
        create: async ({ data }) => created.push(data),
        deleteMany: async () => ({ count: saved ? 1 : 0 }),
      },
    };
    assert.equal((await applications.save({ userId: '501', publicId: JOB_ID }, { prisma })).alreadySaved, false);
    assert.equal(created.length, 1);
    saved = { userId: 501n };
    assert.equal((await applications.save({ userId: '501', publicId: JOB_ID }, { prisma })).alreadySaved, true);
    assert.equal(created.length, 1);
    assert.equal((await applications.unsave({ userId: '501', publicId: JOB_ID }, { prisma })).removed, true);
    prisma.job.findUnique = async () => jobRow({ status: 'DRAFT' });
    await rejectsWith(applications.save({ userId: '501', publicId: JOB_ID }, { prisma }), 404, 'JOB_NOT_FOUND');
  });
});

// =================================================================================
describe('Posting jobs from the app (mocked Prisma)', () => {
  const posterPrisma = (row = jobRow({ postedByUserId: 900n, status: 'PUBLISHED' })) => {
    const calls = { create: [], update: [], findFirst: [] };
    return {
      calls,
      employerProfile: { findUnique: async () => ({ id: 33n, companyName: 'Hotel Sonar', verificationStatus: 'APPROVED' }) },
      category: { findFirst: async () => ({ id: 4n, isActive: true }) },
      job: {
        findFirst: async (a) => {
          calls.findFirst.push(a.where);
          return row;
        },
        create: async ({ data }) => {
          calls.create.push(data);
          return jobRow({ ...data, id: 12n });
        },
        update: async ({ data }) => {
          calls.update.push(data);
          return { ...row, ...data };
        },
      },
    };
  };

  test('create: always PENDING_APPROVAL, owned by the user, never published directly', async () => {
    const prisma = posterPrisma();
    const job = await postedJobs.create(
      { userId: '900', data: { title: 'Cook', description: 'Cook for a small hotel', categoryId: 4, contactPhone: '+919800000000', jobType: 'FULL_TIME' } },
      { prisma }
    );
    const data = prisma.calls.create[0];
    assert.equal(data.status, 'PENDING_APPROVAL');
    assert.equal(data.postedByUserId, 900n);
    assert.equal(data.employerId, 33n, 'linked to the employer profile');
    assert.equal(data.companyName, 'Hotel Sonar', 'company name comes from the employer profile');
    assert.equal(data.publishedAt, null);
    assert.equal(data.createdByAdminId, null);
    assert.equal(job.status, 'PENDING_APPROVAL');
    assert.equal(job.contactPhone, '+919800000000', 'the poster sees their own contact details');
  });

  test('create: refused without an APPROVED employer profile', async () => {
    for (const profile of [null, { id: 33n, companyName: 'X', verificationStatus: 'PENDING' }, { id: 33n, companyName: 'X', verificationStatus: 'REJECTED' }]) {
      const prisma = posterPrisma();
      prisma.employerProfile.findUnique = async () => profile;
      await rejectsWith(postedJobs.create({ userId: '900', data: { categoryId: 4 } }, { prisma }), 403, 'EMPLOYER_NOT_APPROVED');
      assert.equal(prisma.calls.create.length, 0);
    }
  });

  test('admin sees an app employer job as EMPLOYER and must keep a contact', async () => {
    const row = jobRow({ postedByUserId: 900n, employerId: 33n });
    assert.equal(adminJobs.toJobDto(row).source, 'EMPLOYER');
    const prisma = { job: { findUnique: async () => row } };
    await rejectsWith(adminJobs.update({ admin: {}, publicId: JOB_ID, data: { contactPhone: null } }, { prisma, audit: async () => {} }), 400, 'VALIDATION_ERROR');
  });

  test('create: inactive category is refused', async () => {
    const prisma = posterPrisma();
    prisma.category.findFirst = async () => ({ id: 4n, isActive: false });
    await rejectsWith(postedJobs.create({ userId: '900', data: { categoryId: 4 } }, { prisma }), 400, 'INVALID_CATEGORY');
  });

  test('only my own jobs: another user gets 404', async () => {
    const prisma = posterPrisma(null);
    await rejectsWith(postedJobs.getMine({ userId: '901', publicId: JOB_ID }, { prisma }), 404, 'JOB_NOT_FOUND');
    assert.deepEqual(prisma.calls.findFirst[0], { publicId: JOB_ID, postedByUserId: 901n });
  });

  test('editing a published job sends it back for review; closed jobs cannot be edited', async () => {
    const prisma = posterPrisma();
    const r = await postedJobs.update({ userId: '900', publicId: JOB_ID, data: { title: 'Senior cook' } }, { prisma });
    assert.equal(r.sentForReview, true);
    assert.equal(prisma.calls.update[0].status, 'PENDING_APPROVAL');

    const pending = posterPrisma(jobRow({ postedByUserId: 900n, status: 'PENDING_APPROVAL' }));
    const r2 = await postedJobs.update({ userId: '900', publicId: JOB_ID, data: { title: 'Senior cook' } }, { prisma: pending });
    assert.equal(r2.sentForReview, false);
    assert.equal(pending.calls.update[0].status, undefined);

    const closed = posterPrisma(jobRow({ postedByUserId: 900n, status: 'CLOSED' }));
    await rejectsWith(postedJobs.update({ userId: '900', publicId: JOB_ID, data: { title: 'x' } }, { prisma: closed }), 409, 'JOB_NOT_EDITABLE');
    await rejectsWith(postedJobs.close({ userId: '900', publicId: JOB_ID }, { prisma: closed }), 409, 'INVALID_STATUS_TRANSITION');
  });

  test('applicants: poster changes status, applicant is notified; withdrawn cannot be changed', async () => {
    const sink = notificationSink();
    let application = {
      id: 70n,
      jobId: 11n,
      applicantId: 501n,
      status: 'APPLIED',
      appliedAt: new Date(),
      applicant: { publicId: 'u-501', fullName: 'Rina Das', phone: '+919811111111', email: null, avatarUrl: null },
    };
    const prisma = {
      ...posterPrisma(),
      ...sink,
      jobApplication: {
        findFirst: async () => application,
        update: async ({ data }) => ({ ...application, ...data }),
      },
    };
    const r = await postedJobs.setApplicationStatus({ userId: '900', publicId: JOB_ID, applicationId: 70, status: 'SHORTLISTED' }, { prisma });
    assert.equal(r.status, 'SHORTLISTED');
    assert.equal(r.applicant.phone, '+919811111111');
    assert.equal(sink.sent[0].userId, 501n);
    assert.equal(sink.sent[0].notificationType, 'JOB_APPLICATION_STATUS');

    application = { ...application, status: 'WITHDRAWN' };
    await rejectsWith(
      postedJobs.setApplicationStatus({ userId: '900', publicId: JOB_ID, applicationId: 70, status: 'SELECTED' }, { prisma }),
      409,
      'APPLICATION_WITHDRAWN'
    );
  });
});

// =================================================================================
describe('Job alerts (mocked Prisma)', () => {
  test('limit of 10 alerts per user', async () => {
    const prisma = { jobAlert: { count: async () => 10 } };
    await rejectsWith(alerts.create({ userId: '501', data: { keyword: 'cook' } }, { prisma }), 409, 'JOB_ALERT_LIMIT');
  });

  test('update cannot remove every criterion', async () => {
    const existing = { id: 3n, publicId: 'a', categoryId: null, keyword: 'cook', city: null, jobType: null };
    const prisma = { jobAlert: { findFirst: async () => existing } };
    await rejectsWith(alerts.update({ userId: '501', publicId: 'a', data: { keyword: null } }, { prisma }), 400, 'VALIDATION_ERROR');
  });

  test('text matching: city in city or locality, keyword in title/company/description/category', () => {
    const job = jobRow();
    assert.equal(alerts.matchesText({ city: 'kolkata' }, job), true);
    assert.equal(alerts.matchesText({ city: 'salt lake' }, job), true);
    assert.equal(alerts.matchesText({ city: 'Howrah' }, job), false);
    assert.equal(alerts.matchesText({ keyword: 'billing' }, job), true);
    assert.equal(alerts.matchesText({ keyword: 'retail' }, job), true, 'category name');
    assert.equal(alerts.matchesText({ keyword: 'driver' }, job), false);
  });

  test('publish notifies matching alerts once per user, never the poster; failures never throw', async () => {
    const sink = notificationSink();
    let findWhere;
    const touched = [];
    const prisma = {
      ...sink,
      jobAlert: {
        findMany: async (a) => {
          findWhere = a.where;
          return [
            { id: 1n, userId: 501n, keyword: 'sales', city: null },
            { id: 2n, userId: 501n, keyword: null, city: 'Kolkata' }, // same user again
            { id: 3n, userId: 502n, keyword: 'driver', city: null }, // does not match
            { id: 4n, userId: 503n, keyword: null, city: null },
          ];
        },
        updateMany: async (a) => touched.push(a.where.id.in),
      },
    };
    const count = await alerts.notifyMatchingAlerts(jobRow({ postedByUserId: 900n }), { prisma });
    assert.equal(count, 2);
    assert.deepEqual(sink.sent.map((n) => n.userId), [501n, 503n]);
    assert.equal(sink.sent[0].notificationType, 'JOB_ALERT_MATCH');
    assert.deepEqual(findWhere.userId, { not: 900n });
    assert.deepEqual(touched[0], [1n, 4n]);

    const broken = { jobAlert: { findMany: async () => { throw new Error('db down'); } } };
    assert.equal(await alerts.notifyMatchingAlerts(jobRow(), { prisma: broken }), 0);
  });
});

// =================================================================================
describe('Admin moderation of app-posted jobs (mocked Prisma)', () => {
  const admin = { adminUserId: 9, permissions: ['jobs.manage'] };
  const audit = async () => {};

  test('approving a USER job publishes it, notifies the poster and matching alerts', async () => {
    const sink = notificationSink();
    const row = jobRow({ status: 'PENDING_APPROVAL', publishedAt: null, postedByUserId: 900n, postedBy: { publicId: 'u-900', fullName: 'Bimal', phone: null } });
    const prisma = {
      ...sink,
      job: { findUnique: async () => row, update: async ({ data }) => ({ ...row, ...data }) },
      jobAlert: { findMany: async () => [{ id: 1n, userId: 501n, keyword: null, city: null }], updateMany: async () => ({ count: 1 }) },
    };
    const dto = await adminJobs.setStatus({ admin, publicId: JOB_ID, status: 'PUBLISHED', req: {} }, { prisma, audit });
    assert.equal(dto.source, 'USER');
    assert.equal(dto.postedBy.fullName, 'Bimal');
    assert.deepEqual(sink.sent.map((n) => [n.userId, n.notificationType]), [
      [900n, 'JOB_APPROVED'],
      [501n, 'JOB_ALERT_MATCH'],
    ]);
  });

  test('rejecting tells the poster the reason; re-publishing a closed job sends no alerts', async () => {
    const sink = notificationSink();
    const row = jobRow({ status: 'PENDING_APPROVAL', publishedAt: null, postedByUserId: 900n });
    const prisma = { ...sink, job: { findUnique: async () => row, update: async ({ data }) => ({ ...row, ...data }) } };
    await adminJobs.setStatus({ admin, publicId: JOB_ID, status: 'REJECTED', reason: 'Phone number missing', req: {} }, { prisma, audit });
    assert.equal(sink.sent[0].notificationType, 'JOB_REJECTED');
    assert.match(sink.sent[0].body, /Phone number missing/);

    const sink2 = notificationSink();
    const closed = jobRow({ status: 'CLOSED', publishedAt: new Date('2026-12-01') });
    let alertQueries = 0;
    const prisma2 = {
      ...sink2,
      job: { findUnique: async () => closed, update: async ({ data }) => ({ ...closed, ...data }) },
      jobAlert: { findMany: async () => { alertQueries += 1; return []; } },
    };
    await adminJobs.setStatus({ admin, publicId: JOB_ID, status: 'PUBLISHED', req: {} }, { prisma: prisma2, audit });
    assert.equal(alertQueries, 0);
    assert.equal(sink2.sent.length, 0, 'admin job: no poster to notify');
  });

  test('admin list source filter and applications list', async () => {
    let where;
    const prisma = {
      job: {
        findMany: async (a) => {
          where = a.where;
          return [];
        },
        count: async () => 0,
        groupBy: async () => [],
        findUnique: async () => ({ id: 11n, publicId: JOB_ID, title: 'Sales staff', status: 'PUBLISHED' }),
      },
      jobApplication: {
        findMany: async () => [{ id: 70n, status: 'APPLIED', appliedAt: new Date(), applicant: { publicId: 'u', fullName: 'Rina', phone: null, email: null, avatarUrl: null } }],
        count: async () => 1,
        groupBy: async () => [{ status: 'APPLIED', _count: { _all: 1 } }],
      },
    };
    await adminJobs.list({ source: 'USER' }, { prisma });
    assert.deepEqual(where.postedByUserId, { not: null });
    assert.equal(where.employerId, null);
    await adminJobs.list({ source: 'ADMIN' }, { prisma });
    assert.equal(where.postedByUserId, null);
    assert.equal(where.employerId, null);
    const apps = await adminJobs.listApplications({ publicId: JOB_ID }, { prisma });
    assert.equal(apps.items[0].applicant.fullName, 'Rina');
    assert.equal(apps.statusCounts.APPLIED, 1);
  });

  test('all applications: filters by search, job, status and India-time date range', async () => {
    let args;
    let groupWhere;
    const prisma = {
      jobApplication: {
        findMany: async (a) => {
          args = a;
          return [
            {
              id: 70n,
              status: 'APPLIED',
              appliedAt: new Date('2026-12-19T05:30:00Z'),
              coverLetter: null,
              resumeUrl: null,
              applicant: { publicId: 'u-501', fullName: 'Rina Das', phone: '+919811111111', email: null, avatarUrl: null },
              job: { publicId: JOB_ID, title: 'Sales staff', companyName: 'Maa Tara Stores', status: 'PUBLISHED', city: 'Kolkata', locality: null, category: { id: 4n, name: 'Sales / Retail' } },
            },
          ];
        },
        count: async () => 1,
        groupBy: async (a) => {
          groupWhere = a.where;
          return [{ status: 'APPLIED', _count: { _all: 1 } }];
        },
      },
    };
    const r = await adminJobs.listAllApplications({ q: 'rina', status: 'APPLIED', jobPublicId: JOB_ID, from: '2026-12-19', to: '2026-12-19' }, { prisma });
    assert.equal(r.items[0].applicant.fullName, 'Rina Das');
    assert.equal(r.items[0].job.title, 'Sales staff');
    assert.equal(r.items[0].job.category.id, 4);
    assert.equal(r.statusCounts.APPLIED, 1);
    const and = args.where.AND;
    assert.deepEqual(and[0], { job: { is: { publicId: JOB_ID } } });
    assert.equal(and[1].appliedAt.gte.toISOString(), '2026-12-18T18:30:00.000Z', 'IST midnight');
    assert.equal(and[1].appliedAt.lt.toISOString(), '2026-12-19T18:30:00.000Z', 'next IST midnight, exclusive');
    assert.equal(and[2].OR.length, 5);
    assert.deepEqual(and.at(-1), { status: 'APPLIED' });
    assert.equal(groupWhere.AND.length, 3, 'status counts ignore the status filter');
    assert.deepEqual(args.orderBy, [{ appliedAt: 'desc' }, { id: 'desc' }]);

    assert.equal(adminValidators.allApplicationsQuery.safeParse({ from: '2026-12-20', to: '2026-12-19' }).success, false);
    assert.equal(adminValidators.allApplicationsQuery.safeParse({ from: '2026-12-19' }).success, true);
  });

  test('default job categories start with the 8 app categories, all with known icons', () => {
    const first8 = jobCategories.DEFAULT_JOB_CATEGORIES.slice(0, 8).map((c) => c.name);
    assert.deepEqual(first8, ['Reception / Office', 'Sales / Retail', 'Teaching / Tuition', 'Technical Work', 'Healthcare Jobs', 'Skilled Work', 'IT / Computer Jobs', 'Other Jobs']);
    for (const c of jobCategories.DEFAULT_JOB_CATEGORIES) assert.ok(adminValidators.JOB_CATEGORY_ICONS.includes(c.icon), c.name);
  });
});

// =================================================================================
describe('Government notices (mocked Prisma)', () => {
  test('public tabs map to filters', () => {
    const w = (q) => govtNotices.publicWhere(q).AND;
    assert.deepEqual(w({ tab: 'ALL' }), [{ status: 'PUBLISHED' }]);
    assert.deepEqual(w({ tab: 'CENTRAL' })[1], { scope: 'CENTRAL' });
    assert.deepEqual(w({ tab: 'STATE' })[1], { scope: 'STATE', stateName: 'West Bengal' });
    assert.deepEqual(w({ tab: 'EXAM_UPDATES' })[1].noticeType.in, ['ADMIT_CARD', 'RESULT', 'EXAM_DATE', 'SYLLABUS', 'ANSWER_KEY']);
    const upcoming = w({ tab: 'ALL', type: 'EXAM_DATE', upcoming: true });
    assert.deepEqual(upcoming[1], { noticeType: 'EXAM_DATE' });
    assert.ok(upcoming[2].examDate.gte instanceof Date);
  });

  test('public detail hides drafts', async () => {
    const prisma = { govtJobNotice: { findUnique: async () => ({ publicId: JOB_ID, status: 'DRAFT' }) } };
    await rejectsWith(govtNotices.publicGet(JOB_ID, { prisma }), 404, 'NOTICE_NOT_FOUND');
  });

  test('admin: create clears state for CENTRAL; update checks state and dates; same status twice is 409', async () => {
    const created = [];
    const existing = { id: 5n, publicId: JOB_ID, scope: 'STATE', stateName: 'West Bengal', status: 'PUBLISHED', applicationStartDate: asDate('2027-01-10'), lastDate: null, publishedAt: new Date() };
    const prisma = {
      govtJobNotice: {
        create: async ({ data }) => {
          created.push(data);
          return { id: 5n, ...data };
        },
        findUnique: async () => existing,
        update: async ({ data }) => ({ ...existing, ...data }),
      },
    };
    const audit = async () => {};
    await govtNotices.create({ admin: { adminUserId: 9 }, data: { title: 'SSC CGL 2027', organization: 'SSC', scope: 'CENTRAL', stateName: 'X', status: 'PUBLISHED', lastDate: '2027-03-01' } }, { prisma, audit });
    assert.equal(created[0].stateName, null);
    assert.equal(created[0].status, 'PUBLISHED');
    assert.ok(created[0].publishedAt instanceof Date);
    assert.ok(created[0].lastDate instanceof Date);

    await rejectsWith(govtNotices.update({ admin: {}, publicId: JOB_ID, data: { stateName: null } }, { prisma, audit }), 400, 'VALIDATION_ERROR');
    await rejectsWith(govtNotices.update({ admin: {}, publicId: JOB_ID, data: { lastDate: '2027-01-01' } }, { prisma, audit }), 400, 'VALIDATION_ERROR');
    await rejectsWith(govtNotices.setStatus({ admin: {}, publicId: JOB_ID, status: 'PUBLISHED' }, { prisma, audit }), 409, 'NOTICE_STATUS_UNCHANGED');
    const archived = await govtNotices.setStatus({ admin: {}, publicId: JOB_ID, status: 'ARCHIVED' }, { prisma, audit });
    assert.equal(archived.status, 'ARCHIVED');
  });
});

// =================================================================================
describe('Government notice push (mocked Prisma and Firebase)', () => {
  const setup = (over = {}) => {
    const row = { id: 5n, publicId: JOB_ID, title: 'SSC CGL 2027', organization: 'SSC', noticeType: 'ADMIT_CARD', status: 'PUBLISHED', lastDate: null, examDate: null, notifiedAt: null, ...over };
    const sent = [];
    const audits = [];
    const prisma = {
      govtJobNotice: {
        findUnique: async () => ({ ...row }),
        updateMany: async ({ where, data }) => {
          if ('notifiedAt' in where && row.notifiedAt !== where.notifiedAt) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        },
      },
    };
    return { row, sent, audits, deps: { prisma, send: async (m) => sent.push(m), audit: async (a) => audits.push(a) } };
  };
  const announce = (deps) => govtNoticePush.announce({ admin: { adminUserId: 9 }, publicId: JOB_ID }, deps);

  test('every notice type has its own title; data values are strings; long titles are shortened', () => {
    const titles = govtValidators.NOTICE_TYPES.map((noticeType) => govtNoticePush.buildMessage({ publicId: JOB_ID, title: 'X', organization: 'SSC', noticeType }, 't').notification.title);
    assert.equal(new Set(titles).size, govtValidators.NOTICE_TYPES.length);
    const m = govtNoticePush.buildMessage({ publicId: JOB_ID, title: 'প'.repeat(255), organization: 'SSC', noticeType: 'RECRUITMENT', lastDate: asDate('2027-02-05') }, 'govt_jobs');
    assert.equal(m.topic, 'govt_jobs');
    assert.equal(Array.from(m.notification.title).length, 120);
    assert.equal(m.notification.body, 'SSC · Last date: 5 Feb 2027');
    assert.deepEqual(m.data, { type: 'GOVT_JOB_NOTICE', noticePublicId: JOB_ID, noticeType: 'RECRUITMENT' });
  });

  test('sends once, even for simultaneous requests', async () => {
    const s = setup();
    const results = await Promise.all([announce(s.deps), announce(s.deps)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['SENT', 'SKIPPED']);
    assert.equal((await announce(s.deps)).reason, 'ALREADY_SENT');
    assert.equal(s.sent.length, 1);
    assert.equal(s.audits.length, 1);
    assert.ok(s.row.notifiedAt instanceof Date);
  });

  test('a draft is never announced', async () => {
    const s = setup({ status: 'DRAFT' });
    assert.equal((await announce(s.deps)).reason, 'NOT_PUBLISHED');
    assert.equal(s.sent.length, 0);
  });

  test('a failure does not throw and can be retried', async () => {
    const s = setup();
    const missing = await announce({ ...s.deps, send: async () => { throw new FirebaseConfigError('INVALID', 'x'); } });
    assert.deepEqual([missing.status, missing.reason, missing.notifiedAt], ['FAILED', 'NOT_CONFIGURED', null]);
    const failed = await announce({ ...s.deps, send: async () => { throw new Error('network'); } });
    assert.equal(failed.reason, 'SEND_FAILED');
    assert.equal(s.row.notifiedAt, null);
    assert.equal((await announce(s.deps)).status, 'SENT');
  });

  test('a slow Firebase answers PENDING; a later failure releases the notice', async () => {
    const s = setup();
    let fail;
    const pending = await announce({ ...s.deps, waitMs: 5, send: () => new Promise((_, reject) => { fail = reject; }) });
    assert.equal(pending.status, 'PENDING');
    fail(new Error('late'));
    await new Promise((r) => setImmediate(r));
    assert.equal(s.row.notifiedAt, null);
  });

  test('controller: publishing announces; a draft does not; retry needs a published notice', async () => {
    const controller = require('../src/controllers/adminJob.controller');
    const originals = { create: govtNotices.create, adminGet: govtNotices.adminGet, announce: govtNoticePush.announce };
    let announced = 0;
    const res = { status() { return this; }, json(b) { this.body = b; } };
    try {
      govtNoticePush.announce = async () => { announced += 1; return { status: 'FAILED', reason: 'SEND_FAILED', message: 'm', notifiedAt: null }; };
      govtNotices.create = async ({ data }) => ({ publicId: JOB_ID, status: data.status });
      govtNotices.adminGet = async () => ({ publicId: JOB_ID, status: 'DRAFT' });
      await controller.createNotice({ validated: { body: { status: 'DRAFT' } } }, res);
      assert.equal(res.body.data.push, null);
      assert.equal(announced, 0);
      await controller.createNotice({ validated: { body: { status: 'PUBLISHED' } } }, res);
      assert.equal(res.body.success, true, 'a failed push does not fail publishing');
      assert.equal(res.body.data.push.status, 'FAILED');
      assert.equal(announced, 1);
      await rejectsWith(controller.notifyNotice({ validated: { params: { publicId: JOB_ID } } }, res), 409, 'NOTICE_NOT_PUBLISHED');
    } finally {
      Object.assign(govtNotices, { create: originals.create, adminGet: originals.adminGet });
      govtNoticePush.announce = originals.announce;
    }
  });
});

// =================================================================================
describe('Notifications (mocked Prisma)', () => {
  test('list parses data JSON and counts unread; markRead only my own', async () => {
    const row = { id: 3n, userId: 501n, notificationType: 'JOB_APPROVED', title: 't', body: 'b', data: '{"jobPublicId":"x"}', readAt: null, createdAt: new Date() };
    const prisma = {
      notification: {
        findMany: async () => [row],
        count: async () => 1,
        findFirst: async (a) => (a.where.userId === 501n ? row : null),
        update: async ({ data }) => ({ ...row, ...data }),
      },
    };
    const r = await notifications.list({ userId: '501' }, { prisma });
    assert.deepEqual(r.items[0].data, { jobPublicId: 'x' });
    assert.equal(r.unreadCount, 1);
    assert.equal((await notifications.markRead({ userId: '501', notificationId: 3 }, { prisma })).isRead, true);
    await rejectsWith(notifications.markRead({ userId: '502', notificationId: 3 }, { prisma }), 404, 'NOTIFICATION_NOT_FOUND');
  });

  test('notify never throws', async () => {
    const prisma = { notification: { create: async () => { throw new Error('db down'); } } };
    assert.equal(await notifications.notify(prisma, { userId: 1, type: 'X', title: 't', body: 'b' }), false);
  });
});

// =================================================================================
describe('HTTP routes /api/jobs and /api/notifications', () => {
  let server;
  const call = (method, path, { headers = {}, body } = {}) =>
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
  const as = (user, roles = 'CUSTOMER') => ({ 'X-Test-User': String(user), 'X-Test-Roles': roles });

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/jobs', require('../src/routes/jobs.routes'));
    app.use('/api/notifications', require('../src/routes/notification.routes'));
    app.use(errorHandler);
    server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  test('public: categories, search and details need no login', async () => {
    currentPrisma = {
      category: { findMany: async () => [{ id: 2n, name: 'Sales / Retail', slug: 'sales-retail', icon: 'sales', description: null }], count: async () => 1 },
      job: { groupBy: async () => [], findMany: async () => [jobRow()], count: async () => 1, findUnique: async () => jobRow() },
    };
    const cats = await call('GET', '/api/jobs/categories?limit=8');
    assert.equal(cats.status, 200);
    assert.equal(cats.json.data.items[0].icon, 'sales');
    const list = await call('GET', '/api/jobs?q=sales&city=Kolkata');
    assert.equal(list.status, 200);
    assert.equal(list.json.data.items[0].publicId, JOB_ID);
    const one = await call('GET', `/api/jobs/${JOB_ID}`);
    assert.equal(one.status, 200);
    assert.equal(one.json.data.job.title, 'Sales staff for grocery shop');
    assert.equal((await call('GET', '/api/jobs/not-a-uuid')).status, 400);
    assert.equal((await call('GET', '/api/jobs?unknown=1')).status, 400);
  });

  test('govt notices are public; empty list has the "No notices right now" message', async () => {
    currentPrisma = { govtJobNotice: { findMany: async () => [], count: async () => 0 } };
    const r = await call('GET', '/api/jobs/govt-notices?tab=STATE');
    assert.equal(r.status, 200);
    assert.match(r.json.message, /No notices right now/);
  });

  test('seeker and poster routes need a login (401) and the right role (403)', async () => {
    for (const [method, path] of [
      ['POST', `/api/jobs/${JOB_ID}/apply`],
      ['GET', `/api/jobs/${JOB_ID}/my-status`],
      ['POST', `/api/jobs/${JOB_ID}/save`],
      ['GET', '/api/jobs/me/applications'],
      ['GET', '/api/jobs/me/saved'],
      ['GET', '/api/jobs/me/alerts'],
      ['POST', '/api/jobs/me/posted'],
      ['GET', '/api/jobs/me/posted'],
      ['GET', '/api/notifications'],
    ]) {
      const r = await call(method, path, { body: method === 'POST' ? {} : undefined });
      assert.equal(r.status, 401, `${method} ${path}`);
      assert.equal(r.json.code, 'AUTH_REQUIRED');
    }
    const wrongRole = await call('GET', '/api/jobs/me/applications', { headers: as(501, 'SERVICE_PROVIDER') });
    assert.equal(wrongRole.status, 403);
    assert.equal(wrongRole.json.code, 'ROLE_REQUIRED');
    const seekerOnly = await call('GET', '/api/jobs/me/posted', { headers: as(501, 'JOB_SEEKER') });
    assert.equal(seekerOnly.status, 403, 'a JOB_SEEKER-only account cannot post jobs');
  });

  test('apply end to end: 201, then 409 ALREADY_APPLIED', async () => {
    let existing = null;
    currentPrisma = {
      ...notificationSink(),
      job: { findUnique: async () => jobRow() },
      user: { findUnique: async () => ({ fullName: 'Rina' }) },
      jobApplication: {
        findUnique: async () => existing,
        create: async ({ data }) => {
          existing = { id: 70n, appliedAt: new Date(), ...data };
          return existing;
        },
      },
    };
    const first = await call('POST', `/api/jobs/${JOB_ID}/apply`, { headers: as(501), body: { coverLetter: 'I can start Monday' } });
    assert.equal(first.status, 201, JSON.stringify(first.json));
    assert.equal(first.json.data.application.status, 'APPLIED');
    assert.equal(first.json.data.application.contact.contactPhone, '+919876543210');
    const second = await call('POST', `/api/jobs/${JOB_ID}/apply`, { headers: as(501) });
    assert.equal(second.status, 409);
    assert.equal(second.json.code, 'ALREADY_APPLIED');
    const bad = await call('POST', `/api/jobs/${JOB_ID}/apply`, { headers: as(501), body: { resumeUrl: 'not a link' } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.details[0].field, 'resumeUrl');
  });

  test('"me" paths are not read as a job id; post a job returns 201 PENDING_APPROVAL', async () => {
    currentPrisma = {
      employerProfile: { findUnique: async () => ({ id: 33n, companyName: 'Hotel Sonar', verificationStatus: 'APPROVED' }) },
      category: { findFirst: async () => ({ id: 4n, isActive: true }) },
      job: { create: async ({ data }) => jobRow({ ...data }) },
    };
    const body = { title: 'Cook needed', description: 'Cook for a small hotel in Salt Lake', categoryId: 4, contactPhone: '9800000000', jobType: 'FULL_TIME' };
    const customer = await call('POST', '/api/jobs/me/posted', { headers: as(900, 'CUSTOMER'), body });
    assert.equal(customer.status, 403, 'a customer who is not an approved employer cannot post');
    assert.equal(customer.json.code, 'ROLE_REQUIRED');
    const r = await call('POST', '/api/jobs/me/posted', { headers: as(900, 'CUSTOMER,EMPLOYER'), body });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.json.data.job.status, 'PENDING_APPROVAL');
    assert.match(r.json.message, /admin approval/);
  });
});
