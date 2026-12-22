// Customer provider discovery: GET /api/services/:publicId/providers.
//
// 1. The catalog service must be discoverable (ACTIVE, published, active SERVICE
//    category); otherwise 404 - the same rule as the public catalog.
// 2. Location: lat + lng, OR one of the customer's own saved addresses that has
//    map coordinates.
// 3. Candidates: one SQL query (discovery/query.js) applies every hard filter and
//    the coverage rule, within the search radius.
// 4. Availability (provider_availability + TTL), optional hiding of OFFLINE /
//    BUSY providers (Admin settings).
// 5. Radius: no radiusKm -> AUTOMATIC: the smallest allowed radius that has at
//    least minResultsBeforeExpand providers (else the maximum). radiusKm -> that
//    radius snapped UP to an allowed value (capped at maxRadiusKm); with
//    minDistanceKm only the ring minDistanceKm < d <= radius is returned.
// 6. Sort, paginate, and return customer-safe data only.
//
// Privacy: never returned - coordinates (listing, service area or customer),
// internal ids, email, phone, verification details. Distances are rounded to
// distancePrecisionKm (default 0.5 km) and never shown as 0.
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { findDiscoverableService, toPublicServiceDto } = require('./catalog.service');
const { getDiscoverySettings } = require('./discovery/settingsStore');
const { snapRadius, pickAutoRadius, searchMeta } = require('./discovery/radius');
const { boundingBox, roundDistanceKm } = require('./discovery/geo');
const { deriveAvailability, sortResults } = require('./discovery/ranking');
const { buildCandidatesSql, MAX_CANDIDATES } = require('./discovery/query');
const { isNullIsland } = require('../validators/geo');

const SUMMARY_MAX = 300;

const toNum = (v) => (v === null || v === undefined ? null : Number(typeof v === 'object' ? v.toString() : v));

const summary = (text) => {
  if (!text) return null;
  const t = String(text).trim();
  return t.length > SUMMARY_MAX ? `${t.slice(0, SUMMARY_MAX - 1).trimEnd()}…` : t;
};

const resolveOrigin = async (prisma, userId, query) => {
  if (query.addressId === undefined) return { lat: query.lat, lng: query.lng, source: 'COORDINATES' };
  const address = await prisma.userAddress.findFirst({
    where: { id: BigInt(query.addressId), userId: BigInt(userId) },
    select: { latitude: true, longitude: true },
  });
  if (!address) throw new ApiError(404, 'Saved address not found', undefined, 'ADDRESS_NOT_FOUND');
  const lat = toNum(address.latitude);
  const lng = toNum(address.longitude);
  if (lat === null || lng === null || isNullIsland(lat, lng)) {
    throw new ApiError(
      400,
      'This saved address has no map location. Add a location to the address, or search with lat and lng.',
      [{ field: 'addressId', message: 'Address has no coordinates' }],
      'ADDRESS_LOCATION_MISSING',
    );
  }
  return { lat, lng, source: 'ADDRESS' };
};

const DETAIL_SELECT = {
  id: true,
  status: true,
  title: true,
  slug: true,
  description: true,
  pricingModel: true,
  basePrice: true,
  currency: true,
  provider: {
    select: {
      headline: true,
      experienceYears: true,
      averageRating: true,
      ratingCount: true,
      availability: { select: { isOnline: true, availabilityStatus: true, lastSeenAt: true } },
      user: { select: { publicId: true, fullName: true, avatarUrl: true } },
    },
  },
};

