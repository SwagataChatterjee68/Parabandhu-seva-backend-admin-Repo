// Admin Local Jobs management using Prisma 7 (`jobs`).
//
// Three kinds of job share the table:
//  * admin-posted ("ADMIN"): no employer profile; the job carries company + contact details.
//  * employer-posted ("EMPLOYER"): posted from the app by an approved employer (employer_id +
//    posted_by_user_id); arrives as PENDING_APPROVAL and is published or rejected here.
//    The poster is notified.
//  * "USER": posted from the app without an employer profile. The app no longer creates these.
// Admins can create admin jobs, edit any job, and move jobs through the status flow below.
const crypto = require('crypto');
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { tryWriteAuditLog } = require('../audit.service');
const { JOB_TYPE } = require('./jobCategories.service');
const { NOTIFICATION_TYPES, notify } = require('../notification.service');
const { notifyMatchingAlerts } = require('../jobs/jobAlerts.service');
const { toApplicantDto, APPLICANT_INCLUDE } = require('../jobs/postedJobs.service');

const JOB_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'CLOSED', 'REJECTED'];

/**
 * Allowed admin status changes (from -> to).
 *   publish / approve: DRAFT, PENDING_APPROVAL, REJECTED, CLOSED -> PUBLISHED
 *   reject:            PENDING_APPROVAL -> REJECTED (reason required)
 *   close:             PUBLISHED -> CLOSED
 *   unpublish:         PUBLISHED -> DRAFT
 */
const TRANSITIONS = {
  DRAFT: ['PUBLISHED'],
  PENDING_APPROVAL: ['PUBLISHED', 'REJECTED'],
  PUBLISHED: ['CLOSED', 'DRAFT'],
  CLOSED: ['PUBLISHED'],
  REJECTED: ['PUBLISHED'],
};

const INCLUDE = {
  category: { select: { id: true, name: true, slug: true, isActive: true } },
  employer: { select: { companyName: true, verificationStatus: true, user: { select: { publicId: true, fullName: true } } } },
  createdByAdmin: { select: { user: { select: { fullName: true } } } },
  postedBy: { select: { publicId: true, fullName: true, phone: true } },
  _count: { select: { jobApplications: true } },
};

const money = (v) => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object' && typeof v.toFixed === 'function') return v.toFixed(2);
  const n = Number(v);
  return Number.isNaN(n) ? null : n.toFixed(2);
};

/** DATE column -> "YYYY-MM-DD" (calendar date, no time zone shift). */
const dateOnly = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

const isSet = (v) => v !== null && v !== undefined;
const jobSource = (row) => (isSet(row.employerId) ? 'EMPLOYER' : isSet(row.postedByUserId) ? 'USER' : 'ADMIN');

