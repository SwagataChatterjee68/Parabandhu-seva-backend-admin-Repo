// Job seeker side of Local Jobs (app login): apply, "My applications", withdraw, saved jobs.
//
// Rules
//  * Only a PUBLISHED job whose application deadline has not passed accepts applications.
//  * One application per user and job (uq_job_applicant). A WITHDRAWN application can be
//    sent again (the same row goes back to APPLIED); any other existing one -> 409.
//  * A user cannot apply to a job they posted.
//  * The employer's contact details are given only after applying.
//  * Withdrawing is possible while APPLIED, SHORTLISTED or INTERVIEW.
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { NOTIFICATION_TYPES, notify } = require('../notification.service');
const {
  PUBLIC_INCLUDE,
  deadlinePassed,
  toJobCardDto,
  toJobDetailDto,
  contactDto,
  JOB_NOT_FOUND,
  pageArgs,
} = require('./jobShared');

const WITHDRAWABLE = ['APPLIED', 'SHORTLISTED', 'INTERVIEW'];

const APPLICATION_NOT_FOUND = () => new ApiError(404, 'Application not found', undefined, 'APPLICATION_NOT_FOUND');

const findJob = async (prisma, publicId) => {
  const job = await prisma.job.findUnique({ where: { publicId }, include: PUBLIC_INCLUDE });
  if (!job) throw JOB_NOT_FOUND();
  return job;
};

const isOwnJob = (job, userId) => job.postedByUserId !== null && job.postedByUserId !== undefined && String(job.postedByUserId) === String(userId);

/** Why this user cannot apply right now, or null when they can. */
const applyBlocker = (job, userId) => {
  if (job.status !== 'PUBLISHED') return new ApiError(409, 'This job is not accepting applications', undefined, 'JOB_NOT_OPEN');
  if (deadlinePassed(job)) return new ApiError(409, 'The last date to apply for this job has passed', undefined, 'JOB_DEADLINE_PASSED');
  if (isOwnJob(job, userId)) return new ApiError(409, 'You cannot apply to a job you posted', undefined, 'OWN_JOB');
  return null;
};

const toApplicationDto = (a, { withContact = false } = {}) => ({
  id: Number(a.id),
  status: a.status,
  coverLetter: a.coverLetter ?? null,
  resumeUrl: a.resumeUrl ?? null,
  appliedAt: a.appliedAt,
  canWithdraw: WITHDRAWABLE.includes(a.status),
  job: a.job ? { ...toJobCardDto(a.job), status: a.job.status } : undefined,
  ...(withContact && a.job ? { contact: contactDto(a.job) } : {}),
});

