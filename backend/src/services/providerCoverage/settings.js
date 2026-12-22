// Provider Coverage settings (Phase 6.9): defaults, validation and safe resolution
// (pure, no I/O). Stored under platform_settings.setting_key = 'provider_coverage'
// - a separate row from the customer Discovery settings ('discovery').
//
//   defaultRadiusKm      radius a new listing gets when the provider chose none
//   maxRadiusKm          largest coverage radius (listing radius and Additional
//                        Service Area radius) a provider may save
//   maxAreasPerListing   Additional Service Areas per listing (0 = none allowed)
//   allowProviderCoverageUpdatesAfterApproval
//                        false: approved providers cannot change their Base
//                        Location, radius or Additional Service Areas
//
// Rules: defaultRadiusKm <= maxRadiusKm. Lowering maxRadiusKm or
// maxAreasPerListing never changes saved provider data: it only blocks new saves
// above the limit and makes approval refuse a saved radius above the maximum.
const { z } = require('../../validators/common');
const ApiError = require('../../utils/ApiError');
const { hasAtMostDecimals } = require('../../validators/geo');

const SETTING_KEY = 'provider_coverage';
// Hard ceiling for any coverage radius (same 200 km bound as listing and service area
// radii have always had; the columns are DECIMAL(7,2)).
const COVERAGE_RADIUS_LIMIT_KM = 200;
const MAX_AREAS_PER_LISTING_LIMIT = 20;

const DEFAULT_PROVIDER_COVERAGE_SETTINGS = Object.freeze({
  defaultRadiusKm: 10,
  maxRadiusKm: 50,
  maxAreasPerListing: 5,
  allowProviderCoverageUpdatesAfterApproval: true,
});

const radius = (label) =>
  z
    .number({ error: `${label} must be a number` })
    .refine((v) => Number.isFinite(v), `${label} must be a finite number`)
    .refine((v) => v > 0, `${label} must be more than 0`)
    .refine((v) => v <= COVERAGE_RADIUS_LIMIT_KM, `${label} must be at most ${COVERAGE_RADIUS_LIMIT_KM}`)
    .refine((v) => hasAtMostDecimals(v, 2), `${label} can have at most 2 decimal places`);

const settingsShape = {
  defaultRadiusKm: radius('defaultRadiusKm'),
  maxRadiusKm: radius('maxRadiusKm'),
  maxAreasPerListing: z
    .number({ error: 'maxAreasPerListing must be a whole number' })
    .int('maxAreasPerListing must be a whole number')
    .min(0, 'maxAreasPerListing must be at least 0')
    .max(MAX_AREAS_PER_LISTING_LIMIT, `maxAreasPerListing must be at most ${MAX_AREAS_PER_LISTING_LIMIT}`),
  allowProviderCoverageUpdatesAfterApproval: z.boolean({ error: 'allowProviderCoverageUpdatesAfterApproval must be true or false' }),
};

const defaultNotAboveMax = (s, ctx) => {
  if (s.defaultRadiusKm > s.maxRadiusKm) {
    ctx.addIssue({ code: 'custom', path: ['defaultRadiusKm'], message: 'defaultRadiusKm cannot be greater than maxRadiusKm' });
  }
};

const providerCoverageSettingsSchema = z.strictObject(settingsShape).superRefine(defaultNotAboveMax);

const toDetails = (error) => error.issues.map((i) => ({ field: i.path.join('.') || '(root)', message: i.message }));

// Validates a complete settings object. Throws 400 VALIDATION_ERROR.
const parseProviderCoverageSettings = (value) => {
  const result = providerCoverageSettingsSchema.safeParse(value);
  if (!result.success) throw new ApiError(400, 'Invalid provider coverage settings', toDetails(result.error), 'VALIDATION_ERROR');
  return result.data;
};

// Stored value -> settings used at runtime. Missing keys take their defaults; an
// invalid stored value is never used (the defaults apply) and is reported.
const resolveProviderCoverageSettings = (stored) => {
  if (stored === null || stored === undefined) return { settings: { ...DEFAULT_PROVIDER_COVERAGE_SETTINGS }, source: 'default' };
  if (typeof stored !== 'object' || Array.isArray(stored)) {
    return { settings: { ...DEFAULT_PROVIDER_COVERAGE_SETTINGS }, source: 'default', invalid: [{ field: '(root)', message: 'Stored value is not an object' }] };
  }
  const known = Object.fromEntries(Object.entries(stored).filter(([k]) => k in DEFAULT_PROVIDER_COVERAGE_SETTINGS));
  const result = providerCoverageSettingsSchema.safeParse({ ...DEFAULT_PROVIDER_COVERAGE_SETTINGS, ...known });
  if (!result.success) return { settings: { ...DEFAULT_PROVIDER_COVERAGE_SETTINGS }, source: 'default', invalid: toDetails(result.error) };
  return { settings: result.data, source: 'stored' };
};

// Radius values are compared as hundredths of a km (DECIMAL(7,2)), so 10.1 vs "10.10" is exact.
const toHundredths = (v) => Math.round(Number(v) * 100);
const isAboveMax = (radiusKm, maxRadiusKm) => toHundredths(radiusKm) > toHundredths(maxRadiusKm);

module.exports = {
  SETTING_KEY,
  COVERAGE_RADIUS_LIMIT_KM,
  MAX_AREAS_PER_LISTING_LIMIT,
  DEFAULT_PROVIDER_COVERAGE_SETTINGS,
  settingsShape,
  defaultNotAboveMax,
  providerCoverageSettingsSchema,
  parseProviderCoverageSettings,
  resolveProviderCoverageSettings,
  isAboveMax,
};
