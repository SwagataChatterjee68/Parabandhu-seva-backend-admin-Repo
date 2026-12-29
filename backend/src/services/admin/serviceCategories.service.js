// Admin Service Category management using Prisma 7 (`categories` where categoryType = 'SERVICE').
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { tryWriteAuditLog } = require('../audit.service');

const SERVICE_TYPE = 'SERVICE';
const MAX_CATEGORY_DEPTH = 32;

const toSlug = (name) => {
  const base = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 140);
  if (base.length < 2) {
    throw new ApiError(400, 'Provide a valid slug or a name with at least 2 alphanumeric characters', undefined, 'VALIDATION_ERROR');
  }
  return base;
};

const toCategoryDto = (row) => ({
  id: Number(row.id),
  parentId: row.parentId !== null && row.parentId !== undefined ? Number(row.parentId) : null,
  categoryType: row.categoryType,
  name: row.name,
  slug: row.slug,
  description: row.description ?? null,
  icon: row.icon ?? null,
  sortOrder: row.sortOrder,
  isActive: Boolean(row.isActive),
});

const assertServiceParent = async (prisma, parentId, selfId = null) => {
  if (parentId === null || parentId === undefined) return;
  const targetSelfId = selfId !== null && selfId !== undefined ? BigInt(selfId) : null;
  let currentId = BigInt(parentId);
  if (targetSelfId !== null && currentId === targetSelfId) {
    throw new ApiError(400, 'A category cannot be its own parent', undefined, 'INVALID_PARENT_CATEGORY');
  }

  const visited = new Set();
  while (currentId !== null && currentId !== undefined) {
    if (visited.has(currentId)) {
      throw new ApiError(400, 'Existing circular category hierarchy detected', undefined, 'CATEGORY_CYCLE_DETECTED');
    }
    visited.add(currentId);
    if (visited.size > MAX_CATEGORY_DEPTH) {
      throw new ApiError(400, 'Category hierarchy exceeds maximum allowed depth', undefined, 'CATEGORY_CYCLE_DETECTED');
    }

    const node = await prisma.category.findFirst({
      where: { id: currentId, categoryType: SERVICE_TYPE },
      select: { id: true, parentId: true },
    });
    if (!node) {
      throw new ApiError(400, 'Parent category must be an existing SERVICE category', undefined, 'INVALID_PARENT_CATEGORY');
    }
    if (targetSelfId !== null && node.id === targetSelfId) {
      throw new ApiError(400, 'Circular parent-child category relationship is not allowed', undefined, 'CATEGORY_CYCLE_DETECTED');
    }
    currentId = node.parentId ?? null;
  }
};

const list = async ({ q, isActive, parentId, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const where = { categoryType: SERVICE_TYPE };
  if (typeof isActive === 'boolean') where.isActive = isActive;
  if (parentId !== undefined) where.parentId = BigInt(parentId);
  if (q) {
    where.OR = [
      { name: { contains: q } },
      { slug: { contains: q } },
      { description: { contains: q } },
    ];
  }

  const skip = (page - 1) * pageSize;
  const [rows, total] = await Promise.all([
    prisma.category.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      skip,
      take: pageSize,
    }),
    prisma.category.count({ where }),
  ]);

  return {
    items: rows.map(toCategoryDto),
    pagination: { page, pageSize, total },
  };
};

const getById = async (id, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.category.findFirst({
    where: { id: BigInt(id), categoryType: SERVICE_TYPE },
  });
  if (!row) throw new ApiError(404, 'Service category not found', undefined, 'CATEGORY_NOT_FOUND');
  return toCategoryDto(row);
};

const create = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  await assertServiceParent(prisma, data.parentId);
  const slug = data.slug || toSlug(data.name);

  try {
    const created = await prisma.category.create({
      data: {
        categoryType: SERVICE_TYPE,
        parentId: data.parentId !== null && data.parentId !== undefined ? BigInt(data.parentId) : null,
        name: data.name,
        slug,
        description: data.description ?? null,
        icon: data.icon ?? null,
        sortOrder: data.sortOrder ?? 0,
        isActive: data.isActive ?? true,
      },
    });
    const dto = toCategoryDto(created);
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'SERVICE_CATEGORY_CREATED',
      targetType: 'category',
      targetId: dto.id,
      req,
      metadata: { slug: dto.slug, name: dto.name },
    });
    return dto;
  } catch (err) {
    if (err.code === 'P2002') {
      throw new ApiError(409, 'A SERVICE category with this slug already exists', undefined, 'CATEGORY_SLUG_EXISTS');
    }
    if (err.code === 'P2003') {
      throw new ApiError(400, 'Invalid parent category', undefined, 'INVALID_PARENT_CATEGORY');
    }
    throw err;
  }
};