const toJobDto = (row) => ({
  publicId: row.publicId,
  title: row.title,
  description: row.description,
  source: jobSource(row),
  category: row.category
    ? { id: Number(row.category.id), name: row.category.name, slug: row.category.slug, isActive: Boolean(row.category.isActive) }
    : null,
  companyName: row.companyName ?? row.employer?.companyName ?? null,
  contactName: row.contactName ?? null,
  contactPhone: row.contactPhone ?? null,
  contactEmail: row.contactEmail ?? null,
  employer: row.employer
    ? {
        companyName: row.employer.companyName,
        verificationStatus: row.employer.verificationStatus,
        userPublicId: row.employer.user?.publicId ?? null,
        userName: row.employer.user?.fullName ?? null,
      }
    : null,
  postedBy: row.postedBy
    ? { userPublicId: row.postedBy.publicId, fullName: row.postedBy.fullName, phone: row.postedBy.phone ?? null }
    : null,
  jobType: row.jobType,
  workplaceType: row.workplaceType,
  vacancies: row.vacancies,
  minExperienceYears: row.minExperienceYears ?? null,
  salaryMin: money(row.salaryMin),
  salaryMax: money(row.salaryMax),
  salaryPeriod: row.salaryPeriod,
  currency: row.currency,
  address: row.address ?? null,
  locality: row.locality ?? null,
  city: row.city ?? null,
  state: row.state ?? null,
  pincode: row.pincode ?? null,
  applicationDeadline: dateOnly(row.applicationDeadline),
  status: row.status,
  rejectionReason: row.rejectionReason ?? null,
  publishedAt: row.publishedAt ?? null,
  createdBy: row.createdByAdmin?.user?.fullName ?? null,
  applicationCount: row._count?.jobApplications ?? 0,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const NOT_FOUND = () => new ApiError(404, 'Job not found', undefined, 'JOB_NOT_FOUND');

const fieldError = (status, message, field, code) => new ApiError(status, message, [{ field, message }], code);

/** The category must be an existing JOB category; inactive ones cannot be chosen. */
const assertJobCategory = async (prisma, categoryId) => {
  const cat = await prisma.category.findFirst({
    where: { id: BigInt(categoryId), categoryType: JOB_TYPE },
    select: { id: true, name: true, isActive: true },
  });
  if (!cat) throw fieldError(400, 'Choose an existing job category', 'categoryId', 'INVALID_CATEGORY');
  if (!cat.isActive) throw fieldError(400, 'This job category is inactive. Choose an active category.', 'categoryId', 'CATEGORY_INACTIVE');
  return cat;
};

const todayUtc = () => new Date().toISOString().slice(0, 10);

/** Publishing rules: an active category (if any) and a deadline that has not passed. */
const assertPublishable = (job) => {
  if (job.category && !job.category.isActive) {
    throw new ApiError(400, 'Cannot publish a job in an inactive category', undefined, 'CATEGORY_INACTIVE_CANNOT_PUBLISH');
  }
  const deadline = dateOnly(job.applicationDeadline);
  if (deadline && deadline < todayUtc()) {
    throw new ApiError(400, 'The application deadline has passed. Change the deadline before publishing.', undefined, 'JOB_DEADLINE_PASSED');
  }
};

/** Salary range check across the existing and the new values. */
const assertSalary = (min, max) => {
  if (min !== null && min !== undefined && max !== null && max !== undefined && Number(max) < Number(min)) {
    throw fieldError(400, 'Maximum salary cannot be less than minimum salary', 'salaryMax', 'VALIDATION_ERROR');
  }
};

const ORDER_BY = {
  newest: [{ createdAt: 'desc' }, { id: 'desc' }],
  oldest: [{ createdAt: 'asc' }, { id: 'asc' }],
  deadline: [{ applicationDeadline: 'asc' }, { id: 'desc' }],
  title_asc: [{ title: 'asc' }, { id: 'asc' }],
};

const list = async ({ q, categoryId, status, jobType, city, source, sort = 'newest', page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  // Filters other than status; the status counts use them too, so the tabs show
  // how many jobs each status has for the current search.
  const base = {};
  if (categoryId !== undefined) base.categoryId = BigInt(categoryId);
  if (jobType !== undefined) base.jobType = jobType;
  if (city) base.city = { contains: city };
  if (source === 'ADMIN') Object.assign(base, { employerId: null, postedByUserId: null });
  if (source === 'EMPLOYER') base.employerId = { not: null };
  if (source === 'USER') Object.assign(base, { employerId: null, postedByUserId: { not: null } });
  if (q) {
    base.OR = [
      { title: { contains: q } },
      { companyName: { contains: q } },
      { locality: { contains: q } },
      { city: { contains: q } },
      { description: { contains: q } },
    ];
  }
  const where = status ? { ...base, status } : base;

  const [rows, total, grouped] = await Promise.all([
    prisma.job.findMany({ where, include: INCLUDE, orderBy: ORDER_BY[sort] || ORDER_BY.newest, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.job.count({ where }),
    prisma.job.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
  ]);

  const statusCounts = Object.fromEntries(JOB_STATUSES.map((s) => [s, 0]));
  for (const g of grouped) statusCounts[g.status] = g._count._all;

  return { items: rows.map(toJobDto), pagination: { page, pageSize, total }, statusCounts };
};

const findJob = async (prisma, publicId) => {
  const row = await prisma.job.findUnique({ where: { publicId }, include: INCLUDE });
  if (!row) throw NOT_FOUND();
  return row;
};

const getByPublicId = async (publicId, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  return toJobDto(await findJob(prisma, publicId));
};

/** Fields copied 1:1 from the validated body. */
const PLAIN_FIELDS = [
  'title', 'description', 'companyName', 'contactName', 'contactPhone', 'contactEmail', 'jobType', 'workplaceType',
  'vacancies', 'minExperienceYears', 'salaryMin', 'salaryMax', 'salaryPeriod', 'currency', 'address', 'locality',
  'city', 'state', 'pincode',
];

const toDate = (v) => (v ? new Date(`${v}T00:00:00.000Z`) : null);

const create = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const category = await assertJobCategory(prisma, data.categoryId);
  assertSalary(data.salaryMin, data.salaryMax);
  const publish = data.status === 'PUBLISHED';
  if (publish) assertPublishable({ category, applicationDeadline: data.applicationDeadline });

  const row = { publicId: crypto.randomUUID(), employerId: null, categoryId: category.id, createdByAdminId: admin?.adminUserId != null ? BigInt(admin.adminUserId) : null };
  for (const key of PLAIN_FIELDS) if (data[key] !== undefined) row[key] = data[key];
  row.applicationDeadline = toDate(data.applicationDeadline);
  row.status = publish ? 'PUBLISHED' : 'DRAFT';
  row.publishedAt = publish ? new Date() : null;

  const created = await prisma.job.create({ data: row, include: INCLUDE });
  const dto = toJobDto(created);
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'JOB_CREATED',
    targetType: 'job',
    targetId: Number(created.id),
    req,
    metadata: { publicId: dto.publicId, title: dto.title, status: dto.status },
  });
  if (publish) await notifyMatchingAlerts(created, { prisma });
  return dto;
};

const update = async ({ admin, publicId, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const existing = await findJob(prisma, publicId);

  const changes = {};
  for (const key of PLAIN_FIELDS) if (data[key] !== undefined) changes[key] = data[key];
  if (data.applicationDeadline !== undefined) changes.applicationDeadline = toDate(data.applicationDeadline);

  let category = existing.category;
  if (data.categoryId !== undefined && BigInt(data.categoryId) !== existing.categoryId) {
    category = await assertJobCategory(prisma, data.categoryId);
    changes.categoryId = category.id;
  }

  // A job without an employer profile must keep a company name (chk_job_poster) and a way to contact.
  // The same goes for a job posted from the app: applicants get these contact details.
  if (existing.employerId === null || isSet(existing.postedByUserId)) {
    const next = { ...existing, ...changes };
    if (!next.companyName) throw fieldError(400, 'Company or employer name is required', 'companyName', 'VALIDATION_ERROR');
    if (!next.contactPhone && !next.contactEmail) {
      throw fieldError(400, 'Give a contact phone number or email', 'contactPhone', 'VALIDATION_ERROR');
    }
  }
  assertSalary(
    changes.salaryMin !== undefined ? changes.salaryMin : money(existing.salaryMin),
    changes.salaryMax !== undefined ? changes.salaryMax : money(existing.salaryMax)
  );
  if (existing.status === 'PUBLISHED') {
    assertPublishable({ category, applicationDeadline: changes.applicationDeadline !== undefined ? changes.applicationDeadline : existing.applicationDeadline });
  }

  const updated = await prisma.job.update({ where: { publicId }, data: changes, include: INCLUDE });
  const dto = toJobDto(updated);
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'JOB_UPDATED',
    targetType: 'job',
    targetId: Number(updated.id),
    req,
    metadata: { publicId, fields: Object.keys(changes) },
  });
  return dto;
};

const STATUS_ACTIONS = { PUBLISHED: 'JOB_PUBLISHED', CLOSED: 'JOB_CLOSED', DRAFT: 'JOB_UNPUBLISHED', REJECTED: 'JOB_REJECTED' };

const setStatus = async ({ admin, publicId, status, reason, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const existing = await findJob(prisma, publicId);

  if (existing.status === status) {
    throw new ApiError(409, `The job is already ${status.toLowerCase().replace('_', ' ')}`, undefined, 'JOB_STATUS_UNCHANGED');
  }
  if (!(TRANSITIONS[existing.status] ?? []).includes(status)) {
    throw new ApiError(409, `A ${existing.status} job cannot be changed to ${status}`, undefined, 'INVALID_STATUS_TRANSITION');
  }
  if (status === 'REJECTED' && !reason) {
    throw fieldError(400, 'Give a reason for rejecting this job', 'reason', 'VALIDATION_ERROR');
  }
  if (status === 'PUBLISHED') assertPublishable(existing);

  const data = { status };
  if (status === 'PUBLISHED') {
    data.publishedAt = existing.publishedAt ?? new Date();
    data.rejectionReason = null;
  }
  if (status === 'DRAFT') data.publishedAt = null;
  if (status === 'REJECTED') data.rejectionReason = reason;

  const updated = await prisma.job.update({ where: { publicId }, data, include: INCLUDE });
  const dto = toJobDto(updated);
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: STATUS_ACTIONS[status],
    targetType: 'job',
    targetId: Number(updated.id),
    req,
    metadata: { publicId, from: existing.status, to: status, ...(reason ? { reason } : {}) },
  });
  await afterStatusChange({ prisma, before: existing, after: updated, status, reason });
  return dto;
};

