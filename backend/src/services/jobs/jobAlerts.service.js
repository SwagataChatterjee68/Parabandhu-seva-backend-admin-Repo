// "Job alerts" (app login): a job seeker saves what they look for (category, keyword, city,
// job type). When an admin publishes a matching job, the seeker gets an in-app notification
// (notifications table, type JOB_ALERT_MATCH).
const crypto = require('crypto');
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { NOTIFICATION_TYPES, notifyMany } = require('../notification.service');
const { JOB_TYPE, categoryDto, CATEGORY_SELECT, fieldError } = require('./jobShared');

const MAX_ALERTS_PER_USER = 10;
/** At most this many alerts are notified for one published job. */
const MAX_NOTIFIED_PER_JOB = 500;

const NOT_FOUND = () => new ApiError(404, 'Job alert not found', undefined, 'JOB_ALERT_NOT_FOUND');

const INCLUDE = { category: { select: CATEGORY_SELECT } };

const toDto = (r) => ({
  publicId: r.publicId,
  category: categoryDto(r.category),
  keyword: r.keyword ?? null,
  city: r.city ?? null,
  jobType: r.jobType ?? null,
  isActive: Boolean(r.isActive),
  lastNotifiedAt: r.lastNotifiedAt ?? null,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const assertCategory = async (prisma, categoryId) => {
  if (categoryId === null || categoryId === undefined) return null;
  const cat = await prisma.category.findFirst({ where: { id: BigInt(categoryId), categoryType: JOB_TYPE, isActive: true }, select: { id: true } });
  if (!cat) throw fieldError(400, 'Choose an active job category', 'categoryId', 'INVALID_CATEGORY');
  return cat.id;
};

const list = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const rows = await prisma.jobAlert.findMany({ where: { userId: BigInt(userId) }, include: INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  return { items: rows.map(toDto), limit: MAX_ALERTS_PER_USER };
};

const create = async ({ userId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const count = await prisma.jobAlert.count({ where: { userId: BigInt(userId) } });
  if (count >= MAX_ALERTS_PER_USER) {
    throw new ApiError(409, `You can keep up to ${MAX_ALERTS_PER_USER} job alerts. Delete one first.`, undefined, 'JOB_ALERT_LIMIT');
  }
  const categoryId = await assertCategory(prisma, data.categoryId);
  const created = await prisma.jobAlert.create({
    data: {
      publicId: crypto.randomUUID(),
      userId: BigInt(userId),
      categoryId,
      keyword: data.keyword ?? null,
      city: data.city ?? null,
      jobType: data.jobType ?? null,
      isActive: data.isActive ?? true,
    },
    include: INCLUDE,
  });
  return toDto(created);
};

const findMine = async (prisma, userId, publicId) => {
  const row = await prisma.jobAlert.findFirst({ where: { publicId, userId: BigInt(userId) }, include: INCLUDE });
  if (!row) throw NOT_FOUND();
  return row;
};

const update = async ({ userId, publicId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const existing = await findMine(prisma, userId, publicId);
  const changes = {};
  for (const key of ['keyword', 'city', 'jobType', 'isActive']) if (data[key] !== undefined) changes[key] = data[key];
  if (data.categoryId !== undefined) changes.categoryId = await assertCategory(prisma, data.categoryId);

  const next = {
    categoryId: changes.categoryId !== undefined ? changes.categoryId : existing.categoryId,
    keyword: changes.keyword !== undefined ? changes.keyword : existing.keyword,
    city: changes.city !== undefined ? changes.city : existing.city,
    jobType: changes.jobType !== undefined ? changes.jobType : existing.jobType,
  };
  if (!next.categoryId && !next.keyword && !next.city && !next.jobType) {
    throw fieldError(400, 'Choose at least one of category, keyword, city or job type', 'categoryId', 'VALIDATION_ERROR');
  }

  const updated = await prisma.jobAlert.update({ where: { id: existing.id }, data: changes, include: INCLUDE });
  return toDto(updated);
};

const remove = async ({ userId, publicId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const existing = await findMine(prisma, userId, publicId);
  await prisma.jobAlert.delete({ where: { id: existing.id } });
  return { publicId, deleted: true };
};

const lower = (v) => (v ? String(v).toLowerCase() : '');

/** Does a published job match an alert's text criteria (city, keyword)? Category/type are matched in SQL. */
const matchesText = (alert, job) => {
  if (alert.city) {
    const city = lower(alert.city);
    if (!lower(job.city).includes(city) && !lower(job.locality).includes(city)) return false;
  }
  if (alert.keyword) {
    const kw = lower(alert.keyword);
    const haystack = [job.title, job.companyName, job.description, job.category?.name].map(lower).join(' ');
    if (!haystack.includes(kw)) return false;
  }
  return true;
};

/**
 * Called after a job is published. Notifies the owners of matching active alerts (one
 * notification per user, never the poster). Best effort: never throws.
 */
const notifyMatchingAlerts = async (job, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  try {
    const alerts = await prisma.jobAlert.findMany({
      where: {
        isActive: true,
        OR: [{ categoryId: null }, ...(job.categoryId ? [{ categoryId: job.categoryId }] : [])],
        AND: [{ OR: [{ jobType: null }, { jobType: job.jobType }] }],
        ...(job.postedByUserId ? { userId: { not: job.postedByUserId } } : {}),
      },
      select: { id: true, userId: true, keyword: true, city: true },
      orderBy: { id: 'asc' },
      take: MAX_NOTIFIED_PER_JOB * 3,
    });

    const seen = new Set();
    const matched = [];
    for (const a of alerts) {
      const key = String(a.userId);
      if (seen.has(key) || !matchesText(a, job)) continue;
      seen.add(key);
      matched.push(a);
      if (matched.length >= MAX_NOTIFIED_PER_JOB) break;
    }
    if (!matched.length) return 0;

    const place = [job.locality, job.city].filter(Boolean).join(', ');
    const count = await notifyMany(
      prisma,
      matched.map((a) => ({
        userId: a.userId,
        type: NOTIFICATION_TYPES.JOB_ALERT_MATCH,
        title: 'New job for you',
        body: `${job.title}${job.companyName ? ` at ${job.companyName}` : ''}${place ? ` - ${place}` : ''}`,
        data: { jobPublicId: job.publicId },
      }))
    );
    await prisma.jobAlert.updateMany({ where: { id: { in: matched.map((a) => a.id) } }, data: { lastNotifiedAt: new Date() } });
    return count;
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error('[job alerts] matching failed:', err.message);
    return 0;
  }
};

module.exports = { MAX_ALERTS_PER_USER, MAX_NOTIFIED_PER_JOB, list, create, update, remove, matchesText, notifyMatchingAlerts };
