// "Post a job" from the mobile app (app login, approved EMPLOYER role).
//
// Rules
//  * The job is linked to the poster's APPROVED employer profile (jobs.employer_id). The
//    company name comes from that profile unless the employer sends another one.
//  * Every job posted from the app waits for admin review: status PENDING_APPROVAL.
//    The admin publishes or rejects it in the admin panel (Local Jobs).
//  * The poster sees and manages only their own jobs (jobs.posted_by_user_id).
//  * Editing a PUBLISHED or REJECTED job sends it back for review (PENDING_APPROVAL).
//    A CLOSED job cannot be edited.
//  * The poster can close a PENDING_APPROVAL or PUBLISHED job (no more applications).
//  * The poster sees the applicants (name, phone, email, message, resume link) and
//    moves applications to SHORTLISTED, INTERVIEW, SELECTED or REJECTED. The applicant
//    is notified. WITHDRAWN applications cannot be changed.
const crypto = require('crypto');
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { NOTIFICATION_TYPES, notify } = require('../notification.service');
const {
  JOB_TYPE,
  money,
  toDate,
  PUBLIC_INCLUDE,
  toJobDetailDto,
  contactDto,
  JOB_NOT_FOUND,
  fieldError,
  pageArgs,
} = require('./jobShared');

const INCLUDE = { ...PUBLIC_INCLUDE, _count: { select: { jobApplications: true } } };

const PLAIN_FIELDS = [
  'title', 'description', 'companyName', 'contactName', 'contactPhone', 'contactEmail', 'jobType', 'workplaceType',
  'vacancies', 'minExperienceYears', 'salaryMin', 'salaryMax', 'salaryPeriod', 'currency', 'address', 'locality',
  'city', 'state', 'pincode',
];

const EDITABLE = ['PENDING_APPROVAL', 'PUBLISHED', 'REJECTED'];
const CLOSABLE = ['PENDING_APPROVAL', 'PUBLISHED'];

const STATUS_LABEL = {
  SHORTLISTED: 'You have been shortlisted',
  INTERVIEW: 'You are invited for an interview',
  SELECTED: 'Congratulations, you have been selected',
  REJECTED: 'Application not selected',
};

