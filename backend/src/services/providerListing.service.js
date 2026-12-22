// Provider-managed service listings (/api/provider/...). Every listing offers
// one Admin-approved catalog entry; the provider sets their OWN pricing.
// Ownership: a provider only ever sees or changes listings whose provider_id is
// their own provider_profiles.id (looked up from the signed-in user).
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const rules = require('./serviceListing.rules');
const { getProviderCoverageSettings } = require('./providerCoverage/settingsStore');
const { isAboveMax } = require('./providerCoverage/settings');

// Same error as the coverage API (providerCoverage.service), defined here to keep this
// module free of a circular import.
const assertRadiusWithinMaximum = (radiusKm, coverage) => {
  if (isAboveMax(radiusKm, coverage.maxRadiusKm)) {
    throw new ApiError(
      400,
      `Coverage radius can be at most ${coverage.maxRadiusKm} km`,
      [{ field: 'serviceRadiusKm', message: `${radiusKm} km is above the maximum of ${coverage.maxRadiusKm} km` }],
      'COVERAGE_RADIUS_ABOVE_MAXIMUM'
    );
  }
};

const LISTING_INCLUDE = { serviceCatalog: { select: rules.CATALOG_SELECT } };

const notFound = () => new ApiError(404, 'Service listing not found', undefined, 'LISTING_NOT_FOUND');

const getProviderProfile = async (prisma, userId) => {
  const profile = await prisma.providerProfile.findUnique({
    where: { userId: BigInt(userId) },
    select: { id: true, verificationStatus: true },
  });
  if (!profile) {
    throw new ApiError(403, 'A service provider profile is required', undefined, 'PROVIDER_PROFILE_REQUIRED');
  }
  return profile;
};

// Loads a listing only if it belongs to this provider (404 otherwise, so other
// providers' listing ids are not revealed).
const getOwnListing = async (prisma, providerId, listingId) => {
  const row = await prisma.serviceListing.findFirst({
    where: { id: BigInt(listingId), providerId },
    include: LISTING_INCLUDE,
  });
  if (!row) throw notFound();
  return row;
};

// Conditional write: only applies if the listing still has the status we read,
// so two concurrent changes cannot both succeed.
const updateIfStatus = async (prisma, { id, providerId, status }, data) => {
  const result = await prisma.serviceListing.updateMany({ where: { id, providerId, status }, data });
  if (result.count !== 1) {
    throw new ApiError(409, 'The listing was changed by someone else. Reload and try again.', undefined, 'LISTING_STATUS_CHANGED');
  }
};

const CLEAR_APPROVAL = { approvedBy: null, approvedAt: null, approvalNote: null };

// --- Catalog lookup -------------------------------------------------------

