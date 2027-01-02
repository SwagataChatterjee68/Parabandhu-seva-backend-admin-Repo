// Practice areas: a fixed list managed by admins (decision U5). Areas are switched off,
// never deleted, because advocates, appointments and cases refer to them.
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { auditIn } = require('./legalAudit');

const ORDER = [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }];

const listActive = async (deps = {}) => {
  const rows = await (deps.prisma || getPrisma()).legalPracticeArea.findMany({ where: { isActive: true }, orderBy: ORDER });
  return { items: rows.map((r) => ({ id: Number(r.id), key: r.areaKey, name: r.name, description: r.description })) };
};

const WITH_COUNT = { _count: { select: { advocates: true } } };
const adminView = (r) => ({
  id: Number(r.id),
  key: r.areaKey,
  name: r.name,
  description: r.description,
  sortOrder: r.sortOrder,
  isActive: r.isActive,
  advocateCount: r._count ? r._count.advocates : 0,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

const listForAdmin = async (deps = {}) => {
  const rows = await (deps.prisma || getPrisma()).legalPracticeArea.findMany({ orderBy: ORDER, include: WITH_COUNT });
  return { items: rows.map(adminView) };
};

const create = async ({ data, admin, req }, deps = {}) => {
  try {
    return await (deps.prisma || getPrisma()).$transaction(async (tx) => {
      const { key, ...rest } = data;
      const row = await tx.legalPracticeArea.create({ data: { areaKey: key, ...rest } });
      await auditIn(tx, { admin, req, action: 'LEGAL_PRACTICE_AREA_CREATED', targetType: 'legal_practice_area', targetId: row.id, metadata: { areaKey: key, name: row.name } });
      return { practiceArea: adminView(row) };
    });
  } catch (err) {
    if (err.code === 'P2002') throw new ApiError(409, 'A practice area with this key already exists', undefined, 'PRACTICE_AREA_EXISTS');
    throw err;
  }
};

const update = async ({ id, data, admin, req }, deps = {}) =>
  (deps.prisma || getPrisma()).$transaction(async (tx) => {
    const where = { id: BigInt(id) };
    await tx.$queryRaw`SELECT id FROM legal_practice_areas WHERE id = ${where.id} FOR UPDATE`;
    const before = await tx.legalPracticeArea.findUnique({ where });
    if (!before) throw new ApiError(404, 'Practice area not found', undefined, 'PRACTICE_AREA_NOT_FOUND');
    const changed = Object.keys(data).filter((k) => before[k] !== data[k]);
    if (changed.length) {
      await tx.legalPracticeArea.update({ where, data });
      const pick = (from) => Object.fromEntries(changed.map((k) => [k, from[k]]));
      await auditIn(tx, { admin, req, action: 'LEGAL_PRACTICE_AREA_UPDATED', targetType: 'legal_practice_area', targetId: id, metadata: { before: pick(before), after: pick(data) } });
    }
    return { practiceArea: adminView(await tx.legalPracticeArea.findUnique({ where, include: WITH_COUNT })) };
  });

module.exports = { listActive, listForAdmin, create, update };
