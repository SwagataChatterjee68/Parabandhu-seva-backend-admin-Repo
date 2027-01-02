// Complaints of clients about one of their own appointments or cases (L-35), and the admin
// side (L-44).
//
// An admin reads what the client wrote, who the two people are, and the code and status of the
// appointment or case. Case titles, notes, documents and the client's appointment note are
// never read here. Raising and reading complaints works while the public switches are off.
const ApiError = require('../../utils/ApiError');
const store = require('./appointment.store');
const notification = require('./legalNotification.service');
const { auditIn } = require('./legalAudit');
const { newCode } = require('./legalCode');

const OPEN = ['OPEN', 'IN_REVIEW'];
const MAX_OPEN = 5; // per client
const NEXT = { OPEN: ['IN_REVIEW', 'RESOLVED', 'REJECTED'], IN_REVIEW: ['RESOLVED', 'REJECTED'], RESOLVED: [], REJECTED: [] };
const NEWEST = [{ createdAt: 'desc' }, { id: 'desc' }];

const iso = (d) => (d ? new Date(d).toISOString() : null);
const notFound = () => new ApiError(404, 'Complaint not found', undefined, 'COMPLAINT_NOT_FOUND');

const COMMON = { id: true, complaintCode: true, category: true, status: true, createdAt: true, updatedAt: true, closedAt: true };
const CLIENT_SELECT = {
  ...COMMON,
  description: true,
  resolutionNote: true,
  appointment: { select: { appointmentCode: true } },
  legalCase: { select: { caseCode: true } },
};
const ADVOCATE = { select: { userId: true, user: { select: { publicId: true, fullName: true } } } };
// The list leaves out the text: it is read on the page of one complaint.
const LIST_SELECT = {
  ...COMMON,
  complainantId: true,
  complainant: { select: { publicId: true, fullName: true } },
  appointment: { select: { appointmentCode: true, status: true, appointmentAt: true, advocate: ADVOCATE } },
  legalCase: { select: { caseCode: true, status: true, advocate: ADVOCATE } },
};
const ADMIN_SELECT = { ...LIST_SELECT, description: true, resolutionNote: true, handledByAdmin: { select: { user: { select: { fullName: true } } } } };

const baseView = (c) => ({ complaintCode: c.complaintCode, category: c.category, status: c.status, createdAt: iso(c.createdAt), updatedAt: iso(c.updatedAt), closedAt: iso(c.closedAt) });
const clientView = (c) => ({
  ...baseView(c),
  appointmentCode: c.appointment?.appointmentCode ?? null,
  caseCode: c.legalCase?.caseCode ?? null,
  description: c.description,
  resolutionNote: c.resolutionNote,
});
const person = (user) => ({ publicId: user.publicId, fullName: user.fullName });
const listView = (c) => ({
  ...baseView(c),
  complainant: person(c.complainant),
  advocate: person((c.appointment || c.legalCase).advocate.user),
  appointment: c.appointment ? { appointmentCode: c.appointment.appointmentCode, status: c.appointment.status, startsAt: iso(c.appointment.appointmentAt) } : null,
  case: c.legalCase ? { caseCode: c.legalCase.caseCode, status: c.legalCase.status } : null,
});
const adminView = (c) => ({
  ...listView(c),
  description: c.description,
  resolutionNote: c.resolutionNote,
  handledBy: c.handledByAdmin ? { fullName: c.handledByAdmin.user.fullName } : null,
  nextStatuses: NEXT[c.status],
});

const findOne = async (client, where, select) => {
  const row = await client.legalComplaint.findFirst({ where, select });
  if (!row) throw notFound();
  return row;
};
const findPage = async (client, { where, select, page, pageSize }) => {
  const [rows, total] = await Promise.all([
    client.legalComplaint.findMany({ where, select, orderBy: NEWEST, skip: (page - 1) * pageSize, take: pageSize }),
    client.legalComplaint.count({ where }),
  ]);
  return { rows, pagination: { page, pageSize, total } };
};

// ---- Client -------------------------------------------------------------------------------------
// What the complaint is about. Always with the owner condition.
const findSubject = async (tx, clientId, { appointmentCode, caseCode }) => {
  const appointment = appointmentCode ? await store.find(tx, { appointmentCode, clientId }, { id: true, advocateId: true }) : null;
  const legalCase = caseCode ? await tx.legalCase.findFirst({ where: { caseCode, clientId }, select: { id: true, advocateId: true } }) : null;
  if (caseCode && !legalCase) throw new ApiError(404, 'Case not found', undefined, 'CASE_NOT_FOUND');
  if (appointment && legalCase && appointment.advocateId !== legalCase.advocateId) {
    throw new ApiError(400, 'The appointment and the case are with different advocates', undefined, 'COMPLAINT_SUBJECT_MISMATCH');
  }
  return { appointmentId: appointment?.id ?? null, caseId: legalCase?.id ?? null };
};

