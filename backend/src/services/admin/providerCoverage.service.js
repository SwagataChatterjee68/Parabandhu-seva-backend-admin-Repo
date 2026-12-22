// Admin correction of a provider's coverage radius for one service (Phase 6.9):
//   PATCH /api/admin/provider-coverage/:userPublicId/services/:servicePublicId
//   permission roles.review (the admins who approve providers)
//
// Approval is refused while a saved radius is above the current maximum, and the
// radius is never reduced automatically - the Admin corrects it here first. The new
// radius must be within the current maximum. It updates the radius saved for the
// requested service and the listing radius (whichever exist). The provider's and the
// listing's approval status are NOT changed. Audit-logged.
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { tryWriteAuditLog } = require('../audit.service');
const { getProviderCoverageSettings } = require('../providerCoverage/settingsStore');
const { isAboveMax } = require('../providerCoverage/settings');
const { hasPin, toAreaDto, toBaseLocationDto, effectiveCentre } = require('../providerCoverage.service');
const { AREA_TYPE_LABEL_FIELD } = require('../../validators/providerCoverage.validators');

const toNum = (v) => (v === null || v === undefined ? null : Number(v.toString()));

const correctServiceRadius = async ({ admin, userPublicId, servicePublicId, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;

  const profile = await prisma.providerProfile.findFirst({
    where: { user: { publicId: userPublicId.toLowerCase() } },
    select: { id: true, userId: true, verificationStatus: true },
  });
  if (!profile) throw new ApiError(404, 'Service provider not found', undefined, 'PROVIDER_NOT_FOUND');
  const catalog = await prisma.serviceCatalog.findUnique({ where: { publicId: servicePublicId.toLowerCase() }, select: { id: true, publicId: true, name: true } });
  if (!catalog) throw new ApiError(404, 'Service not found', undefined, 'SERVICE_NOT_FOUND');

  const { settings } = await getProviderCoverageSettings({ prisma, ...deps, fresh: true });
  if (isAboveMax(data.coverageRadiusKm, settings.maxRadiusKm)) {
    throw new ApiError(
      400,
      `Coverage radius can be at most ${settings.maxRadiusKm} km`,
      [{ field: 'coverageRadiusKm', message: `${data.coverageRadiusKm} km is above the maximum of ${settings.maxRadiusKm} km` }],
      'COVERAGE_RADIUS_ABOVE_MAXIMUM'
    );
  }

  const where = { providerProfileId: profile.id, serviceCatalogId: catalog.id };
  const listingWhere = { providerId: profile.id, serviceCatalogId: catalog.id };
  const outcome = await prisma.$transaction(async (tx) => {
    const requested = await tx.providerRequestedService.findFirst({ where, select: { coverageRadiusKm: true } });
    const listing = await tx.serviceListing.findFirst({ where: listingWhere, select: { id: true, status: true, serviceRadiusKm: true } });
    if (!requested && !listing) {
      throw new ApiError(404, 'This provider has not requested or listed this service', undefined, 'COVERAGE_SERVICE_NOT_FOUND');
    }
    if (requested) await tx.providerRequestedService.updateMany({ where, data: { coverageRadiusKm: data.coverageRadiusKm } });
    // Status, approval and every other listing field stay as they are.
    if (listing) await tx.serviceListing.updateMany({ where: { id: listing.id, ...listingWhere }, data: { serviceRadiusKm: data.coverageRadiusKm } });
    return {
      before: { requestedServiceRadiusKm: requested ? toNum(requested.coverageRadiusKm) : null, listingRadiusKm: listing ? toNum(listing.serviceRadiusKm) : null },
      listing,
      requested: Boolean(requested),
    };
  });

  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'PROVIDER_COVERAGE_RADIUS_CORRECTED',
    targetType: 'user',
    targetId: Number(profile.userId),
    req,
    metadata: {
      servicePublicId: catalog.publicId,
      before: outcome.before,
      after: { coverageRadiusKm: data.coverageRadiusKm },
      maxRadiusKm: settings.maxRadiusKm,
      note: data.note || null,
    },
  });

  return {
    provider: { userPublicId: userPublicId.toLowerCase(), verificationStatus: profile.verificationStatus },
    service: { publicId: catalog.publicId, name: catalog.name },
    coverageRadiusKm: data.coverageRadiusKm,
    previous: outcome.before,
    updated: { requestedService: outcome.requested, listing: Boolean(outcome.listing) },
    listingStatus: outcome.listing ? outcome.listing.status : null,
    maxRadiusKm: settings.maxRadiusKm,
  };
};

