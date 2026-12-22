// Provider Coverage (Phase 6.9): where an approved provider works.
//
//   Base Location          provider-level GPS pin + descriptive address parts
//                          (provider_profiles.base_*)
//   Coverage radius        listing-level (service_listings.service_radius_km), also
//                          kept in provider_requested_services.coverage_radius_km
//   Additional Service     service-specific circles (service_areas with
//   Areas                  service_catalog_id = the listing's catalog service)
//
// Discovery (discovery/query.js): a listing covers a customer when the customer is
// inside its effective circle (listing pin if set, else the Base Location, with the
// listing radius) OR inside one of its Additional Service Areas (or a legacy
// provider-wide area). Area names, cities and PIN codes are labels only: an area is a
// circle, never a real locality or PIN-code boundary.
//
// Rules:
//   * Ownership: everything is scoped to the signed-in provider's own profile; another
//     provider's listing or area id is reported as not found (404).
//   * Updates by an APPROVED provider need the Admin setting
//     allowProviderCoverageUpdatesAfterApproval (else 403 COVERAGE_UPDATES_DISABLED).
//     They never change the provider's or the listing's approval status.
//   * No radius above the current Admin maximum is saved (400 COVERAGE_RADIUS_ABOVE_MAXIMUM);
//     existing values above a later-lowered maximum are kept until changed.
//   * At most maxAreasPerListing Additional Service Areas per listing. The count check
//     and the insert run in one transaction holding a lock on the provider's row
//     (SELECT ... FOR UPDATE), so concurrent requests cannot exceed the limit.
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { getProviderProfile } = require('./providerListing.service');
const { getProviderCoverageSettings } = require('./providerCoverage/settingsStore');
const { isAboveMax } = require('./providerCoverage/settings');
const { areaTypeIssue } = require('../validators/providerCoverage.validators');
const { isNullIsland } = require('../validators/geo');

const toNum = (v) => (v === null || v === undefined ? null : Number(typeof v === 'object' && v.toString ? v.toString() : v));
const hasPin = (lat, lng) => lat !== null && lat !== undefined && lng !== null && lng !== undefined && !isNullIsland(toNum(lat), toNum(lng));

const BASE_SELECT = {
  id: true,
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
};

const LISTING_SELECT = {
  id: true,
  providerId: true,
  serviceCatalogId: true,
  title: true,
  status: true,
  latitude: true,
  longitude: true,
  serviceRadiusKm: true,
  serviceCatalog: { select: { publicId: true, name: true } },
};

const toBaseLocationDto = (p) => ({
  latitude: toNum(p.baseLatitude),
  longitude: toNum(p.baseLongitude),
  locality: p.baseLocality ?? null,
  city: p.baseCity ?? null,
  district: p.baseDistrict ?? null,
  state: p.baseState ?? null,
  postalCode: p.basePostalCode ?? null,
  countryCode: p.baseCountryCode ?? null,
  isSet: hasPin(p.baseLatitude, p.baseLongitude),
  updatedAt: p.baseLocationUpdatedAt ?? null,
});

const toAreaDto = (row) => ({
  id: Number(row.id),
  areaType: row.areaType ?? null,
  label: row.label ?? null,
  city: row.city ?? null,
  postalCode: row.postalCode ?? null,
  latitude: toNum(row.latitude),
  longitude: toNum(row.longitude),
  radiusKm: toNum(row.radiusKm),
  shape: 'CIRCLE', // descriptive labels only - not a locality / PIN-code boundary
  createdAt: row.createdAt ?? null,
  updatedAt: row.updatedAt ?? null,
});

// Which centre discovery uses for this listing (same rule as discovery/query.js).
const effectiveCentre = (listing, profile) => {
  if (hasPin(listing.latitude, listing.longitude)) return 'LISTING';
  if (hasPin(profile.baseLatitude, profile.baseLongitude)) return 'BASE_LOCATION';
  return null;
};

const settingsDto = (s) => ({
  defaultRadiusKm: s.defaultRadiusKm,
  maxRadiusKm: s.maxRadiusKm,
  maxAreasPerListing: s.maxAreasPerListing,
  updatesAllowed: s.allowProviderCoverageUpdatesAfterApproval,
});

const listingNotFound = () => new ApiError(404, 'Service listing not found', undefined, 'LISTING_NOT_FOUND');
const areaNotFound = () => new ApiError(404, 'Service area not found', undefined, 'SERVICE_AREA_NOT_FOUND');
const duplicateArea = () =>
  new ApiError(409, 'This listing already has a service area with this centre and radius', undefined, 'SERVICE_AREA_DUPLICATE');