const create = async ({ userId, data }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const complainantId = BigInt(userId);
  const row = await store.inTransaction(prisma, async (tx) => {
    // Lock 1 (appointment.store.js): the limits below count correctly for two requests at once,
    // and an account deletion cannot run in between.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${complainantId} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: complainantId }, select: { status: true, deletedAt: true } });
    if (!user || user.status !== 'ACTIVE' || user.deletedAt) throw new ApiError(401, 'This account is not active', undefined, 'ACCOUNT_INACTIVE');
    const subject = await findSubject(tx, complainantId, data);
    const open = await tx.legalComplaint.findMany({ where: { complainantId, status: { in: OPEN } }, select: { complaintCode: true, category: true, appointmentId: true, caseId: true } });
    const same = open.find((c) => c.category === data.category && c.appointmentId === subject.appointmentId && c.caseId === subject.caseId);
    if (same) throw new ApiError(409, 'You already have an open complaint about this', { complaintCode: same.complaintCode }, 'COMPLAINT_ALREADY_OPEN');
    if (open.length >= MAX_OPEN) throw new ApiError(409, `You can have at most ${MAX_OPEN} open complaints. Please wait for an answer.`, { limit: MAX_OPEN }, 'COMPLAINT_LIMIT');
    return tx.legalComplaint.create({
      data: { complaintCode: newCode('LP'), complainantId, ...subject, category: data.category, description: data.description, status: 'OPEN', createdAt: now, updatedAt: now },
      select: CLIENT_SELECT,
    });
  });
  return { complaint: clientView(row) };
};

const listOwn = async ({ userId, page, pageSize }, deps = {}) => {
  const { rows, pagination } = await findPage(store.context(deps).prisma, { where: { complainantId: BigInt(userId) }, select: CLIENT_SELECT, page, pageSize });
  return { items: rows.map(clientView), pagination };
};
const getOwn = async ({ userId, code }, deps = {}) => ({
  complaint: clientView(await findOne(store.context(deps).prisma, { complaintCode: code, complainantId: BigInt(userId) }, CLIENT_SELECT)),
});

// ---- Admin --------------------------------------------------------------------------------------
const listForAdmin = async ({ status, category, code, page, pageSize }, deps = {}) => {
  const where = { ...(status ? { status } : {}), ...(category ? { category } : {}), ...(code ? { complaintCode: code } : {}) };
  const { rows, pagination } = await findPage(store.context(deps).prisma, { where, select: LIST_SELECT, page, pageSize });
  return { items: rows.map(listView), pagination };
};
const getForAdmin = async ({ code }, deps = {}) => ({ complaint: adminView(await findOne(store.context(deps).prisma, { complaintCode: code }, ADMIN_SELECT)) });

// note: the answer, which the client reads. Required when the complaint is closed (validator).
// It is not copied into the audit log.
const setStatus = async ({ code, status, note, admin, req }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const where = { complaintCode: code };
  const { complainantId, ...result } = await store.inTransaction(prisma, async (tx) => {
    const current = await findOne(tx, where, ADMIN_SELECT);
    if ([current.complainantId, (current.appointment || current.legalCase).advocate.userId].includes(BigInt(req.auth.userId))) {
      throw new ApiError(403, 'You are part of this complaint. Another admin must handle it.', undefined, 'OWN_COMPLAINT');
    }
    if (!NEXT[current.status].includes(status)) {
      throw new ApiError(409, `A complaint that is ${current.status} cannot become ${status}`, { status: current.status }, 'INVALID_TRANSITION');
    }
    const closes = !OPEN.includes(status);
    // The condition on the old status protects against two admins at the same moment.
    const { count } = await tx.legalComplaint.updateMany({
      where: { id: current.id, status: current.status },
      data: { status, handledByAdminId: BigInt(admin.adminUserId), updatedAt: now, ...(closes ? { resolutionNote: note, closedAt: now } : {}) },
    });
    if (count !== 1) throw new ApiError(409, 'The complaint was changed just now. Refresh and try again.', undefined, 'COMPLAINT_CHANGED');
    await auditIn(tx, { admin, req, action: 'LEGAL_COMPLAINT_STATUS_CHANGED', targetType: 'legal_complaint', targetId: current.id, metadata: { complaintCode: code, from: current.status, to: status } });
    return { complaint: adminView(await findOne(tx, where, ADMIN_SELECT)), complainantId: current.complainantId };
  });
  await notification.send('LEGAL_COMPLAINT_UPDATED', { userId: complainantId, complaintCode: code }, { ...deps, prisma });
  return result;
};

module.exports = { MAX_OPEN, create, listOwn, getOwn, listForAdmin, getForAdmin, setStatus };
