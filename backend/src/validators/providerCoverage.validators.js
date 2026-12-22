// Validation for Provider Coverage (Phase 6.9).
//
// Provider (approved SERVICE_PROVIDER, /api/provider):
//   PUT   /coverage/base-location                      Base Location (provider-level)
//   PATCH /services/:serviceId/coverage                coverage radius of one listing
//   POST  /services/:serviceId/service-areas           Additional Service Area of one listing
//   PATCH /services/:serviceId/service-areas/:areaId
// Admin:
//   PUT   /api/admin/settings/provider-coverage        Super Admin
//   PATCH /api/admin/provider-coverage/:userPublicId/services/:servicePublicId   roles.review
//
// Area names, cities and PIN codes are descriptive labels only: an Additional Service
// Area is a circle (centre + radius), never a locality or PIN-code boundary.
const { z, publicId, pagination } = require('./common');
const { numericId } = require('./adminService.validators');
const { latitude: geoLatitude, longitude: geoLongitude } = require('./geo');
const { optionalText, postalCode, areaRadiusKm } = require('./provider.validators');
const { settingsShape, defaultNotAboveMax } = require('../services/providerCoverage/settings');

const AREA_TYPES = ['LOCALITY', 'PIN_CODE', 'CITY'];

const countryCode = z
  .string({ error: 'countryCode must be text' })
  .trim()
  .regex(/^[A-Za-z]{2}$/, 'countryCode must be a 2-letter country code, e.g. IN')
  .transform((v) => v.toUpperCase())
  .nullable()
  .optional();

const coverageRadiusKm = areaRadiusKm; // > 0, <= 200, at most 2 decimals (current maximum checked in the service)

// --- Admin settings ---------------------------------------------------------
const coverageSettingsBody = z
  .strictObject({
    ...settingsShape,
    expectedVersion: z
      .string({ error: 'expectedVersion is required: send the version from GET /api/admin/settings/provider-coverage' })
      .regex(/^[a-f0-9]{16}$|^default$/, 'expectedVersion is not valid'),
  })
  .superRefine(defaultNotAboveMax);

const adminCoverageParams = z.strictObject({ userPublicId: publicId, servicePublicId: publicId });
// GET /api/admin/providers/:userPublicId/coverage (Phase 6.11, read-only). Listings are
// paginated with the usual page / pageSize (max 100).
const adminProviderParams = z.strictObject({ userPublicId: publicId.transform((v) => v.toLowerCase()) });
const adminProviderCoverageQuery = z.strictObject({ ...pagination });

const adminCoverageRadiusBody = z.strictObject({
  coverageRadiusKm,
  note: z.string().trim().max(500, 'note is too long').optional(),
});

// --- Provider ---------------------------------------------------------------
// PUT replaces the whole Base Location. latitude + longitude are required together.
const baseLocationBody = z.strictObject({
  latitude: geoLatitude(),
  longitude: geoLongitude(),
  locality: optionalText(150, 'Locality'),
  city: optionalText(100, 'City'),
  district: optionalText(100, 'District'),
  state: optionalText(100, 'State'),
  postalCode,
  countryCode,
});

const listingCoverageParams = z.strictObject({ serviceId: numericId });
const listingAreaParams = z.strictObject({ serviceId: numericId, areaId: numericId });

const listingCoverageBody = z.strictObject({ coverageRadiusKm });

const areaType = z.enum(AREA_TYPES, { error: `areaType must be one of ${AREA_TYPES.join(', ')}` });

// The descriptive field each area type is named by. Checked on the final values
// (create: the body; update: the stored area merged with the changes).
const AREA_TYPE_LABEL_FIELD = { LOCALITY: 'label', PIN_CODE: 'postalCode', CITY: 'city' };
const areaTypeIssue = (area) => {
  const field = AREA_TYPE_LABEL_FIELD[area.areaType];
  if (!field) return null;
  const v = area[field];
  if (v === null || v === undefined || v === '') {
    return { field, message: `${field} is required for an area of type ${area.areaType}` };
  }
  return null;
};

const createListingAreaBody = z
  .strictObject({
    areaType,
    label: optionalText(120, 'Label'),
    city: optionalText(100, 'City'),
    postalCode,
    latitude: geoLatitude(),
    longitude: geoLongitude(),
    radiusKm: areaRadiusKm,
  })
  .superRefine((b, ctx) => {
    const issue = areaTypeIssue(b);
    if (issue) ctx.addIssue({ code: 'custom', path: [issue.field], message: issue.message });
  });

const updateListingAreaBody = z
  .strictObject({
    areaType: areaType.optional(),
    label: optionalText(120, 'Label'),
    city: optionalText(100, 'City'),
    postalCode,
    latitude: geoLatitude().optional(),
    longitude: geoLongitude().optional(),
    radiusKm: areaRadiusKm.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to update');

// --- Provider application ("Become Service Provider" form) --------------------
// profile.serviceCoverage: [{ servicePublicId, coverageRadiusKm }] - the radius chosen for
// each selected service (servicePublicIds). Checked against the selection and the
// current maximum in providerApplication.service.
const serviceCoverageItem = z.strictObject({ servicePublicId: publicId, coverageRadiusKm });

module.exports = {
  AREA_TYPES,
  AREA_TYPE_LABEL_FIELD,
  areaTypeIssue,
  countryCode,
  coverageRadiusKm,
  coverageSettingsBody,
  adminCoverageParams,
  adminCoverageRadiusBody,
  adminProviderParams,
  adminProviderCoverageQuery,
  baseLocationBody,
  listingCoverageParams,
  listingAreaParams,
  listingCoverageBody,
  createListingAreaBody,
  updateListingAreaBody,
  serviceCoverageItem,
};
