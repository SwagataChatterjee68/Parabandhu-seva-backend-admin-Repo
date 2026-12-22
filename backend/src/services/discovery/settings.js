// Discovery settings: defaults, validation and safe resolution (pure, no I/O).
//
// Stored under platform_settings.setting_key = 'discovery' (Phase 6.4 Stage C/D
// migration). When no row exists - or a stored value is invalid - the
// validated DEFAULTS apply, so discovery never runs with unchecked values.
//
// Two ceilings protect query performance:
//   * technicalMaxRadiusKm (setting, default 200): the largest maxRadiusKm an
//     admin may configure. Business can raise maxRadiusKm (100, 150, 200 ...)
//     up to this value without a code change.
//   * SYSTEM_RADIUS_LIMIT_KM (code constant, 500): the hard upper bound for
//     technicalMaxRadiusKm itself. Raising it needs a code change + review.
const { z } = require('../../validators/common');
const ApiError = require('../../utils/ApiError');
const { hasAtMostDecimals } = require('../../validators/geo');

const SYSTEM_RADIUS_LIMIT_KM = 500;
// Longest allowed radius sequence (initial, +step, ... , max).
const MAX_RADIUS_STEPS = 50;

const DEFAULT_DISCOVERY_SETTINGS = Object.freeze({
  initialRadiusKm: 30,
  radiusStepKm: 10,
  maxRadiusKm: 60,
  technicalMaxRadiusKm: 200,
  minResultsBeforeExpand: 1,
  onlineTtlSeconds: 300,
  hideOfflineProviders: false,
  hideBusyProviders: false,
  distanceBandKm: 0,
  distancePrecisionKm: 0.5,
});

const km = (label, { min, minInclusive = false, max }) =>
  z
    .number({ error: `${label} must be a number` })
    .refine((v) => Number.isFinite(v), `${label} must be a finite number`)
    .refine((v) => (minInclusive ? v >= min : v > min), `${label} must be ${minInclusive ? 'at least' : 'more than'} ${min}`)
    .refine((v) => v <= max, `${label} must be at most ${max}`)
    .refine((v) => hasAtMostDecimals(v, 2), `${label} can have at most 2 decimal places`);

const discoverySettingsSchema = z
  .strictObject({
    initialRadiusKm: km('initialRadiusKm', { min: 0, max: SYSTEM_RADIUS_LIMIT_KM }),
    radiusStepKm: km('radiusStepKm', { min: 0, max: SYSTEM_RADIUS_LIMIT_KM }),
    maxRadiusKm: km('maxRadiusKm', { min: 0, max: SYSTEM_RADIUS_LIMIT_KM }),
    technicalMaxRadiusKm: km('technicalMaxRadiusKm', { min: 0, max: SYSTEM_RADIUS_LIMIT_KM }),
    minResultsBeforeExpand: z.number().int('minResultsBeforeExpand must be a whole number').min(1).max(50),
    onlineTtlSeconds: z.number().int('onlineTtlSeconds must be a whole number').min(60).max(3600),
    hideOfflineProviders: z.boolean({ error: 'hideOfflineProviders must be true or false' }),
    hideBusyProviders: z.boolean({ error: 'hideBusyProviders must be true or false' }),
    distanceBandKm: km('distanceBandKm', { min: 0, minInclusive: true, max: 50 }),
    distancePrecisionKm: km('distancePrecisionKm', { min: 0, max: 5 }).refine((v) => v >= 0.1, 'distancePrecisionKm must be at least 0.1'),
  })
  .superRefine((s, ctx) => {
    const issue = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (s.maxRadiusKm < s.initialRadiusKm) issue('maxRadiusKm', 'maxRadiusKm must be greater than or equal to initialRadiusKm');
    if (s.maxRadiusKm > s.technicalMaxRadiusKm) issue('maxRadiusKm', 'maxRadiusKm cannot exceed technicalMaxRadiusKm');
    if (s.initialRadiusKm > s.technicalMaxRadiusKm) issue('initialRadiusKm', 'initialRadiusKm cannot exceed technicalMaxRadiusKm');
    if (s.maxRadiusKm >= s.initialRadiusKm && s.radiusStepKm > 0) {
      const steps = Math.ceil((s.maxRadiusKm - s.initialRadiusKm) / s.radiusStepKm) + 1;
      if (steps > MAX_RADIUS_STEPS) {
        issue('radiusStepKm', `The radius sequence would have ${steps} steps; the limit is ${MAX_RADIUS_STEPS}. Use a larger step.`);
      }
    }
  });

const toDetails = (error) => error.issues.map((i) => ({ field: i.path.join('.') || '(root)', message: i.message }));

// Validates a complete settings object (admin PUT). Throws 400 VALIDATION_ERROR.
const parseDiscoverySettings = (value) => {
  const result = discoverySettingsSchema.safeParse(value);
  if (!result.success) {
    throw new ApiError(400, 'Invalid discovery settings', toDetails(result.error), 'VALIDATION_ERROR');
  }
  return result.data;
};

// Stored value -> settings used at runtime. Missing keys take their defaults
// (so new settings can be added later); an invalid stored value falls back to
// the defaults entirely and reports why (never throws).
const resolveDiscoverySettings = (stored) => {
  if (stored === null || stored === undefined) return { settings: { ...DEFAULT_DISCOVERY_SETTINGS }, source: 'default' };
  if (typeof stored !== 'object' || Array.isArray(stored)) {
    return { settings: { ...DEFAULT_DISCOVERY_SETTINGS }, source: 'default', invalid: [{ field: '(root)', message: 'Stored value is not an object' }] };
  }
  const known = Object.fromEntries(Object.entries(stored).filter(([k]) => k in DEFAULT_DISCOVERY_SETTINGS));
  const merged = { ...DEFAULT_DISCOVERY_SETTINGS, ...known };
  const result = discoverySettingsSchema.safeParse(merged);
  if (!result.success) return { settings: { ...DEFAULT_DISCOVERY_SETTINGS }, source: 'default', invalid: toDetails(result.error) };
  return { settings: result.data, source: 'stored' };
};

module.exports = {
  SYSTEM_RADIUS_LIMIT_KM,
  MAX_RADIUS_STEPS,
  DEFAULT_DISCOVERY_SETTINGS,
  discoverySettingsSchema,
  parseDiscoverySettings,
  resolveDiscoverySettings,
};