/** The signed-in user's relation to one job: applied? saved? can apply? */
const getMyStatus = async ({ userId, publicId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const job = await findJob(prisma, publicId);
  const [application, saved] = await Promise.all([
    prisma.jobApplication.findUnique({ where: { jobId_applicantId: { jobId: job.id, applicantId: BigInt(userId) } } }),
    prisma.savedJob.findUnique({ where: { userId_jobId: { userId: BigInt(userId), jobId: job.id } } }),
  ]);
  // A job that is no longer published is still visible to someone who applied to it.
  if (job.status !== 'PUBLISHED' && !application) throw JOB_NOT_FOUND();

  const active = application && application.status !== 'WITHDRAWN';
  const blocker = active ? null : applyBlocker(job, userId);
  return {
    jobPublicId: job.publicId,
    jobStatus: job.status,
    hasApplied: Boolean(active),
    application: application ? { id: Number(application.id), status: application.status, appliedAt: application.appliedAt } : null,
    isSaved: Boolean(saved),
    isOwnJob: isOwnJob(job, userId),
    canApply: !active && !blocker,
    cannotApplyReason: active ? 'ALREADY_APPLIED' : blocker ? blocker.errorCode : null,
    contact: active || isOwnJob(job, userId) ? contactDto(job) : null,
  };
};

const apply = async ({ userId, publicId, data = {} }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const job = await findJob(prisma, publicId);
  const blocker = applyBlocker(job, userId);
  if (blocker) throw blocker;

  const applicantId = BigInt(userId);
  const key = { jobId_applicantId: { jobId: job.id, applicantId } };
  const existing = await prisma.jobApplication.findUnique({ where: key });
  const values = { coverLetter: data.coverLetter ?? null, resumeUrl: data.resumeUrl ?? null };

  let application;
  let reapplied = false;
  if (existing) {
    if (existing.status !== 'WITHDRAWN') {
      throw new ApiError(409, 'You have already applied to this job', undefined, 'ALREADY_APPLIED');
    }
    application = await prisma.jobApplication.update({ where: { id: existing.id }, data: { ...values, status: 'APPLIED', appliedAt: new Date() } });
    reapplied = true;
  } else {
    try {
      application = await prisma.jobApplication.create({ data: { jobId: job.id, applicantId, ...values, status: 'APPLIED' } });
    } catch (err) {
      if (err.code === 'P2002') throw new ApiError(409, 'You have already applied to this job', undefined, 'ALREADY_APPLIED');
      throw err;
    }
  }

  if (job.postedByUserId) {
    const applicant = await prisma.user.findUnique({ where: { id: applicantId }, select: { fullName: true } });
    await notify(prisma, {
      userId: job.postedByUserId,
      type: NOTIFICATION_TYPES.JOB_APPLICATION_RECEIVED,
      title: 'New job application',
      body: `${applicant?.fullName || 'Someone'} applied for "${job.title}"`,
      data: { jobPublicId: job.publicId, applicationId: Number(application.id) },
    });
  }

  return { application: toApplicationDto({ ...application, job }, { withContact: true }), reapplied };
};

const listMine = async ({ userId, status, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const where = { applicantId: BigInt(userId), ...(status ? { status } : {}) };
  const [rows, total, grouped] = await Promise.all([
    prisma.jobApplication.findMany({
      where,
      include: { job: { include: PUBLIC_INCLUDE } },
      orderBy: [{ appliedAt: 'desc' }, { id: 'desc' }],
      ...pageArgs({ page, pageSize }),
    }),
    prisma.jobApplication.count({ where }),
    prisma.jobApplication.groupBy({ by: ['status'], where: { applicantId: BigInt(userId) }, _count: { _all: true } }),
  ]);
  const statusCounts = { APPLIED: 0, SHORTLISTED: 0, INTERVIEW: 0, SELECTED: 0, REJECTED: 0, WITHDRAWN: 0 };
  for (const g of grouped) statusCounts[g.status] = g._count._all;
  return { items: rows.map((a) => toApplicationDto(a)), statusCounts, pagination: { page, pageSize, total } };
};

const findMine = async (prisma, userId, applicationId) => {
  const row = await prisma.jobApplication.findFirst({
    where: { id: BigInt(applicationId), applicantId: BigInt(userId) },
    include: { job: { include: PUBLIC_INCLUDE } },
  });
  if (!row) throw APPLICATION_NOT_FOUND();
  return row;
};

const getMine = async ({ userId, applicationId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await findMine(prisma, userId, applicationId);
  const dto = toApplicationDto(row, { withContact: row.status !== 'WITHDRAWN' });
  return { ...dto, job: { ...toJobDetailDto(row.job), status: row.job.status } };
};

const withdraw = async ({ userId, applicationId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await findMine(prisma, userId, applicationId);
  if (row.status === 'WITHDRAWN') throw new ApiError(409, 'This application is already withdrawn', undefined, 'APPLICATION_ALREADY_WITHDRAWN');
  if (!WITHDRAWABLE.includes(row.status)) {
    throw new ApiError(409, `A ${row.status.toLowerCase()} application cannot be withdrawn`, undefined, 'APPLICATION_NOT_WITHDRAWABLE');
  }
  const updated = await prisma.jobApplication.update({ where: { id: row.id }, data: { status: 'WITHDRAWN' } });

  if (row.job.postedByUserId) {
    await notify(prisma, {
      userId: row.job.postedByUserId,
      type: NOTIFICATION_TYPES.JOB_APPLICATION_WITHDRAWN,
      title: 'Application withdrawn',
      body: `An applicant withdrew their application for "${row.job.title}"`,
      data: { jobPublicId: row.job.publicId, applicationId: Number(row.id) },
    });
  }
  return toApplicationDto({ ...updated, job: row.job });
};

// --- Saved jobs ---

const save = async ({ userId, publicId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const job = await findJob(prisma, publicId);
  if (job.status !== 'PUBLISHED') throw JOB_NOT_FOUND();
  const key = { userId_jobId: { userId: BigInt(userId), jobId: job.id } };
  const existing = await prisma.savedJob.findUnique({ where: key });
  if (!existing) {
    try {
      await prisma.savedJob.create({ data: { userId: BigInt(userId), jobId: job.id } });
    } catch (err) {
      if (err.code !== 'P2002') throw err; // saved twice at the same time: already saved
    }
  }
  return { jobPublicId: job.publicId, isSaved: true, alreadySaved: Boolean(existing) };
};

const unsave = async ({ userId, publicId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const job = await findJob(prisma, publicId);
  const r = await prisma.savedJob.deleteMany({ where: { userId: BigInt(userId), jobId: job.id } });
  return { jobPublicId: job.publicId, isSaved: false, removed: r.count > 0 };
};

/** Saved jobs, newest first. Jobs that are no longer published are listed with their status. */
const listSaved = async ({ userId, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const where = { userId: BigInt(userId) };
  const [rows, total] = await Promise.all([
    prisma.savedJob.findMany({ where, include: { job: { include: PUBLIC_INCLUDE } }, orderBy: [{ savedAt: 'desc' }], ...pageArgs({ page, pageSize }) }),
    prisma.savedJob.count({ where }),
  ]);
  return {
    items: rows.map((s) => ({
      savedAt: s.savedAt,
      job: { ...toJobCardDto(s.job), status: s.job.status, acceptingApplications: s.job.status === 'PUBLISHED' && !deadlinePassed(s.job) },
    })),
    pagination: { page, pageSize, total },
  };
};

module.exports = { WITHDRAWABLE, getMyStatus, apply, listMine, getMine, withdraw, save, unsave, listSaved };
