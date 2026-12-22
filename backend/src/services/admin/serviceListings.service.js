// Admin review of provider listings for a catalog service
// (/api/admin/services/:publicId/listings and /api/admin/service-listings/:id/decision).
// Permission: services.approve (existing). Every decision is audit-logged.
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { tryWriteAuditLog } = require('../audit.service');
const rules = require('../serviceListing.rules');
const { getProviderCoverageSettings } = require('../providerCoverage/settingsStore');
const { isAboveMax } = require('../providerCoverage/settings');
const { radiusAboveMaximumError } = require('../providerApplication.service');

const ADMIN_LISTING_INCLUDE = {
  serviceCatalog: { select: rules.CATALOG_SELECT },
  provider: {
    select: {
      id: true,
      verificationStatus: true,
      displayName: true,
      user: { select: { publicId: true, fullName: true } },
    },
  },
};

const ADMIN_LISTING_DETAIL_INCLUDE = {
  serviceCatalog: { select: rules.CATALOG_SELECT },
  serviceListingImages: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: { id: true, imageUrl: true, sortOrder: true },
  },
  provider: {
    select: {
      id: true,
      verificationStatus: true,
      displayName: true,
      headline: true,
      bio: true,
      experienceYears: true,
      serviceArea: true,
      availableTimings: true,
      user: { select: { publicId: true, fullName: true } },
    },
  },
};

const toAdminDto = (row) => {
  const dto = rules.toListingDto(row, { includeProvider: true });
  if (dto.provider && row.provider?.displayName !== undefined) {
    dto.provider.displayName = row.provider.displayName ?? null;
  }
  return dto;
};

const toAdminDetailDto = (row) => {
  const dto = toAdminDto(row);
  if (dto.provider && row.provider) {
    dto.provider = {
      ...dto.provider,
      headline: row.provider.headline ?? null,
      bio: row.provider.bio ?? null,
      experienceYears: row.provider.experienceYears ?? 0,
      serviceArea: row.provider.serviceArea ?? null,
      availableTimings: row.provider.availableTimings ?? null,
    };
  }
  dto.images = (row.serviceListingImages || []).map((img) => ({
    id: Number(img.id),
    imageUrl: img.imageUrl,
    sortOrder: img.sortOrder,
  }));
  return dto;
};

const LISTING_SORTS = {
  updatedAt_desc: [{ updatedAt: 'desc' }, { id: 'desc' }],
  updatedAt_asc: [{ updatedAt: 'asc' }, { id: 'asc' }],
  createdAt_desc: [{ createdAt: 'desc' }, { id: 'desc' }],
  createdAt_asc: [{ createdAt: 'asc' }, { id: 'asc' }],
};

