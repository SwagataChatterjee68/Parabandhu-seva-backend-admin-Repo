// Admin Job Category management using Prisma 7 (`categories` where categoryType = 'JOB').
// Job categories are a flat list (no parent): Driver, Electrician, Tutor, ...
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { tryWriteAuditLog } = require('../audit.service');
const { toSlug, toCategoryDto } = require('./serviceCategories.service');

const JOB_TYPE = 'JOB';

/**
 * Common local job categories, offered once by POST /job-categories/defaults.
 * The first 8 are the app's "Popular job categories" (lowest sort order = shown first).
 * [name, description, icon key (JOB_CATEGORY_ICONS)]
 */
const DEFAULT_JOB_CATEGORIES = [
  ['Reception / Office', 'Receptionist, front desk, office assistant and back office', 'reception'],
  ['Sales / Retail', 'Shop staff, counter sales, field sales and retail', 'sales'],
  ['Teaching / Tuition', 'School teachers, home tutors and coaching centres', 'teaching'],
  ['Technical Work', 'Electrician, plumber, mechanic, AC and machine technicians', 'technical'],
  ['Healthcare Jobs', 'Nurse, caretaker, pharmacy, lab and clinic staff', 'healthcare'],
  ['Skilled Work', 'Carpenter, painter, tailor, beautician, mason and other trades', 'skilled'],
  ['IT / Computer Jobs', 'Computer operator, data entry, software and IT support', 'it-computer'],
  ['Other Jobs', 'Any other local work', 'other'],
  ['Driver', 'Car, auto, toto, truck and bike drivers', 'driver'],
  ['Delivery Partner', 'Food, parcel and grocery delivery', 'delivery'],
  ['Domestic Help', 'House maid, cleaning and household work', 'domestic-help'],
  ['Cook', 'Home cooks, hotel and restaurant cooks', 'cook'],
  ['Security Guard', 'Security for homes, shops, offices and apartments', 'security'],
  ['Electrician', 'Wiring, repair and electrical maintenance', 'electrician'],
  ['Plumber', 'Pipe fitting, repair and water supply work', 'plumber'],
  ['Carpenter', 'Furniture, doors and woodwork', 'carpenter'],
  ['Painter', 'House and wall painting', 'painter'],
  ['Mechanic', 'Bike, car and machine repair', 'mechanic'],
  ['Shop & Sales Staff', 'Shop assistants, sales and counter staff', 'sales'],
  ['Office Assistant', 'Office boy, peon and office support', 'office'],
  ['Data Entry / Computer Operator', 'Typing, data entry and computer work', 'data-entry'],
  ['Receptionist', 'Front desk and customer reception', 'reception'],
  ['Teacher / Tutor', 'School teachers and home tutors', 'teaching'],
  ['Nurse / Caretaker', 'Patient care, elderly care and nursing', 'healthcare'],
  ['Beautician', 'Salon and beauty parlour work', 'beautician'],
  ['Tailor', 'Stitching and garment work', 'tailor'],
  ['Construction Worker', 'Mason, helper and construction labour', 'construction'],
  ['Cleaning Staff', 'Housekeeping and cleaning for offices and buildings', 'cleaning'],
].map(([name, description, icon], index) => ({ name, description, icon, slug: toSlug(name), sortOrder: (index + 1) * 10 }));

/** Job category as the admin API returns it (adds the app icon key). */
const toJobCategoryDto = (row, jobCount = 0) => ({ ...toCategoryDto(row), icon: row.icon ?? null, jobCount });

const NOT_FOUND = () => new ApiError(404, 'Job category not found', undefined, 'CATEGORY_NOT_FOUND');
const SLUG_EXISTS = () => new ApiError(409, 'A job category with this slug already exists', undefined, 'CATEGORY_SLUG_EXISTS');

/** { categoryId(number) -> job count } for the given category ids. */
const jobCounts = async (prisma, ids) => {
  if (!ids.length) return new Map();
  const rows = await prisma.job.groupBy({
    by: ['categoryId'],
    where: { categoryId: { in: ids } },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [Number(r.categoryId), r._count._all]));
};

const findJobCategory = async (prisma, id) => {
  const row = await prisma.category.findFirst({ where: { id: BigInt(id), categoryType: JOB_TYPE } });
  if (!row) throw NOT_FOUND();
  return row;
};

