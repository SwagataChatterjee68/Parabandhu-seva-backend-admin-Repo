// Validation for the provider listing API (/api/provider/...).
const { z, publicId, pagination } = require('./common');
const { numericId, searchText, optionalPrice, pricingTypeEnum, listingStatusEnum } = require('./adminService.validators');

const serviceTypeEnum = z.enum(['LOCAL', 'LEGAL']);

const latitude = z.number({ error: 'latitude must be a number' }).min(-90).max(90).nullable().optional();
const longitude = z.number({ error: 'longitude must be a number' }).min(-180).max(180).nullable().optional();
const serviceRadiusKm = z
  .number({ error: 'serviceRadiusKm must be a number' })
  .gt(0, 'serviceRadiusKm must be more than 0')
  .max(200, 'serviceRadiusKm must be at most 200')
  .optional();

const title = z.string().trim().min(3, 'Title must be at least 3 characters').max(180, 'Title is too long');
const description = z.string().trim().min(1, 'Description cannot be empty').max(10000, 'Description is too long');

const catalogLookupQuery = z.strictObject({
  q: searchText,
  categoryId: numericId.optional(),
  ...pagination,
});

const listingListQuery = z.strictObject({
  status: listingStatusEnum.optional(),
  ...pagination,
});

const listingParams = z.strictObject({ serviceId: numericId });

// No currency: a listing uses its catalog service's currency.
// No catalog pricing: pricingModel and basePrice are the provider's own.
const createListingBody = z.strictObject({
  servicePublicId: publicId,
  title: title.optional(),
  description: description.optional(),
  serviceType: serviceTypeEnum.optional(),
  pricingModel: pricingTypeEnum,
  basePrice: optionalPrice,
  latitude,
  longitude,
  serviceRadiusKm,
});

// The catalog service of a listing cannot be changed: create a new listing instead.
const updateListingBody = z
  .strictObject({
    title: title.optional(),
    description: description.optional(),
    serviceType: serviceTypeEnum.optional(),
    pricingModel: pricingTypeEnum.optional(),
    basePrice: optionalPrice,
    latitude,
    longitude,
    serviceRadiusKm,
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to update');

const listingStatusBody = z.strictObject({
  action: z.enum(['PAUSE', 'RESUME', 'SUBMIT', 'ARCHIVE'], { error: 'action must be PAUSE, RESUME, SUBMIT or ARCHIVE' }),
});

// --- Provider service areas (Phase 6.4) ---
// service_areas columns: label VARCHAR(120)?, city VARCHAR(100)?, postal_code VARCHAR(12)?,
// latitude/longitude DECIMAL(10,7), radius_km DECIMAL(7,2).
const { latitude: geoLatitude, longitude: geoLongitude, hasAtMostDecimals } = require('./geo');

const MAX_SERVICE_AREA_RADIUS_KM = 200;

const optionalText = (max, label) =>
  z
    .string()
    .trim()
    .max(max, `${label} is too long`)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : v));

const postalCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$/, 'Postal code must be 2-12 letters, digits, spaces or hyphens')
  .nullable()
  .optional();

const areaRadiusKm = z
  .number({ error: 'radiusKm must be a number' })
  .gt(0, 'radiusKm must be more than 0')
  .max(MAX_SERVICE_AREA_RADIUS_KM, `radiusKm must be at most ${MAX_SERVICE_AREA_RADIUS_KM}`)
  .refine((v) => hasAtMostDecimals(v, 2), 'radiusKm can have at most 2 decimal places');

const serviceAreaParams = z.strictObject({ areaId: numericId });

const createServiceAreaBody = z.strictObject({
  label: optionalText(120, 'Label'),
  city: optionalText(100, 'City'),
  postalCode,
  latitude: geoLatitude(),
  longitude: geoLongitude(),
  radiusKm: areaRadiusKm,
});

const updateServiceAreaBody = z
  .strictObject({
    label: optionalText(120, 'Label'),
    city: optionalText(100, 'City'),
    postalCode,
    latitude: geoLatitude().optional(),
    longitude: geoLongitude().optional(),
    radiusKm: areaRadiusKm.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to update');

// --- Provider availability (Phase 6.4) ---
const emptyQuery = z.strictObject({});
const emptyBody = z.strictObject({});

const availabilityBody = z
  .strictObject({
    isOnline: z.boolean({ error: 'isOnline must be true or false' }).optional(),
    availabilityStatus: z.enum(['AVAILABLE', 'BUSY'], { error: 'availabilityStatus must be AVAILABLE or BUSY' }).optional(),
  })
  .refine((b) => b.isOnline !== undefined || b.availabilityStatus !== undefined, 'Provide isOnline and/or availabilityStatus');

module.exports = {
  emptyQuery,
  emptyBody,
  availabilityBody,
  catalogLookupQuery,
  listingListQuery,
  listingParams,
  createListingBody,
  updateListingBody,
  listingStatusBody,
  MAX_SERVICE_AREA_RADIUS_KM,
  serviceAreaParams,
  createServiceAreaBody,
  updateServiceAreaBody,
  // Shared with the Phase 6.9 provider coverage validators.
  optionalText,
  postalCode,
  areaRadiusKm,
};