const assertUpdatesAllowed = (profile, settings) => {
  if (profile.verificationStatus === 'APPROVED' && !settings.allowProviderCoverageUpdatesAfterApproval) {
    throw new ApiError(
      403,
      'Coverage changes are turned off by the Admin for approved providers. Contact support to change your coverage.',
      undefined,
      'COVERAGE_UPDATES_DISABLED'
    );
  }
};

const assertRadiusAllowed = (radiusKm, settings, field) => {
  if (isAboveMax(radiusKm, settings.maxRadiusKm)) {
    throw new ApiError(
      400,
      `Coverage radius can be at most ${settings.maxRadiusKm} km`,
      [{ field, message: `${radiusKm} km is above the maximum of ${settings.maxRadiusKm} km` }],
      'COVERAGE_RADIUS_ABOVE_MAXIMUM'
    );
  }
};

const assertValidCentre = (lat, lng) => {
  if (isNullIsland(lat, lng)) {
    throw new ApiError(400, 'Latitude 0 and longitude 0 is not a valid location', [{ field: 'latitude', message: 'Set the real location' }], 'VALIDATION_ERROR');
  }
};

const loadContext = async (prisma, userId, deps) => {
  const own = await getProviderProfile(prisma, userId); // 403 PROVIDER_PROFILE_REQUIRED
  const profile = await prisma.providerProfile.findUnique({ where: { id: own.id }, select: BASE_SELECT });
  const { settings } = await getProviderCoverageSettings({ prisma, ...deps });
  return { profile, settings };
};

const getOwnListing = async (prisma, providerId, listingId) => {
  const listing = await prisma.serviceListing.findFirst({ where: { id: BigInt(listingId), providerId }, select: LISTING_SELECT });
  if (!listing) throw listingNotFound();
  return listing;
};

const areaWhere = (listing) => ({ providerId: listing.providerId, serviceCatalogId: listing.serviceCatalogId });

const listingCoverageDto = (listing, profile, areas, settings) => {
  const centre = effectiveCentre(listing, profile);
  const radius = toNum(listing.serviceRadiusKm);
  return {
    listing: {
      id: Number(listing.id),
      title: listing.title,
      status: listing.status,
      service: listing.serviceCatalog ? { publicId: listing.serviceCatalog.publicId, name: listing.serviceCatalog.name } : null,
    },
    coverageRadiusKm: radius,
    radiusAboveCurrentMaximum: isAboveMax(radius, settings.maxRadiusKm),
    listingLocation: {
      latitude: toNum(listing.latitude),
      longitude: toNum(listing.longitude),
      isSet: hasPin(listing.latitude, listing.longitude),
    },
    // LISTING: the listing's own pin; BASE_LOCATION: the provider's Base Location;
    // null: no centre - customers find this listing only inside an Additional Service Area.
    effectiveCentre: centre,
    additionalServiceAreas: areas.map(toAreaDto),
    limits: { maxAreasPerListing: settings.maxAreasPerListing, areasUsed: areas.length, maxRadiusKm: settings.maxRadiusKm },
  };
};

// ---------------------------------------------------------------------------
// GET /api/provider/coverage - overview of every listing.
const getOverview = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { profile, settings } = await loadContext(prisma, userId, deps);
  const listings = await prisma.serviceListing.findMany({
    where: { providerId: profile.id },
    select: LISTING_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const areas = await prisma.serviceArea.findMany({
    where: { providerId: profile.id },
    select: { serviceCatalogId: true },
  });
  const countBy = new Map();
  let providerWideAreas = 0;
  for (const a of areas) {
    if (a.serviceCatalogId === null || a.serviceCatalogId === undefined) providerWideAreas += 1;
    else countBy.set(String(a.serviceCatalogId), (countBy.get(String(a.serviceCatalogId)) || 0) + 1);
  }
  return {
    baseLocation: toBaseLocationDto(profile),
    services: listings.map((l) => {
      const radius = toNum(l.serviceRadiusKm);
      return {
        listingId: Number(l.id),
        title: l.title,
        status: l.status,
        service: l.serviceCatalog ? { publicId: l.serviceCatalog.publicId, name: l.serviceCatalog.name } : null,
        coverageRadiusKm: radius,
        radiusAboveCurrentMaximum: isAboveMax(radius, settings.maxRadiusKm),
        effectiveCentre: effectiveCentre(l, profile),
        additionalServiceAreas: countBy.get(String(l.serviceCatalogId)) || 0,
      };
    }),
    providerWideServiceAreas: providerWideAreas,
    settings: settingsDto(settings),
  };
};

// ---------------------------------------------------------------------------
// Base Location
const getBaseLocation = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { profile, settings } = await loadContext(prisma, userId, deps);
  return { baseLocation: toBaseLocationDto(profile), updatesAllowed: settings.allowProviderCoverageUpdatesAfterApproval };
};

