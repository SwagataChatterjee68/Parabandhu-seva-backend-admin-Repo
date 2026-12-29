// Public customer catalog (/api/services). Read-only.
// Only "discoverable" catalog services are visible: status ACTIVE, published,
// and in an active category of type SERVICE. Anything else is treated as not
// found, so hidden services cannot be detected.
//
// These endpoints never return provider listings or provider data, and they do
// not return the Admin catalog default price: customers only ever see a
// provider's own price (provider discovery, Phase 6.4 Stage F).
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { parseJsonArray } = require('./admin/serviceCatalog.service');

const SERVICE_CATEGORY = 'SERVICE';
const MAX_CATEGORIES = 500;

// Prisma `where` for a discoverable catalog service. Shared with discovery.
const DISCOVERABLE_SERVICE_WHERE = Object.freeze({
  status: 'ACTIVE',
  isPublished: true,
  category: { isActive: true, categoryType: SERVICE_CATEGORY },
});

const PUBLIC_SERVICE_SELECT = {
  publicId: true,
  name: true,
  slug: true,
  description: true,
  includedServices: true,
  excludedServices: true,
  additionalCharges: true,
  termsAndConditions: true,
  serviceInstructions: true,
  imageUrl: true,
  pricingType: true,
  status: true,
  isPublished: true,
  category: { select: { id: true, name: true, slug: true, icon: true } },
};

const toPublicServiceDto = (row) => ({
  publicId: row.publicId,
  name: row.name,
  slug: row.slug,
  description: row.description ?? null,
  includedServices: parseJsonArray(row.includedServices),
  excludedServices: parseJsonArray(row.excludedServices),
  additionalCharges: parseJsonArray(row.additionalCharges),
  termsAndConditions: row.termsAndConditions ?? null,
  serviceInstructions: row.serviceInstructions ?? null,
  imageUrl: row.imageUrl ?? null,
  pricingType: row.pricingType ?? null,
  status: row.status ?? 'ACTIVE',
  isPublished: row.isPublished === undefined ? true : Boolean(row.isPublished),
  category: row.category ? { id: Number(row.category.id), name: row.category.name, slug: row.category.slug, icon: row.category.icon ?? null } : null,
});

const listCategories = async (deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const rows = await prisma.category.findMany({
    where: { categoryType: SERVICE_CATEGORY, isActive: true },
    select: {
      id: true,
      parentId: true,
      name: true,
      slug: true,
      description: true,
      icon: true,
      sortOrder: true,
      _count: { select: { serviceCatalogs: { where: { status: 'ACTIVE', isPublished: true } } } },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    take: MAX_CATEGORIES,
  });
  return {
    items: rows.map((c) => ({
      id: Number(c.id),
      parentId: c.parentId === null || c.parentId === undefined ? null : Number(c.parentId),
      name: c.name,
      slug: c.slug,
      description: c.description ?? null,
      icon: c.icon ?? null,
      sortOrder: c.sortOrder,
      serviceCount: c._count ? c._count.serviceCatalogs : 0,
    })),
  };
};

const listServices = async ({ q, categoryId, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const where = { ...DISCOVERABLE_SERVICE_WHERE };
  if (categoryId !== undefined) where.categoryId = BigInt(categoryId);
  if (q) where.OR = [{ name: { contains: q } }, { description: { contains: q } }, { category: { name: { contains: q } } }];

  const [rows, total] = await Promise.all([
    prisma.serviceCatalog.findMany({
      where,
      select: PUBLIC_SERVICE_SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.serviceCatalog.count({ where }),
  ]);
  return { items: rows.map(toPublicServiceDto), pagination: { page, pageSize, total } };
};

// Loads a discoverable service (with its internal id for server-side use).
const findDiscoverableService = async (prisma, publicId) =>
  prisma.serviceCatalog.findFirst({
    where: { publicId, ...DISCOVERABLE_SERVICE_WHERE },
    select: { id: true, ...PUBLIC_SERVICE_SELECT },
  });

const getService = async (publicId, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await findDiscoverableService(prisma, publicId);
  if (!row) throw new ApiError(404, 'Service not found', undefined, 'SERVICE_NOT_FOUND');
  return toPublicServiceDto(row);
};

module.exports = { DISCOVERABLE_SERVICE_WHERE, PUBLIC_SERVICE_SELECT, listCategories, listServices, getService, findDiscoverableService, toPublicServiceDto };