const POSTER_MESSAGES = {
  PUBLISHED: { type: NOTIFICATION_TYPES.JOB_APPROVED, title: 'Your job is live', body: (t) => `"${t}" was approved and is now visible to job seekers.` },
  REJECTED: { type: NOTIFICATION_TYPES.JOB_REJECTED, title: 'Your job was not approved', body: (t, r) => `"${t}" was not approved. Reason: ${r}` },
  CLOSED: { type: NOTIFICATION_TYPES.JOB_CLOSED, title: 'Your job was closed', body: (t) => `"${t}" was closed by the admin team.` },
};

/** Notifies the app poster (if any) and, on first publish, matching job alerts. Best effort. */
const afterStatusChange = async ({ prisma, before, after, status, reason }) => {
  const message = POSTER_MESSAGES[status];
  if (message && after.postedByUserId) {
    await notify(prisma, {
      userId: after.postedByUserId,
      type: message.type,
      title: message.title,
      body: message.body(after.title, reason),
      data: { jobPublicId: after.publicId, status },
    });
  }
  // Alerts only for a job published for the first time (not on re-publish after closing).
  if (status === 'PUBLISHED' && !before.publishedAt) await notifyMatchingAlerts(after, { prisma });
};

/** Deletes a job nobody has applied to. Otherwise: close it instead. */
const remove = async ({ admin, publicId, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const existing = await findJob(prisma, publicId);

  if ((existing._count?.jobApplications ?? 0) > 0) {
    throw new ApiError(409, 'This job has applications and cannot be deleted. Close it instead.', undefined, 'JOB_HAS_APPLICATIONS');
  }

  await prisma.job.delete({ where: { publicId } });
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'JOB_DELETED',
    targetType: 'job',
    targetId: Number(existing.id),
    req,
    metadata: { publicId, title: existing.title },
  });
  return { publicId, deleted: true };
};