// PUT: replaces the whole Base Location (omitted text fields become empty).
const updateBaseLocation = async ({ userId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { profile, settings } = await loadContext(prisma, userId, deps);
  assertUpdatesAllowed(profile, settings);
  assertValidCentre(data.latitude, data.longitude);
  const updated = await prisma.providerProfile.update({
    where: { id: profile.id },
    data: {
      baseLatitude: data.latitude,
      baseLongitude: data.longitude,
      baseLocality: data.locality ?? null,
      baseCity: data.city ?? null,
      baseDistrict: data.district ?? null,
      baseState: data.state ?? null,
      basePostalCode: data.postalCode ?? null,
      baseCountryCode: data.countryCode ?? null,
      baseLocationUpdatedAt: deps.now ? deps.now() : new Date(),
    },
    select: BASE_SELECT,
  });
  return { baseLocation: toBaseLocationDto(updated) };
};

// ---------------------------------------------------------------------------
// Listing coverage (radius) + Additional Service Areas
const getListingCoverage = async ({ userId, listingId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { profile, settings } = await loadContext(prisma, userId, deps);
  const listing = await getOwnListing(prisma, profile.id, listingId);
  const areas = await prisma.serviceArea.findMany({ where: areaWhere(listing), orderBy: { id: 'asc' } });
  return listingCoverageDto(listing, profile, areas, settings);
};

// Changes only the radius: no re-review, the listing keeps its status.
const updateListingRadius = async ({ userId, listingId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { profile, settings } = await loadContext(prisma, userId, deps);
  const listing = await getOwnListing(prisma, profile.id, listingId);
  assertUpdatesAllowed(profile, settings);
  if (listing.status === 'ARCHIVED') {
    throw new ApiError(409, 'Archived listings cannot be changed. Submit it for approval first.', undefined, 'LISTING_ARCHIVED');
  }
  assertRadiusAllowed(data.coverageRadiusKm, settings, 'coverageRadiusKm');

  await prisma.$transaction(async (tx) => {
    const r = await tx.serviceListing.updateMany({ where: { id: listing.id, providerId: profile.id }, data: { serviceRadiusKm: data.coverageRadiusKm } });
    if (r.count !== 1) throw listingNotFound();
    // Keep the saved per-service radius in step (used again on re-approval).
    await tx.providerRequestedService.updateMany({
      where: { providerProfileId: profile.id, serviceCatalogId: listing.serviceCatalogId },
      data: { coverageRadiusKm: data.coverageRadiusKm },
    });
  });
  return getListingCoverage({ userId, listingId }, deps);
};

const listListingAreas = async ({ userId, listingId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { profile, settings } = await loadContext(prisma, userId, deps);
  const listing = await getOwnListing(prisma, profile.id, listingId);
  const areas = await prisma.serviceArea.findMany({ where: areaWhere(listing), orderBy: { id: 'asc' } });
  return { items: areas.map(toAreaDto), limit: settings.maxAreasPerListing, maxRadiusKm: settings.maxRadiusKm };
};

const sameCircle = (a, b) =>
  toNum(a.latitude) === Number(b.latitude) && toNum(a.longitude) === Number(b.longitude) && Math.round(toNum(a.radiusKm) * 100) === Math.round(Number(b.radiusKm) * 100);

const isUniqueViolation = (err) => Boolean(err && err.code === 'P2002');

const lockProvider = (tx, providerId) => tx.$queryRaw`SELECT id FROM provider_profiles WHERE id = ${providerId} FOR UPDATE`;

const createListingArea = async ({ userId, listingId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { profile, settings } = await loadContext(prisma, userId, deps);
  const listing = await getOwnListing(prisma, profile.id, listingId);
  assertUpdatesAllowed(profile, settings);
  assertValidCentre(data.latitude, data.longitude);
  assertRadiusAllowed(data.radiusKm, settings, 'radiusKm');

  try {
    const created = await prisma.$transaction(async (tx) => {
      await lockProvider(tx, profile.id);
      const existing = await tx.serviceArea.findMany({
        where: areaWhere(listing),
        select: { id: true, latitude: true, longitude: true, radiusKm: true },
      });
      if (existing.length >= settings.maxAreasPerListing) {
        throw new ApiError(
          409,
          settings.maxAreasPerListing === 0
            ? 'Additional Service Areas are turned off by the Admin'
            : `A listing can have at most ${settings.maxAreasPerListing} Additional Service Areas`,
          { maxAreasPerListing: settings.maxAreasPerListing, areasUsed: existing.length },
          'SERVICE_AREA_LIMIT'
        );
      }
      if (existing.some((a) => sameCircle(a, data))) throw duplicateArea();
      return tx.serviceArea.create({
        data: {
          providerId: profile.id,
          serviceCatalogId: listing.serviceCatalogId,
          areaType: data.areaType,
          label: data.label ?? null,
          city: data.city ?? null,
          postalCode: data.postalCode ?? null,
          latitude: data.latitude,
          longitude: data.longitude,
          radiusKm: data.radiusKm,
        },
      });
    });
    return toAreaDto(created);
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicateArea();
    throw err;
  }
};

const updateListingArea = async ({ userId, listingId, areaId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { profile, settings } = await loadContext(prisma, userId, deps);
  const listing = await getOwnListing(prisma, profile.id, listingId);
  assertUpdatesAllowed(profile, settings);

  try {
    return await prisma.$transaction(async (tx) => {
      await lockProvider(tx, profile.id);
      const existing = await tx.serviceArea.findFirst({ where: { id: BigInt(areaId), ...areaWhere(listing) } });
      if (!existing) throw areaNotFound();

      const next = {
        areaType: data.areaType !== undefined ? data.areaType : existing.areaType,
        label: data.label !== undefined ? data.label : existing.label,
        city: data.city !== undefined ? data.city : existing.city,
        postalCode: data.postalCode !== undefined ? data.postalCode : existing.postalCode,
        latitude: data.latitude !== undefined ? data.latitude : toNum(existing.latitude),
        longitude: data.longitude !== undefined ? data.longitude : toNum(existing.longitude),
        radiusKm: data.radiusKm !== undefined ? data.radiusKm : toNum(existing.radiusKm),
      };
      if (!next.areaType) {
        throw new ApiError(400, 'Validation failed', [{ field: 'areaType', message: 'areaType is required (LOCALITY, PIN_CODE or CITY)' }], 'VALIDATION_ERROR');
      }
      const issue = areaTypeIssue(next);
      if (issue) throw new ApiError(400, 'Validation failed', [issue], 'VALIDATION_ERROR');
      assertValidCentre(next.latitude, next.longitude);
      // A radius kept from before a lowered maximum stays; a NEW radius must be allowed.
      if (data.radiusKm !== undefined) assertRadiusAllowed(next.radiusKm, settings, 'radiusKm');

      const others = await tx.serviceArea.findMany({
        where: { ...areaWhere(listing), NOT: { id: existing.id } },
        select: { id: true, latitude: true, longitude: true, radiusKm: true },
      });
      if (others.some((a) => sameCircle(a, next))) throw duplicateArea();

      const changes = {};
      for (const k of ['areaType', 'label', 'city', 'postalCode', 'latitude', 'longitude', 'radiusKm']) {
        if (data[k] !== undefined) changes[k] = data[k];
      }
      const r = await tx.serviceArea.updateMany({ where: { id: existing.id, ...areaWhere(listing) }, data: changes });
      if (r.count !== 1) throw areaNotFound();
      return toAreaDto(await tx.serviceArea.findFirst({ where: { id: existing.id, ...areaWhere(listing) } }));
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicateArea();
    throw err;
  }
};

const deleteListingArea = async ({ userId, listingId, areaId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { profile, settings } = await loadContext(prisma, userId, deps);
  const listing = await getOwnListing(prisma, profile.id, listingId);
  assertUpdatesAllowed(profile, settings);
  const r = await prisma.serviceArea.deleteMany({ where: { id: BigInt(areaId), ...areaWhere(listing) } });
  if (r.count !== 1) throw areaNotFound();
  return { id: Number(areaId), deleted: true };
};

module.exports = {
  hasPin,
  toAreaDto,
  toBaseLocationDto,
  effectiveCentre,
  assertUpdatesAllowed,
  assertRadiusAllowed,
  getOverview,
  getBaseLocation,
  updateBaseLocation,
  getListingCoverage,
  updateListingRadius,
  listListingAreas,
  createListingArea,
  updateListingArea,
  deleteListingArea,
};