const listAll = async ({ query }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { q, categoryId, servicePublicId, providerPublicId, status, sort = 'updatedAt_desc', page = 1, pageSize = 20 } = query;

  const where = {};
  if (status) where.status = status;
  if (categoryId !== undefined) where.categoryId = BigInt(categoryId);
  if (servicePublicId) where.serviceCatalog = { publicId: servicePublicId };
  // Phase 6.11: one provider only (by the provider's user public ID). Combined with the
  // other filters and the search (AND), so another provider's listing never matches.
  if (providerPublicId) where.provider = { user: { publicId: providerPublicId } };
  if (q) {
    where.OR = [
      { title: { contains: q } },
      { serviceCatalog: { name: { contains: q } } },
      { provider: { displayName: { contains: q } } },
      { provider: { user: { fullName: { contains: q } } } },
    ];
  }

  const orderBy = LISTING_SORTS[sort] || LISTING_SORTS.updatedAt_desc;

  const [rows, total, allCount, pendingApprovalCount] = await Promise.all([
    prisma.serviceListing.findMany({
      where,
      include: ADMIN_LISTING_INCLUDE,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.serviceListing.count({ where }),
    prisma.serviceListing.count(),
    prisma.serviceListing.count({ where: { status: 'PENDING_APPROVAL' } }),
  ]);

  return {
    items: rows.map(toAdminDto),
    pagination: { page, pageSize, total },
    counts: { total: allCount, pendingApproval: pendingApprovalCount },
  };
};

const getById = async ({ listingId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.serviceListing.findUnique({
    where: { id: BigInt(listingId) },
    include: ADMIN_LISTING_DETAIL_INCLUDE,
  });
  if (!row) throw new ApiError(404, 'Service listing not found', undefined, 'LISTING_NOT_FOUND');
  return toAdminDetailDto(row);
};

const listForService = async ({ publicId, query }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const catalog = await prisma.serviceCatalog.findUnique({ where: { publicId }, select: rules.CATALOG_SELECT });
  if (!catalog) throw new ApiError(404, 'Service not found', undefined, 'SERVICE_NOT_FOUND');

  const { status, page = 1, pageSize = 20 } = query;
  const where = { serviceCatalogId: catalog.id };
  if (status) where.status = status;

  const [rows, total] = await Promise.all([
    prisma.serviceListing.findMany({
      where,
      include: ADMIN_LISTING_INCLUDE,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.serviceListing.count({ where }),
  ]);
  return {
    service: rules.catalogSummaryDto(catalog),
    items: rows.map(toAdminDto),
    pagination: { page, pageSize, total },
  };
};

const decide = async ({ admin, actorUserId, listingId, decision, note, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const existing = await prisma.serviceListing.findUnique({ where: { id: BigInt(listingId) }, include: ADMIN_LISTING_INCLUDE });
  if (!existing) throw new ApiError(404, 'Service listing not found', undefined, 'LISTING_NOT_FOUND');

  const to = rules.assertTransition(rules.ADMIN_DECISIONS, decision, existing.status);
  let data;
  if (decision === 'APPROVE') {
    rules.assertCatalogEligible(existing.serviceCatalog);
    if (!existing.provider || existing.provider.verificationStatus !== 'APPROVED') {
      throw new ApiError(409, 'The provider is not an approved service provider', undefined, 'PROVIDER_NOT_APPROVED');
    }
    // Phase 6.9: a listing radius above the CURRENT maximum is never approved (nor capped).
    const { settings: coverage } = await getProviderCoverageSettings({ prisma, ...deps, fresh: true });
    const radiusKm = existing.serviceRadiusKm === null || existing.serviceRadiusKm === undefined ? null : Number(existing.serviceRadiusKm.toString());
    if (radiusKm !== null && isAboveMax(radiusKm, coverage.maxRadiusKm)) {
      throw radiusAboveMaximumError(
        [
          {
            servicePublicId: existing.serviceCatalog ? existing.serviceCatalog.publicId : null,
            serviceName: existing.serviceCatalog ? existing.serviceCatalog.name : null,
            savedRadiusKm: radiusKm,
            source: 'SERVICE_LISTING',
          },
        ],
        coverage.maxRadiusKm
      );
    }
    data = { status: to, approvedBy: BigInt(actorUserId), approvedAt: new Date(), approvalNote: note ?? null };
  } else {
    if (!note) {
      throw new ApiError(400, 'A note is required when rejecting a listing', [{ field: 'note', message: 'Required for REJECT' }], 'VALIDATION_ERROR');
    }
    // approvedAt is kept as history; status REJECTED takes the listing off the marketplace.
    data = { status: to, approvalNote: note };
  }

  const result = await prisma.serviceListing.updateMany({ where: { id: existing.id, status: existing.status }, data });
  if (result.count !== 1) {
    throw new ApiError(409, 'The listing was changed by someone else. Reload and try again.', undefined, 'LISTING_STATUS_CHANGED');
  }
  const updated = await prisma.serviceListing.findUnique({ where: { id: existing.id }, include: ADMIN_LISTING_INCLUDE });

  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: decision === 'APPROVE' ? 'SERVICE_LISTING_APPROVED' : 'SERVICE_LISTING_REJECTED',
    targetType: 'service_listing',
    targetId: Number(existing.id),
    req,
    metadata: {
      servicePublicId: existing.serviceCatalog ? existing.serviceCatalog.publicId : null,
      fromStatus: existing.status,
      toStatus: to,
      note: note ?? null,
    },
  });
  return toAdminDto(updated);
};

module.exports = { listAll, getById, listForService, decide };
