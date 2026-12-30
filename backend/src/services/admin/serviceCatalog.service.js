// Admin Service Catalog management using Prisma 7 (`service_catalog`).
const crypto = require('crypto');
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { tryWriteAuditLog } = require('../audit.service');
const { removeUnusedFile } = require('../fileStore.service');

const SERVICE_TYPE = 'SERVICE';

const toSlug = (name) => {
  const base = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200);
  if (base.length < 2) {
    throw new ApiError(400, 'Provide a valid slug or a name with at least 2 alphanumeric characters', undefined, 'VALIDATION_ERROR');
  }
  return base;
};

const formatPrice = (price) => {
  if (price === null || price === undefined) return null;
  if (typeof price === 'object' && typeof price.toFixed === 'function') return price.toFixed(2);
  const num = Number(price);
  return Number.isNaN(num) ? null : num.toFixed(2);
};

const parseJsonArray = (raw) => {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const serializeJsonArray = (value) => (value === null || value === undefined ? null : JSON.stringify(value));

const toServiceDto = (row) => ({
  publicId: row.publicId,
  categoryId: Number(row.categoryId),
  category: row.category
    ? {
        id: Number(row.category.id),
        name: row.category.name,
        slug: row.category.slug,
        isActive: Boolean(row.category.isActive),
      }
    : undefined,
  name: row.name,
  slug: row.slug,
  description: row.description ?? null,
  includedServices: parseJsonArray(row.includedServices),
  excludedServices: parseJsonArray(row.excludedServices),
  additionalCharges: parseJsonArray(row.additionalCharges),
  termsAndConditions: row.termsAndConditions ?? null,
  serviceInstructions: row.serviceInstructions ?? null,
  imageUrl: row.imageUrl ?? null,
  pricingType: row.pricingType,
  price: formatPrice(row.price),
  currency: row.currency,
  status: row.status,
  isPublished: Boolean(row.isPublished),
  publishedAt: row.publishedAt ?? null,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const validatePricingRules = (pricingType, price) => {
  const hasPrice = price !== null && price !== undefined;
  if (pricingType === 'FREE' && hasPrice) {
    throw new ApiError(400, 'FREE services cannot specify a price', [{ field: 'price', message: 'Omit price for FREE services' }], 'VALIDATION_ERROR');
  }
  if ((pricingType === 'FIXED' || pricingType === 'HOURLY') && !hasPrice) {
    throw new ApiError(
      400,
      `Price is required for ${pricingType} services`,
      [{ field: 'price', message: `Price is required for ${pricingType} pricingType` }],
      'VALIDATION_ERROR'
    );
  }
  if (hasPrice && Number(price) < 0) {
    throw new ApiError(400, 'Price cannot be negative', [{ field: 'price', message: 'Price cannot be negative' }], 'VALIDATION_ERROR');
  }
};

const assertServiceCategory = async (prisma, categoryId) => {
  const cat = await prisma.category.findFirst({
    where: { id: BigInt(categoryId), categoryType: SERVICE_TYPE },
    select: { id: true, name: true, slug: true, isActive: true },
  });
  if (!cat) {
    throw new ApiError(400, 'Category must exist and have categoryType SERVICE', [{ field: 'categoryId', message: 'Invalid SERVICE category' }], 'INVALID_CATEGORY');
  }
  return cat;
};

const assertPublishable = ({ status, category }) => {
  if (status !== 'ACTIVE') {
    throw new ApiError(400, 'Inactive services cannot be published. Activate the service first.', undefined, 'SERVICE_INACTIVE_CANNOT_PUBLISH');
  }
  if (!category || !category.isActive) {
    throw new ApiError(400, 'Cannot publish a service under an inactive category', undefined, 'CATEGORY_INACTIVE_CANNOT_PUBLISH');
  }
};

const ORDER_BY = {
  newest: [{ createdAt: 'desc' }, { id: 'desc' }],
  oldest: [{ createdAt: 'asc' }, { id: 'asc' }],
  name_asc: [{ name: 'asc' }, { id: 'asc' }],
  name_desc: [{ name: 'desc' }, { id: 'desc' }],
};

const list = async ({ q, categoryId, status, isPublished, sort = 'newest', page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const where = {};
  if (categoryId !== undefined) where.categoryId = BigInt(categoryId);
  if (status !== undefined) where.status = status;
  if (typeof isPublished === 'boolean') where.isPublished = isPublished;
  if (q) {
    where.OR = [
      { name: { contains: q } },
      { description: { contains: q } },
    ];
  }

  const skip = (page - 1) * pageSize;
  const [rows, total] = await Promise.all([
    prisma.serviceCatalog.findMany({
      where,
      include: { category: { select: { id: true, name: true, slug: true, isActive: true } } },
      orderBy: ORDER_BY[sort] || ORDER_BY.newest,
      skip,
      take: pageSize,
    }),
    prisma.serviceCatalog.count({ where }),
  ]);

  return {
    items: rows.map(toServiceDto),
    pagination: { page, pageSize, total },
  };
};

const getByPublicId = async (publicId, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.serviceCatalog.findUnique({
    where: { publicId },
    include: { category: { select: { id: true, name: true, slug: true, isActive: true } } },
  });
  if (!row) throw new ApiError(404, 'Service not found', undefined, 'SERVICE_NOT_FOUND');
  return toServiceDto(row);
};

const create = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const category = await assertServiceCategory(prisma, data.categoryId);
  validatePricingRules(data.pricingType, data.price);
  if (data.isPublished) {
    assertPublishable({ status: data.status, category });
  }

  const publicId = crypto.randomUUID();
  const slug = data.slug || toSlug(data.name);
  const publishedAt = data.isPublished ? new Date() : null;

  try {
    const created = await prisma.serviceCatalog.create({
      data: {
        publicId,
        categoryId: category.id,
        name: data.name,
        slug,
        description: data.description ?? null,
        includedServices: serializeJsonArray(data.includedServices),
        excludedServices: serializeJsonArray(data.excludedServices),
        additionalCharges: serializeJsonArray(data.additionalCharges),
        termsAndConditions: data.termsAndConditions ?? null,
        serviceInstructions: data.serviceInstructions ?? null,
        imageUrl: data.imageUrl ?? null,
        pricingType: data.pricingType,
        price: data.pricingType === 'FREE' ? null : (data.price ?? null),
        currency: data.currency,
        status: data.status,
        isPublished: data.isPublished,
        publishedAt,
      },
      include: { category: { select: { id: true, name: true, slug: true, isActive: true } } },
    });
    const dto = toServiceDto(created);
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'SERVICE_CATALOG_CREATED',
      targetType: 'service_catalog',
      targetId: Number(created.id),
      req,
      metadata: { publicId: dto.publicId, slug: dto.slug, isPublished: dto.isPublished },
    });
    return dto;
  } catch (err) {
    if (err.code === 'P2002') {
      throw new ApiError(409, 'A service with this slug already exists', undefined, 'SERVICE_SLUG_EXISTS');
    }
    if (err.code === 'P2003') {
      throw new ApiError(400, 'Invalid service category', undefined, 'INVALID_CATEGORY');
    }
    throw err;
  }
};

const update = async ({ admin, publicId, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const existing = await prisma.serviceCatalog.findUnique({
    where: { publicId },
    include: { category: { select: { id: true, name: true, slug: true, isActive: true } } },
  });
  if (!existing) throw new ApiError(404, 'Service not found', undefined, 'SERVICE_NOT_FOUND');

  const category = data.categoryId !== undefined ? await assertServiceCategory(prisma, data.categoryId) : existing.category;
  // Provider listings copy the catalog's category; moving a service that already
  // has listings to another category would leave them out of step.
  if (data.categoryId !== undefined && BigInt(data.categoryId) !== BigInt(existing.categoryId)) {
    const listings = await prisma.serviceListing.count({ where: { serviceCatalogId: existing.id } });
    if (listings > 0) {
      throw new ApiError(409, 'This service already has provider listings, so its category cannot be changed', { listings }, 'SERVICE_HAS_LISTINGS');
    }
  }
  const nextPricingType = data.pricingType ?? existing.pricingType;
  const nextPrice = data.price !== undefined ? data.price : (nextPricingType === 'FREE' ? null : formatPrice(existing.price));
  validatePricingRules(nextPricingType, nextPrice);

  const nextStatus = data.status ?? existing.status;
  let nextPublished = data.isPublished !== undefined ? data.isPublished : existing.isPublished;
  if (nextStatus === 'INACTIVE') {
    if (data.isPublished === true) {
      throw new ApiError(400, 'Inactive services cannot be published', undefined, 'SERVICE_INACTIVE_CANNOT_PUBLISH');
    }
    nextPublished = false;
  } else if (nextPublished) {
    assertPublishable({ status: nextStatus, category });
  }

  let nextPublishedAt = existing.publishedAt;
  if (nextPublished && !existing.isPublished) nextPublishedAt = new Date();
  if (!nextPublished) nextPublishedAt = null;

  const updateData = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.categoryId !== undefined) updateData.categoryId = category.id;
  if (data.slug !== undefined) updateData.slug = data.slug;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.includedServices !== undefined) updateData.includedServices = serializeJsonArray(data.includedServices);
  if (data.excludedServices !== undefined) updateData.excludedServices = serializeJsonArray(data.excludedServices);
  if (data.additionalCharges !== undefined) updateData.additionalCharges = serializeJsonArray(data.additionalCharges);
  if (data.termsAndConditions !== undefined) updateData.termsAndConditions = data.termsAndConditions;
  if (data.serviceInstructions !== undefined) updateData.serviceInstructions = data.serviceInstructions;
  if (data.imageUrl !== undefined) updateData.imageUrl = data.imageUrl;
  if (data.pricingType !== undefined) updateData.pricingType = data.pricingType;
  if (data.price !== undefined || nextPricingType === 'FREE') updateData.price = nextPricingType === 'FREE' ? null : data.price;
  if (data.currency !== undefined) updateData.currency = data.currency;
  if (data.status !== undefined) updateData.status = nextStatus;
  if (data.isPublished !== undefined || nextStatus === 'INACTIVE') {
    updateData.isPublished = nextPublished;
    updateData.publishedAt = nextPublishedAt;
  }

  try {
    const updated = await prisma.serviceCatalog.update({
      where: { publicId },
      data: updateData,
      include: { category: { select: { id: true, name: true, slug: true, isActive: true } } },
    });
    const dto = toServiceDto(updated);
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'SERVICE_CATALOG_UPDATED',
      targetType: 'service_catalog',
      targetId: Number(updated.id),
      req,
      metadata: { publicId: dto.publicId, fields: Object.keys(updateData) },
    });
    if (existing.imageUrl && dto.imageUrl !== existing.imageUrl) {
      await removeUnusedFile(existing.imageUrl, (imageUrl) => prisma.serviceCatalog.count({ where: { imageUrl } }), deps);
    }
    return dto;
  } catch (err) {
    if (err.code === 'P2002') {
      throw new ApiError(409, 'A service with this slug already exists', undefined, 'SERVICE_SLUG_EXISTS');
    }
    if (err.code === 'P2003') {
      throw new ApiError(400, 'Invalid service category', undefined, 'INVALID_CATEGORY');
    }
    throw err;
  }
};

