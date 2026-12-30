// Government Jobs & Exams notices (`govt_job_notices`).
//
//   App (public, read only): PUBLISHED notices, by tab
//     ALL | CENTRAL | STATE (default state West Bengal) | EXAM_UPDATES (admit card, result,
//     exam date, syllabus, answer key), by notice type, and "upcoming" exams.
//   Admin (jobs.manage): create, edit, publish / archive / back to draft, delete.
const crypto = require('crypto');
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { tryWriteAuditLog } = require('./audit.service');
const { removeUnusedFile } = require('./fileStore.service');
const { EXAM_UPDATE_TYPES } = require('../validators/govtNotice.validators');

const DEFAULT_STATE = 'West Bengal';

const dateOnly = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const todayUtc = () => new Date().toISOString().slice(0, 10);
const toDate = (v) => (v ? new Date(`${v}T00:00:00.000Z`) : null);

const NOT_FOUND = () => new ApiError(404, 'Notice not found', undefined, 'NOTICE_NOT_FOUND');
const fieldError = (message, field) => new ApiError(400, message, [{ field, message }], 'VALIDATION_ERROR');

const toPublicDto = (r) => ({
  publicId: r.publicId,
  title: r.title,
  organization: r.organization,
  scope: r.scope,
  stateName: r.stateName ?? null,
  noticeType: r.noticeType,
  summary: r.summary ?? null,
  details: r.details ?? null,
  vacancies: r.vacancies ?? null,
  qualification: r.qualification ?? null,
  applicationStartDate: dateOnly(r.applicationStartDate),
  lastDate: dateOnly(r.lastDate),
  examDate: dateOnly(r.examDate),
  officialUrl: r.officialUrl ?? null,
  attachmentUrl: r.attachmentUrl ?? null,
  isApplicationOpen: Boolean(r.lastDate) && dateOnly(r.lastDate) >= todayUtc() && (!r.applicationStartDate || dateOnly(r.applicationStartDate) <= todayUtc()),
  publishedAt: r.publishedAt ?? null,
});