const toPostedJobDto = (row) => ({
  ...toJobDetailDto(row),
  ...contactDto(row),
  status: row.status,
  rejectionReason: row.rejectionReason ?? null,
  applicationCount: row._count?.jobApplications ?? 0,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const assertCategory = async (prisma, categoryId) => {
  const cat = await prisma.category.findFirst({ where: { id: BigInt(categoryId), categoryType: JOB_TYPE }, select: { id: true, isActive: true } });
  if (!cat || !cat.isActive) throw fieldError(400, 'Choose an active job category', 'categoryId', 'INVALID_CATEGORY');
  return cat;
};

const findMine = async (prisma, userId, publicId) => {
  const row = await prisma.job.findFirst({ where: { publicId, postedByUserId: BigInt(userId) }, include: INCLUDE });
  if (!row) throw JOB_NOT_FOUND();
  return row;
};

const create = async ({ userId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const employer = await prisma.employerProfile.findUnique({
    where: { userId: BigInt(userId) },
    select: { id: true, companyName: true, verificationStatus: true },
  });
  if (!employer || employer.verificationStatus !== 'APPROVED') {
    throw new ApiError(403, 'Join as an employer first. You can post jobs after admin approval.', undefined, 'EMPLOYER_NOT_APPROVED');
  }
  const category = await assertCategory(prisma, data.categoryId);

  const row = {
    publicId: crypto.randomUUID(),
    employerId: employer.id,
    companyName: employer.companyName,
    categoryId: category.id,
    postedByUserId: BigInt(userId),
    createdByAdminId: null,
    status: 'PENDING_APPROVAL',
    publishedAt: null,
    applicationDeadline: toDate(data.applicationDeadline),
  };
  for (const key of PLAIN_FIELDS) if (data[key] !== undefined) row[key] = data[key];

  const created = await prisma.job.create({ data: row, include: INCLUDE });
  return toPostedJobDto(created);
};

const listMine = async ({ userId, status, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const mine = { postedByUserId: BigInt(userId) };
  const where = status ? { ...mine, status } : mine;
  const [rows, total, grouped] = await Promise.all([
    prisma.job.findMany({ where, include: INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...pageArgs({ page, pageSize }) }),
    prisma.job.count({ where }),
    prisma.job.groupBy({ by: ['status'], where: mine, _count: { _all: true } }),
  ]);
  const statusCounts = { PENDING_APPROVAL: 0, PUBLISHED: 0, CLOSED: 0, REJECTED: 0 };
  for (const g of grouped) if (g.status in statusCounts) statusCounts[g.status] = g._count._all;
  return { items: rows.map(toPostedJobDto), statusCounts, pagination: { page, pageSize, total } };
};

const getMine = async ({ userId, publicId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  return toPostedJobDto(await findMine(prisma, userId, publicId));
};

const update = async ({ userId, publicId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const existing = await findMine(prisma, userId, publicId);
  if (!EDITABLE.includes(existing.status)) {
    throw new ApiError(409, 'A closed job cannot be edited. Post a new job instead.', undefined, 'JOB_NOT_EDITABLE');
  }

  const changes = {};
  for (const key of PLAIN_FIELDS) if (data[key] !== undefined) changes[key] = data[key];
  if (data.applicationDeadline !== undefined) changes.applicationDeadline = toDate(data.applicationDeadline);
  if (data.categoryId !== undefined && BigInt(data.categoryId) !== existing.categoryId) {
    changes.categoryId = (await assertCategory(prisma, data.categoryId)).id;
  }

  const next = { ...existing, ...changes };
  if (!next.companyName) throw fieldError(400, 'Company or employer name is required', 'companyName', 'VALIDATION_ERROR');
  if (!next.contactPhone && !next.contactEmail) throw fieldError(400, 'Give a contact phone number or email', 'contactPhone', 'VALIDATION_ERROR');
  const min = changes.salaryMin !== undefined ? changes.salaryMin : money(existing.salaryMin);
  const max = changes.salaryMax !== undefined ? changes.salaryMax : money(existing.salaryMax);
  if (min != null && max != null && Number(max) < Number(min)) {
    throw fieldError(400, 'Maximum salary cannot be less than minimum salary', 'salaryMax', 'VALIDATION_ERROR');
  }

  // Any change to a published or rejected job goes back to the admin for review.
  if (existing.status !== 'PENDING_APPROVAL') {
    changes.status = 'PENDING_APPROVAL';
    changes.rejectionReason = null;
  }

  const updated = await prisma.job.update({ where: { id: existing.id }, data: changes, include: INCLUDE });
  return { job: toPostedJobDto(updated), sentForReview: existing.status !== 'PENDING_APPROVAL' };
};

const close = async ({ userId, publicId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const existing = await findMine(prisma, userId, publicId);
  if (!CLOSABLE.includes(existing.status)) {
    throw new ApiError(409, `A ${existing.status.toLowerCase().replace('_', ' ')} job cannot be closed`, undefined, 'INVALID_STATUS_TRANSITION');
  }
  const updated = await prisma.job.update({ where: { id: existing.id }, data: { status: 'CLOSED' }, include: INCLUDE });
  return toPostedJobDto(updated);
};

// --- Applicants of my job ---

const toApplicantDto = (a) => ({
  id: Number(a.id),
  status: a.status,
  coverLetter: a.coverLetter ?? null,
  resumeUrl: a.resumeUrl ?? null,
  appliedAt: a.appliedAt,
  applicant: a.applicant
    ? {
        publicId: a.applicant.publicId,
        fullName: a.applicant.fullName,
        phone: a.applicant.phone ?? null,
        email: a.applicant.email ?? null,
        avatarUrl: a.applicant.avatarUrl ?? null,
      }
    : null,
});

const APPLICANT_INCLUDE = { applicant: { select: { publicId: true, fullName: true, phone: true, email: true, avatarUrl: true } } };

const listApplications = async ({ userId, publicId, status, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const job = await findMine(prisma, userId, publicId);
  const where = { jobId: job.id, ...(status ? { status } : {}) };
  const [rows, total] = await Promise.all([
    prisma.jobApplication.findMany({ where, include: APPLICANT_INCLUDE, orderBy: [{ appliedAt: 'desc' }, { id: 'desc' }], ...pageArgs({ page, pageSize }) }),
    prisma.jobApplication.count({ where }),
  ]);
  return { job: { publicId: job.publicId, title: job.title, status: job.status }, items: rows.map(toApplicantDto), pagination: { page, pageSize, total } };
};

const setApplicationStatus = async ({ userId, publicId, applicationId, status }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const job = await findMine(prisma, userId, publicId);
  const application = await prisma.jobApplication.findFirst({ where: { id: BigInt(applicationId), jobId: job.id }, include: APPLICANT_INCLUDE });
  if (!application) throw new ApiError(404, 'Application not found', undefined, 'APPLICATION_NOT_FOUND');
  if (application.status === 'WITHDRAWN') {
    throw new ApiError(409, 'The applicant has withdrawn this application', undefined, 'APPLICATION_WITHDRAWN');
  }
  if (application.status === status) return toApplicantDto(application);

  const updated = await prisma.jobApplication.update({ where: { id: application.id }, data: { status }, include: APPLICANT_INCLUDE });
  await notify(prisma, {
    userId: application.applicantId,
    type: NOTIFICATION_TYPES.JOB_APPLICATION_STATUS,
    title: STATUS_LABEL[status],
    body: `Your application for "${job.title}" is now ${status.toLowerCase()}.`,
    data: { jobPublicId: job.publicId, applicationId: Number(application.id), status },
  });
  return toApplicantDto(updated);
};

module.exports = { EDITABLE, CLOSABLE, create, listMine, getMine, update, close, listApplications, setApplicationStatus, toApplicantDto, APPLICANT_INCLUDE };