const update = async ({ admin, id, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const existing = await prisma.category.findFirst({
    where: { id: BigInt(id), categoryType: SERVICE_TYPE },
  });
  if (!existing) throw new ApiError(404, 'Service category not found', undefined, 'CATEGORY_NOT_FOUND');

  if (data.parentId !== undefined) {
    await assertServiceParent(prisma, data.parentId, existing.id);
  }

  const updateData = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.slug !== undefined) updateData.slug = data.slug;
  if (data.parentId !== undefined) updateData.parentId = data.parentId === null ? null : BigInt(data.parentId);
  if (data.description !== undefined) updateData.description = data.description;
  if (data.icon !== undefined) updateData.icon = data.icon;
  if (data.sortOrder !== undefined) updateData.sortOrder = data.sortOrder;
  if (data.isActive !== undefined) updateData.isActive = data.isActive;

  try {
    const runUpdate = async (tx) => {
      const updated = await tx.category.update({
        where: { id: existing.id },
        data: updateData,
      });
      let unpublishedCount = 0;
      if (data.isActive === false) {
        const res = await tx.serviceCatalog.updateMany({
          where: { categoryId: existing.id, isPublished: true },
          data: { isPublished: false, publishedAt: null },
        });
        unpublishedCount = res?.count ?? 0;
      }
      return { updated, unpublishedCount };
    };

    const { updated, unpublishedCount } =
      typeof prisma.$transaction === 'function'
        ? await prisma.$transaction((tx) => runUpdate(tx))
        : await runUpdate(prisma);

    const dto = toCategoryDto(updated);
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'SERVICE_CATEGORY_UPDATED',
      targetType: 'category',
      targetId: dto.id,
      req,
      metadata: { slug: dto.slug, fields: Object.keys(updateData), unpublishedServices: unpublishedCount },
    });
    return dto;
  } catch (err) {
    if (err.code === 'P2002') {
      throw new ApiError(409, 'A SERVICE category with this slug already exists', undefined, 'CATEGORY_SLUG_EXISTS');
    }
    if (err.code === 'P2003') {
      throw new ApiError(400, 'Invalid parent category', undefined, 'INVALID_PARENT_CATEGORY');
    }
    throw err;
  }
};

const setStatus = async ({ admin, id, isActive, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const existing = await prisma.category.findFirst({
    where: { id: BigInt(id), categoryType: SERVICE_TYPE },
  });
  if (!existing) throw new ApiError(404, 'Service category not found', undefined, 'CATEGORY_NOT_FOUND');

  const runStatusChange = async (tx) => {
    const updated = await tx.category.update({
      where: { id: existing.id },
      data: { isActive },
    });
    let unpublishedCount = 0;
    if (!isActive) {
      const res = await tx.serviceCatalog.updateMany({
        where: { categoryId: existing.id, isPublished: true },
        data: { isPublished: false, publishedAt: null },
      });
      unpublishedCount = res?.count ?? 0;
    }
    return { updated, unpublishedCount };
  };

  const { updated, unpublishedCount } =
    typeof prisma.$transaction === 'function'
      ? await prisma.$transaction((tx) => runStatusChange(tx))
      : await runStatusChange(prisma);

  const dto = toCategoryDto(updated);
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'SERVICE_CATEGORY_STATUS_CHANGED',
    targetType: 'category',
    targetId: dto.id,
    req,
    metadata: { isActive, unpublishedServices: unpublishedCount },
  });
  return dto;
};

const remove = async ({ admin, id, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const existing = await prisma.category.findFirst({
    where: { id: BigInt(id), categoryType: SERVICE_TYPE },
  });
  if (!existing) throw new ApiError(404, 'Service category not found', undefined, 'CATEGORY_NOT_FOUND');

  const [catalogCount, listingCount, childCount] = await Promise.all([
    prisma.serviceCatalog.count({ where: { categoryId: existing.id } }),
    prisma.serviceListing.count({ where: { categoryId: existing.id } }),
    prisma.category.count({ where: { parentId: existing.id } }),
  ]);

  if (catalogCount > 0 || listingCount > 0 || childCount > 0) {
    throw new ApiError(
      409,
      'Cannot delete a category that has associated services or child categories. Deactivate it instead.',
      undefined,
      'CATEGORY_IN_USE'
    );
  }

  await prisma.category.delete({ where: { id: existing.id } });
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'SERVICE_CATEGORY_DELETED',
    targetType: 'category',
    targetId: Number(existing.id),
    req,
    metadata: { slug: existing.slug },
  });
  return { id: Number(existing.id), deleted: true };
};

module.exports = { list, getById, create, update, setStatus, remove, toSlug, toCategoryDto };

