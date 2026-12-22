// Provider-owned service areas (/api/provider/service-areas), table `service_areas`.
// A service area is a circle (centre + radius) where the provider works; it
// applies to all of the provider's listings that have no listing-specific
// circle (Phase 6.4 coverage rule). It is separate from the Admin catalog.
//
// Ownership: every query is scoped to the signed-in provider's own
// provider_profiles.id; another provider's area id is reported as not found.
// The provider sees their own coordinates here; customer discovery never
// returns area coordinates.
// `service_areas` has no soft-delete column and nothing references it, so
// DELETE removes the row (same convention as unused service categories).
//
// Phase 6.9: this API manages ONLY the legacy provider-wide areas
// (service_catalog_id IS NULL). Service-specific Additional Service Areas are managed
// per listing (/api/provider/services/:serviceId/service-areas) and are never listed,
// counted, changed or deleted here. Changes follow the same Admin coverage rules:
// allowProviderCoverageUpdatesAfterApproval and the maximum radius.
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { getProviderProfile } = require('./providerListing.service');
const { isNullIsland } = require('../validators/geo');
const { getProviderCoverageSettings } = require('./providerCoverage/settingsStore');
const { assertUpdatesAllowed, assertRadiusAllowed } = require('./providerCoverage.service');

const MAX_AREAS_PER_PROVIDER = 20;
const PROVIDER_WIDE = { serviceCatalogId: null };

const assertChangeAllowed = async (prisma, profile, radiusKm, deps) => {
  const { settings } = await getProviderCoverageSettings({ prisma, ...deps });
  assertUpdatesAllowed(profile, settings);
  if (radiusKm !== undefined) assertRadiusAllowed(radiusKm, settings, 'radiusKm');
};

const toNumber = (v) => (v === null || v === undefined ? null : Number(typeof v === 'object' && v.toString ? v.toString() : v));

const toAreaDto = (row) => ({
  id: Number(row.id),
  label: row.label ?? null,
  city: row.city ?? null,
  postalCode: row.postalCode ?? null,
  latitude: toNumber(row.latitude),
  longitude: toNumber(row.longitude),
  radiusKm: toNumber(row.radiusKm),
});

const notFound = () => new ApiError(404, 'Service area not found', undefined, 'SERVICE_AREA_NOT_FOUND');

const assertValidCentre = (lat, lng) => {
  if (isNullIsland(lat, lng)) {
    throw new ApiError(400, 'Latitude 0 and longitude 0 is not a valid location', [{ field: 'latitude', message: 'Set the real location' }], 'VALIDATION_ERROR');
  }
};

// Same centre and radius as another of this provider's areas.
const sameCircle = (a, b) =>
  Number(toNumber(a.latitude)) === Number(b.latitude) &&
  Number(toNumber(a.longitude)) === Number(b.longitude) &&
  Number(toNumber(a.radiusKm)) === Number(b.radiusKm);

const duplicate = () =>
  new ApiError(409, 'You already have a service area with this centre and radius', undefined, 'SERVICE_AREA_DUPLICATE');

const list = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  const rows = await prisma.serviceArea.findMany({
    where: { providerId: profile.id, ...PROVIDER_WIDE },
    orderBy: { id: 'asc' },
    take: MAX_AREAS_PER_PROVIDER,
  });
  return { items: rows.map(toAreaDto), limit: MAX_AREAS_PER_PROVIDER };
};

const create = async ({ userId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  await assertChangeAllowed(prisma, profile, data.radiusKm, deps);
  assertValidCentre(data.latitude, data.longitude);

  // Count + duplicate check + insert in one transaction.
  const created = await prisma.$transaction(async (tx) => {
    const existing = await tx.serviceArea.findMany({
      where: { providerId: profile.id, ...PROVIDER_WIDE },
      select: { id: true, latitude: true, longitude: true, radiusKm: true },
    });
    if (existing.length >= MAX_AREAS_PER_PROVIDER) {
      throw new ApiError(409, `You can have at most ${MAX_AREAS_PER_PROVIDER} service areas`, undefined, 'SERVICE_AREA_LIMIT');
    }
    if (existing.some((a) => sameCircle(a, data))) throw duplicate();
    return tx.serviceArea.create({
      data: {
        providerId: profile.id,
        serviceCatalogId: null, // provider-wide (legacy) area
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
};

const update = async ({ userId, areaId, data }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  await assertChangeAllowed(prisma, profile, data.radiusKm, deps);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.serviceArea.findFirst({ where: { id: BigInt(areaId), providerId: profile.id, ...PROVIDER_WIDE } });
    if (!existing) throw notFound();

    const next = {
      latitude: data.latitude !== undefined ? data.latitude : toNumber(existing.latitude),
      longitude: data.longitude !== undefined ? data.longitude : toNumber(existing.longitude),
      radiusKm: data.radiusKm !== undefined ? data.radiusKm : toNumber(existing.radiusKm),
    };
    assertValidCentre(next.latitude, next.longitude);

    const others = await tx.serviceArea.findMany({
      where: { providerId: profile.id, ...PROVIDER_WIDE, NOT: { id: existing.id } },
      select: { id: true, latitude: true, longitude: true, radiusKm: true },
    });
    if (others.some((a) => sameCircle(a, next))) throw duplicate();

    const changes = {};
    for (const k of ['label', 'city', 'postalCode', 'latitude', 'longitude', 'radiusKm']) {
      if (data[k] !== undefined) changes[k] = data[k];
    }
    const result = await tx.serviceArea.updateMany({ where: { id: existing.id, providerId: profile.id, ...PROVIDER_WIDE }, data: changes });
    if (result.count !== 1) throw notFound();
    return toAreaDto(await tx.serviceArea.findFirst({ where: { id: existing.id, providerId: profile.id, ...PROVIDER_WIDE } }));
  });
};

const remove = async ({ userId, areaId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  await assertChangeAllowed(prisma, profile, undefined, deps);
  const result = await prisma.serviceArea.deleteMany({ where: { id: BigInt(areaId), providerId: profile.id, ...PROVIDER_WIDE } });
  if (result.count !== 1) throw notFound();
  return { id: Number(areaId), deleted: true };
};

module.exports = { MAX_AREAS_PER_PROVIDER, list, create, update, remove, toAreaDto };