const setStatus = async ({ admin, publicId, status, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const existing = await prisma.serviceCatalog.findUnique({ where: { publicId } });
  if (!existing) throw new ApiError(404, 'Service not found', undefined, 'SERVICE_NOT_FOUND');

  const data = { status };
  if (status === 'INACTIVE') {
    data.isPublished = false;
    data.publishedAt = null;
  }

  const updated = await prisma.serviceCatalog.update({
    where: { publicId },
    data,
    include: { category: { select: { id: true, name: true, slug: true, isActive: true } } },
  });
  const dto = toServiceDto(updated);
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'SERVICE_CATALOG_STATUS_CHANGED',
    targetType: 'service_catalog',
    targetId: Number(updated.id),
    req,
    metadata: { publicId: dto.publicId, status: dto.status },
  });
  return dto;
};

const setPublish = async ({ admin, publicId, isPublished, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const existing = await prisma.serviceCatalog.findUnique({
    where: { publicId },
    include: { category: { select: { id: true, name: true, slug: true, isActive: true } } },
  });
  if (!existing) throw new ApiError(404, 'Service not found', undefined, 'SERVICE_NOT_FOUND');

  if (isPublished) {
    assertPublishable({ status: existing.status, category: existing.category });
  }

  const publishedAt = isPublished ? (existing.isPublished && existing.publishedAt ? existing.publishedAt : new Date()) : null;
  const updated = await prisma.serviceCatalog.update({
    where: { publicId },
    data: { isPublished, publishedAt },
    include: { category: { select: { id: true, name: true, slug: true, isActive: true } } },
  });
  const dto = toServiceDto(updated);
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: isPublished ? 'SERVICE_CATALOG_PUBLISHED' : 'SERVICE_CATALOG_UNPUBLISHED',
    targetType: 'service_catalog',
    targetId: Number(updated.id),
    req,
    metadata: { publicId: dto.publicId, isPublished: dto.isPublished },
  });
  return dto;
};

module.exports = { list, getByPublicId, create, update, setStatus, setPublish, toServiceDto, validatePricingRules, parseJsonArray };

