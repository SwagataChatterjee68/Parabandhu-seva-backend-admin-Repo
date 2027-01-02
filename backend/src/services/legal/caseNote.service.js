// Notes of a case (L-31).
//   SHARED   an update that the client and the advocate both read
//   PRIVATE  only its author. It creates no history entry and no notification, and does not
//            change the time of the case, so the other side cannot even tell that it exists.
const ApiError = require('../../utils/ApiError');
const store = require('./appointment.store');
const cases = require('./legalCase.store');
const rules = require('./caseStatus.rules');

const MAX_NOTES = 1000; // per author and case
const SELECT = { id: true, authorUserId: true, visibility: true, body: true, createdAt: true };

const visibleTo = (userId) => ({ deletedAt: null, OR: [{ visibility: 'SHARED' }, { authorUserId: BigInt(userId) }] });
const view = (n, c, userId) => ({
  id: Number(n.id),
  visibility: n.visibility,
  body: n.body,
  by: n.authorUserId === c.clientId ? 'CLIENT' : 'ADVOCATE',
  mine: n.authorUserId === BigInt(userId),
  createdAt: cases.iso(n.createdAt),
});

const list = async ({ side, userId, code, visibility, page, pageSize }, deps = {}) => {
  const { prisma } = store.context(deps);
  const c = await cases.find(prisma, { side, userId, code });
  const where = { caseId: c.id, ...visibleTo(userId), ...(visibility ? { visibility } : {}) };
  const [rows, total] = await Promise.all([
    prisma.legalCaseNote.findMany({ where, select: SELECT, orderBy: { id: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.legalCaseNote.count({ where }),
  ]);
  return { items: rows.map((n) => view(n, c, userId)), pagination: { page, pageSize, total } };
};

const add = async ({ side, userId, code, visibility, body }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const { c, note } = await cases.change(prisma, { side, userId, code }, now, async (tx, current) => {
    rules.assertWritable(current.status);
    const authorUserId = BigInt(userId);
    if ((await tx.legalCaseNote.count({ where: { caseId: current.id, authorUserId } })) >= MAX_NOTES) throw new ApiError(409, 'This case has too many notes', undefined, 'NOTE_LIMIT');
    const row = await tx.legalCaseNote.create({ data: { caseId: current.id, authorUserId, visibility, body, createdAt: now, updatedAt: now }, select: SELECT });
    if (visibility === 'SHARED') await cases.touch(tx, current, now);
    return { c: current, note: view(row, current, userId) };
  });
  if (visibility === 'SHARED') await cases.tellOther('LEGAL_CASE_UPDATED', c, side, { ...deps, prisma });
  return { note };
};

// Own notes only. The text is emptied, not only hidden.
const remove = async ({ side, userId, code, id }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  return cases.change(prisma, { side, userId, code }, now, async (tx, c) => {
    rules.assertWritable(c.status);
    const { count } = await tx.legalCaseNote.updateMany({
      where: { id: BigInt(id), caseId: c.id, authorUserId: BigInt(userId), deletedAt: null },
      data: { body: null, deletedAt: now, updatedAt: now },
    });
    if (!count) throw new ApiError(404, 'Note not found', undefined, 'NOTE_NOT_FOUND');
    return { id, deleted: true };
  });
};

module.exports = { list, add, remove };