// ---------------------------------------------------------------------------
// GET /api/admin/providers/:userPublicId/coverage (Phase 6.11) - READ-ONLY.
// Permission roles.review (on the route): the admins who approve providers and correct
// their radius; they already see the Base Location in the role-request detail.
//
// One provider's complete coverage: Base Location, Service Listings (paginated) with
// radius vs the CURRENT maximum and the centre discovery uses, the listing's Additional
// Service Areas, the radius saved per requested service, legacy provider-wide service
// areas (separate section) and the settings in force. Nothing is changed or capped.
// Five queries whatever the number of listings (no N+1).
// Only this provider's rows are read: every query is scoped to its profile id.
// No email, phone, password, token, document or internal profile/user/catalog id is
// returned. Listing and area ids are the ids the existing listing and area APIs use.

const CENTRE_NAMES = { LISTING: 'LISTING_LOCATION', BASE_LOCATION: 'PROVIDER_BASE_LOCATION' };
const RADIUS_STATUS = { WITHIN: 'WITHIN_MAXIMUM', ABOVE: 'ABOVE_MAXIMUM', DEFAULT: 'USES_DEFAULT' };

// null radius = none saved: the Admin default applies (only possible for a requested
// service; a listing always stores its radius).
const radiusStatus = (radiusKm, maxRadiusKm) => {
  if (radiusKm === null || radiusKm === undefined) return RADIUS_STATUS.DEFAULT;
  return isAboveMax(radiusKm, maxRadiusKm) ? RADIUS_STATUS.ABOVE : RADIUS_STATUS.WITHIN;
};

const PROFILE_SELECT = {
  id: true,
  displayName: true,
  verificationStatus: true,
  baseLatitude: true,
  baseLongitude: true,
  baseLocality: true,
  baseCity: true,
  baseDistrict: true,
  baseState: true,
  basePostalCode: true,
  baseCountryCode: true,
  baseLocationUpdatedAt: true,
  user: { select: { publicId: true, fullName: true, status: true, deletedAt: true } },
};

const OVERVIEW_LISTING_SELECT = {
  id: true,
  serviceCatalogId: true,
  title: true,
  status: true,
  approvedAt: true,
  latitude: true,
  longitude: true,
  serviceRadiusKm: true,
  createdAt: true,
  updatedAt: true,
  category: { select: { name: true } },
  serviceCatalog: { select: { publicId: true, name: true, category: { select: { name: true } } } },
};

const AREA_SELECT = {
  id: true,
  serviceCatalogId: true,
  areaType: true,
  label: true,
  city: true,
  postalCode: true,
  latitude: true,
  longitude: true,
  radiusKm: true,
  createdAt: true,
  updatedAt: true,
};

const providerNotFound = () => new ApiError(404, 'Service provider not found', undefined, 'PROVIDER_NOT_FOUND');