const list = async ({ q, isActive, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const where = { categoryType: JOB_TYPE };
  if (typeof isActive === 'boolean') where.isActive = isActive;
  if (q) {
    where.OR = [{ name: { contains: q } }, { slug: { contains: q } }, { description: { contains: q } }];
  }

  const [rows, total] = await Promise.all([
    prisma.category.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.category.count({ where }),
  ]);
  const counts = await jobCounts(prisma, rows.map((r) => r.id));

  return {
    items: rows.map((r) => toJobCategoryDto(r, counts.get(Number(r.id)) ?? 0)),
    pagination: { page, pageSize, total },
  };
};

const getById = async (id, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await findJobCategory(prisma, id);
  const counts = await jobCounts(prisma, [row.id]);
  return toJobCategoryDto(row, counts.get(Number(row.id)) ?? 0);
};

const create = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const slug = data.slug || toSlug(data.name);

  try {
    const created = await prisma.category.create({
      data: {
        categoryType: JOB_TYPE,
        parentId: null,
        name: data.name,
        slug,
        description: data.description ?? null,
        icon: data.icon ?? null,
        sortOrder: data.sortOrder ?? 0,
        isActive: data.isActive ?? true,
      },
    });
    const dto = toJobCategoryDto(created, 0);
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'JOB_CATEGORY_CREATED',
      targetType: 'category',
      targetId: dto.id,
      req,
      metadata: { slug: dto.slug, name: dto.name },
    });
    return dto;
  } catch (err) {
    if (err.code === 'P2002') throw SLUG_EXISTS();
    throw err;
  }
};

/**
 * Adds the common local job categories that do not exist yet (matched by slug).
 * Safe to call more than once: existing categories are never changed.
 */
const createDefaults = async ({ admin, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const existing = await prisma.category.findMany({
    where: { categoryType: JOB_TYPE, slug: { in: DEFAULT_JOB_CATEGORIES.map((c) => c.slug) } },
    select: { slug: true },
  });
  const taken = new Set(existing.map((c) => c.slug));
  const missing = DEFAULT_JOB_CATEGORIES.filter((c) => !taken.has(c.slug));

  if (missing.length) {
    await prisma.category.createMany({
      data: missing.map((c) => ({ categoryType: JOB_TYPE, parentId: null, name: c.name, slug: c.slug, description: c.description, icon: c.icon, sortOrder: c.sortOrder, isActive: true })),
      skipDuplicates: true,
    });
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'JOB_CATEGORY_DEFAULTS_ADDED',
      targetType: 'category',
      targetId: null,
      req,
      metadata: { added: missing.map((c) => c.slug) },
    });
  }
  return { added: missing.length, skipped: DEFAULT_JOB_CATEGORIES.length - missing.length };
};

const update = async ({ admin, id, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const existing = await findJobCategory(prisma, id);

  const updateData = {};
  for (const key of ['name', 'slug', 'description', 'icon', 'sortOrder', 'isActive']) {
    if (data[key] !== undefined) updateData[key] = data[key];
  }

  try {
    const updated = await prisma.category.update({ where: { id: existing.id }, data: updateData });
    const counts = await jobCounts(prisma, [existing.id]);
    const dto = toJobCategoryDto(updated, counts.get(Number(existing.id)) ?? 0);
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'JOB_CATEGORY_UPDATED',
      targetType: 'category',
      targetId: dto.id,
      req,
      metadata: { slug: dto.slug, fields: Object.keys(updateData) },
    });
    return dto;
  } catch (err) {
    if (err.code === 'P2002') throw SLUG_EXISTS();
    throw err;
  }
};

/**
 * Activate / deactivate. An inactive category cannot be chosen for new or edited
 * jobs and its jobs cannot be (re)published; jobs already published stay as they are.
 */
const setStatus = async ({ admin, id, isActive, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const existing = await findJobCategory(prisma, id);

  const updated = await prisma.category.update({ where: { id: existing.id }, data: { isActive } });
  const counts = await jobCounts(prisma, [existing.id]);
  const dto = toJobCategoryDto(updated, counts.get(Number(existing.id)) ?? 0);
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'JOB_CATEGORY_STATUS_CHANGED',
    targetType: 'category',
    targetId: dto.id,
    req,
    metadata: { isActive },
  });
  return dto;
};

/** Deletes a category that no job uses. Otherwise: deactivate it instead. */
const remove = async ({ admin, id, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const existing = await findJobCategory(prisma, id);

  const inUse = await prisma.job.count({ where: { categoryId: existing.id } });
  if (inUse > 0) {
    throw new ApiError(409, 'Cannot delete a category that has jobs. Deactivate it instead.', undefined, 'CATEGORY_IN_USE');
  }

  await prisma.category.delete({ where: { id: existing.id } });
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'JOB_CATEGORY_DELETED',
    targetType: 'category',
    targetId: Number(existing.id),
    req,
    metadata: { slug: existing.slug },
  });
  return { id: Number(existing.id), deleted: true };
};

module.exports = { JOB_TYPE, DEFAULT_JOB_CATEGORIES, toJobCategoryDto, list, getById, create, createDefaults, update, setStatus, remove };