/** Applicants of any job (admin view): name, phone, email, message, resume link, status. */
const listApplications = async ({ publicId, status, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const job = await prisma.job.findUnique({ where: { publicId }, select: { id: true, publicId: true, title: true, status: true } });
  if (!job) throw NOT_FOUND();
  const base = { jobId: job.id };
  const where = status ? { ...base, status } : base;
  const [rows, total, grouped] = await Promise.all([
    prisma.jobApplication.findMany({ where, include: APPLICANT_INCLUDE, orderBy: [{ appliedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.jobApplication.count({ where }),
    prisma.jobApplication.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
  ]);
  const statusCounts = { APPLIED: 0, SHORTLISTED: 0, INTERVIEW: 0, SELECTED: 0, REJECTED: 0, WITHDRAWN: 0 };
  for (const g of grouped) statusCounts[g.status] = g._count._all;
  return { job: { publicId: job.publicId, title: job.title, status: job.status }, items: rows.map(toApplicantDto), statusCounts, pagination: { page, pageSize, total } };
};

/** India time (IST, +05:30): admins pick calendar days in local time. */
const istDayStart = (day) => new Date(`${day}T00:00:00.000+05:30`);
const nextDay = (day) => new Date(istDayStart(day).getTime() + 86400000);

/**
 * Every job application across all jobs (admin "Job Applications" page): who applied,
 * for which job, and when. Filters: search (applicant name / phone / email, job title,
 * company), status, one job, and a date range (IST calendar days, inclusive).
 */
const listAllApplications = async ({ q, status, jobPublicId, from, to, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const and = [];
  if (jobPublicId) and.push({ job: { is: { publicId: jobPublicId } } });
  if (from || to) {
    and.push({ appliedAt: { ...(from ? { gte: istDayStart(from) } : {}), ...(to ? { lt: nextDay(to) } : {}) } });
  }
  if (q) {
    and.push({
      OR: [
        { applicant: { is: { fullName: { contains: q } } } },
        { applicant: { is: { phone: { contains: q } } } },
        { applicant: { is: { email: { contains: q } } } },
        { job: { is: { title: { contains: q } } } },
        { job: { is: { companyName: { contains: q } } } },
      ],
    });
  }
  const base = and.length ? { AND: and } : {};
  const where = status ? { AND: [...and, { status }] } : base;

  const [rows, total, grouped] = await Promise.all([
    prisma.jobApplication.findMany({
      where,
      include: {
        ...APPLICANT_INCLUDE,
        job: { select: { publicId: true, title: true, companyName: true, status: true, city: true, locality: true, category: { select: { id: true, name: true } } } },
      },
      orderBy: [{ appliedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.jobApplication.count({ where }),
    prisma.jobApplication.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
  ]);
  const statusCounts = { APPLIED: 0, SHORTLISTED: 0, INTERVIEW: 0, SELECTED: 0, REJECTED: 0, WITHDRAWN: 0 };
  for (const g of grouped) statusCounts[g.status] = g._count._all;

  return {
    items: rows.map((a) => ({
      ...toApplicantDto(a),
      job: a.job
        ? {
            publicId: a.job.publicId,
            title: a.job.title,
            companyName: a.job.companyName ?? null,
            status: a.job.status,
            city: a.job.city ?? null,
            locality: a.job.locality ?? null,
            category: a.job.category ? { id: Number(a.job.category.id), name: a.job.category.name } : null,
          }
        : null,
    })),
    statusCounts,
    pagination: { page, pageSize, total },
  };
};

module.exports = { listApplications, listAllApplications, JOB_STATUSES, TRANSITIONS, list, getByPublicId, create, update, setStatus, remove, toJobDto };
