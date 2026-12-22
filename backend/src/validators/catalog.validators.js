// Validation for the public customer catalog (/api/services ...).
const { z, publicId } = require('./common');
const { numericId, searchText } = require('./adminService.validators');
const { latitude, longitude, hasAtMostDecimals, blankToUndefined, isNullIsland } = require('./geo');
const { SYSTEM_RADIUS_LIMIT_KM } = require('../services/discovery/settings');
const { SORTS } = require('../services/discovery/ranking');

// Customer-facing lists use a smaller page size cap than the admin API.
const PUBLIC_MAX_PAGE_SIZE = 50;
const publicPagination = {
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(PUBLIC_MAX_PAGE_SIZE).default(20),
};

const catalogCategoriesQuery = z.strictObject({});

const catalogListQuery = z.strictObject({
  q: searchText,
  categoryId: numericId.optional(),
  ...publicPagination,
});

const catalogServiceParams = z.strictObject({ publicId });

// ---- Provider discovery: GET /api/services/:publicId/providers -------------
// Location: EITHER lat + lng OR an owned saved addressId, never both.
// radiusKm is snapped up to an allowed radius (and capped at the configured
// maximum) by the service; omit it for automatic expansion.
const DISCOVERY_SORTS = SORTS;

const queryKm = (label, { allowZero }) =>
  z.preprocess(
    blankToUndefined,
    z.coerce
      .number({ error: `${label} must be a number` })
      .refine((v) => Number.isFinite(v), `${label} must be a finite number`)
      .refine((v) => (allowZero ? v >= 0 : v > 0), `${label} must be ${allowZero ? 'zero or more' : 'more than 0'}`)
      .refine((v) => v <= SYSTEM_RADIUS_LIMIT_KM, `${label} must be at most ${SYSTEM_RADIUS_LIMIT_KM}`)
      .refine((v) => hasAtMostDecimals(v, 2), `${label} can have at most 2 decimal places`),
  );

const discoveryQuery = z
  .strictObject({
    lat: latitude({ coerce: true }).optional(),
    lng: longitude({ coerce: true }).optional(),
    addressId: z.preprocess(blankToUndefined, numericId).optional(),
    radiusKm: queryKm('radiusKm', { allowZero: false }).optional(),
    minDistanceKm: queryKm('minDistanceKm', { allowZero: true }).optional(),
    sort: z.enum(DISCOVERY_SORTS, { error: `sort must be one of ${DISCOVERY_SORTS.join(', ')}` }).default('DISTANCE'),
    ...publicPagination,
  })
  .superRefine((q, ctx) => {
    const issue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    const hasLat = q.lat !== undefined;
    const hasLng = q.lng !== undefined;
    const hasCoords = hasLat || hasLng;
    if (hasCoords && q.addressId !== undefined) {
      issue('addressId', 'Send either lat and lng, or addressId - not both');
      return;
    }
    if (hasLat !== hasLng) {
      issue(hasLat ? 'lng' : 'lat', 'lat and lng must be sent together');
      return;
    }
    if (!hasCoords && q.addressId === undefined) {
      issue('lat', 'A location is required: send lat and lng, or addressId');
      return;
    }
    if (hasCoords && isNullIsland(q.lat, q.lng)) issue('lat', 'lat 0, lng 0 is not a valid location');
    if (q.minDistanceKm !== undefined && q.radiusKm === undefined) {
      issue('minDistanceKm', 'minDistanceKm needs radiusKm (it selects the ring between the two)');
    }
    if (q.minDistanceKm !== undefined && q.radiusKm !== undefined && q.minDistanceKm >= q.radiusKm) {
      issue('minDistanceKm', 'minDistanceKm must be less than radiusKm');
    }
  });

module.exports = {
  PUBLIC_MAX_PAGE_SIZE,
  DISCOVERY_SORTS,
  publicPagination,
  catalogCategoriesQuery,
  catalogListQuery,
  catalogServiceParams,
  discoveryQuery,
};