const toAdminDto = (r) => ({
  ...toPublicDto(r),
  status: r.status,
  notifiedAt: r.notifiedAt ?? null, // when app users got the push notification
  createdBy: r.createdByAdmin?.user?.fullName ?? null,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const ADMIN_INCLUDE = { createdByAdmin: { select: { user: { select: { fullName: true } } } } };

// --- Public ---

const publicWhere = ({ tab = 'ALL', state, type, upcoming, q }) => {
  const and = [{ status: 'PUBLISHED' }];
  if (tab === 'CENTRAL') and.push({ scope: 'CENTRAL' });
  if (tab === 'STATE') and.push({ scope: 'STATE', stateName: state || DEFAULT_STATE });
  if (tab === 'EXAM_UPDATES') and.push({ noticeType: { in: EXAM_UPDATE_TYPES } });
  if (tab !== 'STATE' && state) and.push({ OR: [{ scope: 'CENTRAL' }, { stateName: state }] });
  if (type) and.push({ noticeType: type });
  if (upcoming) and.push({ examDate: { gte: toDate(todayUtc()) } });
  if (q) and.push({ OR: [{ title: { contains: q } }, { organization: { contains: q } }, { summary: { contains: q } }] });
  return { AND: and };
};

const publicList = async (query, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { page = 1, pageSize = 20, upcoming } = query;
  const where = publicWhere(query);
  const orderBy = upcoming ? [{ examDate: 'asc' }, { id: 'desc' }] : [{ publishedAt: 'desc' }, { id: 'desc' }];
  const [rows, total] = await Promise.all([
    prisma.govtJobNotice.findMany({ where, orderBy, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.govtJobNotice.count({ where }),
  ]);
  return { items: rows.map(toPublicDto), pagination: { page, pageSize, total } };
};

const publicGet = async (publicId, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.govtJobNotice.findUnique({ where: { publicId } });
  if (!row || row.status !== 'PUBLISHED') throw NOT_FOUND();
  return toPublicDto(row);
};

// --- Admin ---

const dropAttachment = (prisma, url, deps) => removeUnusedFile(url, (attachmentUrl) => prisma.govtJobNotice.count({ where: { attachmentUrl } }), deps);

const PLAIN_FIELDS = ['title', 'organization', 'scope', 'stateName', 'noticeType', 'summary', 'details', 'vacancies', 'qualification', 'officialUrl', 'attachmentUrl'];
const DATE_FIELDS = ['applicationStartDate', 'lastDate', 'examDate'];

const adminList = async ({ q, status, scope, type, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const base = {};
  if (scope) base.scope = scope;
  if (type) base.noticeType = type;
  if (q) base.OR = [{ title: { contains: q } }, { organization: { contains: q } }, { stateName: { contains: q } }];
  const where = status ? { ...base, status } : base;
  const [rows, total, grouped] = await Promise.all([
    prisma.govtJobNotice.findMany({ where, include: ADMIN_INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.govtJobNotice.count({ where }),
    prisma.govtJobNotice.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
  ]);
  const statusCounts = { DRAFT: 0, PUBLISHED: 0, ARCHIVED: 0 };
  for (const g of grouped) statusCounts[g.status] = g._count._all;
  return { items: rows.map(toAdminDto), pagination: { page, pageSize, total }, statusCounts };
};

const findNotice = async (prisma, publicId) => {
  const row = await prisma.govtJobNotice.findUnique({ where: { publicId }, include: ADMIN_INCLUDE });
  if (!row) throw NOT_FOUND();
  return row;
};

const adminGet = async (publicId, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  return toAdminDto(await findNotice(prisma, publicId));
};

const create = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const publish = data.status === 'PUBLISHED';
  const row = {
    publicId: crypto.randomUUID(),
    status: publish ? 'PUBLISHED' : 'DRAFT',
    publishedAt: publish ? new Date() : null,
    createdByAdminId: admin?.adminUserId != null ? BigInt(admin.adminUserId) : null,
  };
  for (const key of PLAIN_FIELDS) if (data[key] !== undefined) row[key] = data[key];
  for (const key of DATE_FIELDS) if (data[key] !== undefined) row[key] = toDate(data[key]);
  if (row.scope === 'CENTRAL') row.stateName = null;

  const created = await prisma.govtJobNotice.create({ data: row, include: ADMIN_INCLUDE });
  const dto = toAdminDto(created);
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'GOVT_NOTICE_CREATED',
    targetType: 'govt_job_notice',
    targetId: Number(created.id),
    req,
    metadata: { publicId: dto.publicId, title: dto.title, status: dto.status },
  });
  return dto;
};

const update = async ({ admin, publicId, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const existing = await findNotice(prisma, publicId);

  const changes = {};
  for (const key of PLAIN_FIELDS) if (data[key] !== undefined) changes[key] = data[key];
  for (const key of DATE_FIELDS) if (data[key] !== undefined) changes[key] = toDate(data[key]);

  const scope = changes.scope ?? existing.scope;
  if (scope === 'CENTRAL') changes.stateName = null;
  const stateName = changes.stateName !== undefined ? changes.stateName : existing.stateName;
  if (scope === 'STATE' && !stateName) throw fieldError('Give the state for a state government notice', 'stateName');
  const start = dateOnly(changes.applicationStartDate !== undefined ? changes.applicationStartDate : existing.applicationStartDate);
  const last = dateOnly(changes.lastDate !== undefined ? changes.lastDate : existing.lastDate);
  if (start && last && last < start) throw fieldError('Last date cannot be before the application start date', 'lastDate');

  const updated = await prisma.govtJobNotice.update({ where: { id: existing.id }, data: changes, include: ADMIN_INCLUDE });
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'GOVT_NOTICE_UPDATED',
    targetType: 'govt_job_notice',
    targetId: Number(existing.id),
    req,
    metadata: { publicId, fields: Object.keys(changes) },
  });
  if (existing.attachmentUrl && updated.attachmentUrl !== existing.attachmentUrl) await dropAttachment(prisma, existing.attachmentUrl, deps);
  return toAdminDto(updated);
};

const STATUS_ACTIONS = { PUBLISHED: 'GOVT_NOTICE_PUBLISHED', ARCHIVED: 'GOVT_NOTICE_ARCHIVED', DRAFT: 'GOVT_NOTICE_UNPUBLISHED' };

const setStatus = async ({ admin, publicId, status, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const existing = await findNotice(prisma, publicId);
  if (existing.status === status) {
    throw new ApiError(409, `The notice is already ${status.toLowerCase()}`, undefined, 'NOTICE_STATUS_UNCHANGED');
  }
  const data = { status };
  if (status === 'PUBLISHED') data.publishedAt = existing.publishedAt ?? new Date();
  if (status === 'DRAFT') data.publishedAt = null;

  const updated = await prisma.govtJobNotice.update({ where: { id: existing.id }, data, include: ADMIN_INCLUDE });
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: STATUS_ACTIONS[status],
    targetType: 'govt_job_notice',
    targetId: Number(existing.id),
    req,
    metadata: { publicId, from: existing.status, to: status },
  });
  return toAdminDto(updated);
};

const remove = async ({ admin, publicId, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const existing = await findNotice(prisma, publicId);
  await prisma.govtJobNotice.delete({ where: { id: existing.id } });
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'GOVT_NOTICE_DELETED',
    targetType: 'govt_job_notice',
    targetId: Number(existing.id),
    req,
    metadata: { publicId, title: existing.title },
  });
  if (existing.attachmentUrl) await dropAttachment(prisma, existing.attachmentUrl, deps);
  return { publicId, deleted: true };
};

module.exports = { DEFAULT_STATE, publicWhere, publicList, publicGet, adminList, adminGet, create, update, setStatus, remove, toPublicDto };