const toResultDto = (item, precisionKm) => {
  const p = item.detail.provider;
  return {
    provider: {
      publicId: p.user.publicId,
      displayName: p.user.fullName,
      avatarUrl: p.user.avatarUrl ?? null,
      headline: p.headline ?? null,
      experienceYears: p.experienceYears ?? 0,
      rating: item.ratingCount > 0 ? { average: Number(item.ratingAverage), count: item.ratingCount } : null,
    },
    listing: {
      title: item.detail.title,
      slug: item.detail.slug,
      summary: summary(item.detail.description),
      pricing: {
        pricingModel: item.pricingModel,
        basePrice: item.basePrice === null || item.basePrice === undefined ? null : Number(toNum(item.basePrice)).toFixed(2),
        currency: item.detail.currency,
      },
    },
    availability: item.availabilityStatus,
    distanceKm: roundDistanceKm(item.distanceKm, precisionKm),
  };
};

const findProviders = async ({ userId, publicId, query }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const now = deps.now ? deps.now() : new Date();

  const service = await findDiscoverableService(prisma, publicId);
  if (!service) throw new ApiError(404, 'Service not found', undefined, 'SERVICE_NOT_FOUND');

  const origin = await resolveOrigin(prisma, userId, query);
  const { settings } = await (deps.getSettings || getDiscoverySettings)({ prisma });

  const mode = query.radiusKm === undefined ? 'AUTO' : 'FIXED';
  // Never above the configured maximum, which is itself <= technicalMaxRadiusKm.
  const searchRadiusKm = Math.min(mode === 'FIXED' ? snapRadius(query.radiusKm, settings) : settings.maxRadiusKm, settings.technicalMaxRadiusKm);
  const minDistanceKm = query.minDistanceKm ?? 0;

  const rows = await prisma.$queryRaw(
    buildCandidatesSql({
      serviceCatalogId: service.id,
      lat: origin.lat,
      lng: origin.lng,
      excludeUserId: BigInt(userId),
      searchRadiusKm,
      box: boundingBox(origin.lat, origin.lng, searchRadiusKm),
    }),
  );

  let items = [];
  if (rows.length) {
    const distanceById = new Map(rows.map((r) => [String(r.listing_id), Number(r.distance_m) / 1000]));
    const details = await prisma.serviceListing.findMany({
      where: { id: { in: rows.map((r) => BigInt(r.listing_id)) }, status: 'PUBLISHED' },
      select: DETAIL_SELECT,
    });
    items = details.map((d) => ({
      listingId: d.id,
      distanceKm: distanceById.get(String(d.id)),
      availabilityStatus: deriveAvailability(d.provider.availability, now, settings.onlineTtlSeconds).status,
      pricingModel: d.pricingModel,
      basePrice: d.basePrice,
      ratingAverage: toNum(d.provider.averageRating) ?? 0,
      ratingCount: d.provider.ratingCount ?? 0,
      experienceYears: d.provider.experienceYears ?? 0,
      detail: d,
    }));
  }

  if (settings.hideOfflineProviders) items = items.filter((i) => i.availabilityStatus !== 'OFFLINE');
  if (settings.hideBusyProviders) items = items.filter((i) => i.availabilityStatus !== 'BUSY');

  const radiusKm = mode === 'AUTO' ? pickAutoRadius(items.map((i) => i.distanceKm), settings) : searchRadiusKm;
  items = items.filter((i) => i.distanceKm <= radiusKm && i.distanceKm > minDistanceKm);

  const sorted = sortResults(items, query.sort, { distanceBandKm: settings.distanceBandKm });
  const { page, pageSize } = query;
  const pageItems = sorted.slice((page - 1) * pageSize, page * pageSize);

  return {
    service: toPublicServiceDto(service),
    location: { source: origin.source },
    search: {
      mode,
      ...searchMeta(radiusKm, settings, minDistanceKm),
      sort: query.sort,
      distancePrecisionKm: settings.distancePrecisionKm,
      truncated: rows.length >= MAX_CANDIDATES,
    },
    items: pageItems.map((i) => toResultDto(i, settings.distancePrecisionKm)),
    pagination: { page, pageSize, total: sorted.length },
  };
};

module.exports = { findProviders, resolveOrigin, toResultDto, summary };