const adminAreaDto = (row, listingId, maxRadiusKm) => {
  const dto = toAreaDto(row);
  const labelField = AREA_TYPE_LABEL_FIELD[row.areaType];
  return {
    id: dto.id,
    listingId,
    areaType: dto.areaType,
    // The text the area is named by (LOCALITY: label, PIN_CODE: postalCode, CITY: city).
    // A description only: the area is the circle below, not a locality/PIN boundary.
    descriptiveValue: labelField ? (dto[labelField] ?? null) : (dto.label ?? dto.postalCode ?? dto.city ?? null),
    label: dto.label,
    city: dto.city,
    postalCode: dto.postalCode,
    centre: { latitude: dto.latitude, longitude: dto.longitude },
    radiusKm: dto.radiusKm,
    radiusStatus: radiusStatus(dto.radiusKm, maxRadiusKm),
    shape: dto.shape,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
};

const getProviderCoverage = async ({ userPublicId, query = {} }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const page = query.page || 1;
  const pageSize = query.pageSize || 20;

  const profile = await prisma.providerProfile.findFirst({
    where: { user: { publicId: String(userPublicId).toLowerCase() } },
    select: PROFILE_SELECT,
  });
  // Unknown user, a user without a provider profile, or a deleted account: not found.
  if (!profile || !profile.user || profile.user.deletedAt) throw providerNotFound();

  // The settings service (same as approval and correction), read fresh so the status
  // reflects a maximum that was just lowered. No row / invalid row: validated defaults.
  const resolved = await getProviderCoverageSettings({ prisma, ...deps, fresh: true });
  const settings = resolved.settings;

  const listingWhere = { providerId: profile.id };
  const [listings, totalListings, requested] = await Promise.all([
    prisma.serviceListing.findMany({
      where: listingWhere,
      select: OVERVIEW_LISTING_SELECT,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.serviceListing.count({ where: listingWhere }),
    prisma.providerRequestedService.findMany({
      where: { providerProfileId: profile.id },
      select: { coverageRadiusKm: true, serviceCatalogId: true, serviceCatalog: { select: { publicId: true, name: true } } },
      orderBy: [{ serviceCatalog: { name: 'asc' } }, { id: 'asc' }],
    }),
  ]);

  // Additional Service Areas of the listings on this page + legacy provider-wide areas,
  // in ONE query scoped to this provider.
  const catalogIds = listings.map((l) => l.serviceCatalogId);
  const areas = await prisma.serviceArea.findMany({
    where: { providerId: profile.id, OR: [{ serviceCatalogId: { in: catalogIds } }, { serviceCatalogId: null }] },
    select: AREA_SELECT,
    orderBy: [{ id: 'asc' }],
  });

  const listingIdByCatalog = new Map(listings.map((l) => [String(l.serviceCatalogId), Number(l.id)]));
  const areasByCatalog = new Map();
  const legacy = [];
  for (const a of areas) {
    if (a.serviceCatalogId === null || a.serviceCatalogId === undefined) {
      legacy.push(a);
    } else {
      const key = String(a.serviceCatalogId);
      if (!listingIdByCatalog.has(key)) continue; // defensive: only this page's listings
      if (!areasByCatalog.has(key)) areasByCatalog.set(key, []);
      areasByCatalog.get(key).push(a);
    }
  }

  const base = toBaseLocationDto(profile);
  const maxAreas = settings.maxAreasPerListing;

  return {
    provider: {
      userPublicId: profile.user.publicId,
      fullName: profile.user.fullName ?? null,
      displayName: profile.displayName ?? null,
      accountStatus: profile.user.status,
      verificationStatus: profile.verificationStatus,
    },
    baseLocation: {
      isSet: base.isSet,
      latitude: base.latitude,
      longitude: base.longitude,
      locality: base.locality,
      city: base.city,
      district: base.district,
      state: base.state,
      postalCode: base.postalCode,
      countryCode: base.countryCode,
      updatedAt: base.updatedAt,
    },
    settings: {
      defaultRadiusKm: settings.defaultRadiusKm,
      maxRadiusKm: settings.maxRadiusKm,
      maxAreasPerListing: maxAreas,
      allowProviderCoverageUpdatesAfterApproval: settings.allowProviderCoverageUpdatesAfterApproval,
      // 'default': nothing saved, or the saved value was invalid (storedValueInvalid).
      source: resolved.source,
      storedValueInvalid: Boolean(resolved.invalid && resolved.invalid.length),
    },
    listings: listings.map((l) => {
      const listingId = Number(l.id);
      const radius = toNum(l.serviceRadiusKm);
      const centre = effectiveCentre(l, profile);
      const own = (areasByCatalog.get(String(l.serviceCatalogId)) || []).map((a) => adminAreaDto(a, listingId, settings.maxRadiusKm));
      return {
        listingId,
        title: l.title,
        status: l.status, // approval is part of the status (PENDING_APPROVAL, PUBLISHED, REJECTED, ...)
        approvedAt: l.approvedAt ?? null,
        service: l.serviceCatalog ? { publicId: l.serviceCatalog.publicId, name: l.serviceCatalog.name } : null,
        categoryName: (l.category && l.category.name) || (l.serviceCatalog && l.serviceCatalog.category && l.serviceCatalog.category.name) || null,
        coverageRadiusKm: radius,
        maxRadiusKm: settings.maxRadiusKm,
        radiusStatus: radiusStatus(radius, settings.maxRadiusKm),
        listingLocation: {
          latitude: toNum(l.latitude),
          longitude: toNum(l.longitude),
          isSet: hasPin(l.latitude, l.longitude), // (0, 0) is not a location
        },
        effectiveCentre: centre ? CENTRE_NAMES[centre] : 'NO_COVERAGE_CENTRE',
        additionalServiceAreas: {
          maxPerListing: maxAreas,
          count: own.length,
          remaining: Math.max(0, maxAreas - own.length),
          items: own,
        },
        createdAt: l.createdAt ?? null,
        updatedAt: l.updatedAt ?? null,
      };
    }),
    pagination: { page, pageSize, total: totalListings },
    // Radius chosen per service in the provider application (null = the default applies).
    // A correction updates both this and the listing.
    requestedServices: requested.map((r) => {
      const radius = toNum(r.coverageRadiusKm);
      return {
        service: r.serviceCatalog ? { publicId: r.serviceCatalog.publicId, name: r.serviceCatalog.name } : null,
        coverageRadiusKm: radius,
        effectiveRadiusKm: radius === null ? settings.defaultRadiusKm : radius,
        radiusStatus: radiusStatus(radius, settings.maxRadiusKm),
      };
    }),
    // Legacy provider-wide service areas (service_areas.service_catalog_id IS NULL, managed
    // with /api/provider/service-areas). Not Additional Service Areas: they belong to no
    // listing and are not counted against maxAreasPerListing.
    providerWideServiceAreas: {
      source: 'LEGACY_PROVIDER_WIDE',
      count: legacy.length,
      items: legacy.map((a) => adminAreaDto(a, null, settings.maxRadiusKm)),
    },
  };
};

module.exports = { correctServiceRadius, getProviderCoverage };