const listAvailableCatalog = async ({ q, categoryId, page = 1, pageSize = 20 }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const where = {
    status: 'ACTIVE',
    isPublished: true,
    category: { isActive: true, categoryType: 'SERVICE' },
  };
  if (categoryId !== undefined) where.categoryId = BigInt(categoryId);
  if (q) where.OR = [{ name: { contains: q } }, { description: { contains: q } }];

  const [rows, total] = await Promise.all([
    prisma.serviceCatalog.findMany({
      where,
      select: rules.CATALOG_SELECT,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.serviceCatalog.count({ where }),
  ]);
  return {
    items: rows.map((c) => ({ ...rules.catalogSummaryDto(c), description: c.description ?? null, imageUrl: c.imageUrl ?? null })),
    pagination: { page, pageSize, total },
  };
};

// --- Listings -------------------------------------------------------------

const listOwn = async ({ userId, query }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  const { status, page = 1, pageSize = 20 } = query;
  const where = { providerId: profile.id };
  if (status) where.status = status;
  const [rows, total] = await Promise.all([
    prisma.serviceListing.findMany({
      where,
      include: LISTING_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.serviceListing.count({ where }),
  ]);
  return { items: rows.map((r) => rules.toListingDto(r)), pagination: { page, pageSize, total } };
};

const getOwn = async ({ userId, listingId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  return rules.toListingDto(await getOwnListing(prisma, profile.id, listingId));
};

const create = async ({ userId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);

  const catalog = await prisma.serviceCatalog.findUnique({ where: { publicId: data.servicePublicId }, select: rules.CATALOG_SELECT });
  if (!catalog) throw new ApiError(404, 'Service not found in the catalog', undefined, 'SERVICE_NOT_FOUND');
  rules.assertCatalogEligible(catalog);

  // Provider pricing comes only from the request, never from the catalog.
  const basePrice = data.pricingModel === 'FREE' ? null : (data.basePrice ?? null);
  rules.validateListingPricing(data.pricingModel, basePrice);
  rules.validateLocation(data);
  // Phase 6.9: no radius -> the Admin default; a radius above the current maximum is refused.
  const { settings: coverage } = await getProviderCoverageSettings({ prisma, ...deps });
  const serviceRadiusKm = data.serviceRadiusKm !== undefined ? data.serviceRadiusKm : coverage.defaultRadiusKm;
  assertRadiusWithinMaximum(serviceRadiusKm, coverage);

  const title = data.title || catalog.name;
  try {
    const created = await prisma.serviceListing.create({
      data: {
        providerId: profile.id,
        serviceCatalogId: catalog.id,
        categoryId: catalog.category.id,
        serviceType: data.serviceType || 'LOCAL',
        title,
        slug: rules.listingSlug(title),
        description: data.description || catalog.description || title,
        pricingModel: data.pricingModel,
        basePrice,
        currency: catalog.currency,
        status: 'PENDING_APPROVAL',
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        serviceRadiusKm,
      },
      include: LISTING_INCLUDE,
    });
    return rules.toListingDto(created);
  } catch (err) {
    if (err.code === 'P2002') {
      throw new ApiError(409, 'You already have a listing for this service. Edit that listing instead.', undefined, 'LISTING_ALREADY_EXISTS');
    }
    throw err;
  }
};

const update = async ({ userId, listingId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  const existing = await getOwnListing(prisma, profile.id, listingId);

  if (existing.status === 'ARCHIVED') {
    throw new ApiError(409, 'Archived listings cannot be edited. Submit it for approval first.', undefined, 'LISTING_ARCHIVED');
  }

  const nextModel = data.pricingModel ?? existing.pricingModel;
  // Switching to FREE without a basePrice clears the old price; an explicit
  // price with FREE is rejected by the pricing rules.
  const nextPrice =
    data.basePrice !== undefined ? data.basePrice : nextModel === 'FREE' ? null : rules.formatMoney(existing.basePrice);
  rules.validateListingPricing(nextModel, nextPrice);

  const has = (k) => data[k] !== undefined;
  rules.validateLocation({
    latitude: has('latitude') ? data.latitude : existing.latitude,
    longitude: has('longitude') ? data.longitude : existing.longitude,
    serviceRadiusKm: data.serviceRadiusKm,
  });
  if (has('serviceRadiusKm')) {
    const { settings: coverage } = await getProviderCoverageSettings({ prisma, ...deps });
    assertRadiusWithinMaximum(data.serviceRadiusKm, coverage);
  }

  const changes = {};
  for (const k of ['title', 'description', 'serviceType', 'latitude', 'longitude', 'serviceRadiusKm']) {
    if (has(k)) changes[k] = data[k];
  }
  if (has('pricingModel')) changes.pricingModel = nextModel;
  if (has('basePrice') || has('pricingModel')) changes.basePrice = nextPrice;

  // An approved/paused/rejected listing goes back to review after an edit,
  // and only if its catalog entry can still take listings.
  const needsReview = rules.NEEDS_REVIEW_AFTER_EDIT.has(existing.status);
  if (needsReview) {
    rules.assertCatalogEligible(existing.serviceCatalog);
    Object.assign(changes, { status: 'PENDING_APPROVAL' }, CLEAR_APPROVAL);
  }

  await updateIfStatus(prisma, { id: existing.id, providerId: profile.id, status: existing.status }, changes);
  const dto = rules.toListingDto(await getOwnListing(prisma, profile.id, listingId));
  return { listing: dto, resubmitted: needsReview };
};

const changeStatus = async ({ userId, listingId, action }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  const existing = await getOwnListing(prisma, profile.id, listingId);
  const to = rules.assertTransition(rules.PROVIDER_ACTIONS, action, existing.status);

  const data = { status: to };
  if (action === 'RESUME') {
    // Only a listing an Admin has approved before can go live again, and only
    // while its catalog entry is still available.
    if (!existing.approvedAt) {
      throw new ApiError(409, 'This listing has not been approved by an Admin yet', undefined, 'LISTING_NOT_APPROVED');
    }
    rules.assertCatalogEligible(existing.serviceCatalog);
  }
  if (action === 'SUBMIT') {
    rules.assertCatalogEligible(existing.serviceCatalog);
    Object.assign(data, CLEAR_APPROVAL);
  }

  await updateIfStatus(prisma, { id: existing.id, providerId: profile.id, status: existing.status }, data);
  return rules.toListingDto(await getOwnListing(prisma, profile.id, listingId));
};

module.exports = { listAvailableCatalog, listOwn, getOwn, create, update, changeStatus, getProviderProfile };
