import { z } from "zod";

/**
 * Form rules for the customer discovery settings. They mirror the backend
 * (backend/src/services/discovery/settings.js), which validates again on save.
 */
export const SYSTEM_RADIUS_LIMIT_KM = 500;
export const MAX_RADIUS_STEPS = 50;

export const NUMBER_FIELDS = [
  "initialRadiusKm",
  "radiusStepKm",
  "maxRadiusKm",
  "technicalMaxRadiusKm",
  "minResultsBeforeExpand",
  "onlineTtlSeconds",
  "distanceBandKm",
  "distancePrecisionKm",
];
export const BOOLEAN_FIELDS = ["hideOfflineProviders", "hideBusyProviders"];

const DECIMALS_2 = /^\d+(\.\d{1,2})?$/;
const INTEGER = /^\d+$/;

/** Text input -> number field with range + decimal checks. */
const numberText = (label, { min, minInclusive = false, max, integer = false }) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .refine((v) => (integer ? INTEGER : DECIMALS_2).test(v), integer ? `${label} must be a whole number` : `${label} must be a number with at most 2 decimals`)
    .refine((v) => (minInclusive ? Number(v) >= min : Number(v) > min), `${label} must be ${minInclusive ? "at least" : "more than"} ${min}`)
    .refine((v) => Number(v) <= max, `${label} must be at most ${max}`);

export const discoverySettingsFormSchema = z
  .object({
    initialRadiusKm: numberText("Initial radius", { min: 0, max: SYSTEM_RADIUS_LIMIT_KM }),
    radiusStepKm: numberText("Radius step", { min: 0, max: SYSTEM_RADIUS_LIMIT_KM }),
    maxRadiusKm: numberText("Maximum radius", { min: 0, max: SYSTEM_RADIUS_LIMIT_KM }),
    technicalMaxRadiusKm: numberText("Technical maximum radius", { min: 0, max: SYSTEM_RADIUS_LIMIT_KM }),
    minResultsBeforeExpand: numberText("Minimum results", { min: 1, minInclusive: true, max: 50, integer: true }),
    onlineTtlSeconds: numberText("Online timeout", { min: 60, minInclusive: true, max: 3600, integer: true }),
    hideOfflineProviders: z.boolean(),
    hideBusyProviders: z.boolean(),
    distanceBandKm: numberText("Distance band", { min: 0, minInclusive: true, max: 50 }),
    distancePrecisionKm: numberText("Distance rounding", { min: 0.1, minInclusive: true, max: 5 }),
  })
  .superRefine((v, ctx) => {
    const n = (k) => Number(v[k]);
    const issue = (path, message) => ctx.addIssue({ code: "custom", path: [path], message });
    if ([n("initialRadiusKm"), n("maxRadiusKm"), n("technicalMaxRadiusKm"), n("radiusStepKm")].some((x) => !Number.isFinite(x))) return;
    if (n("maxRadiusKm") < n("initialRadiusKm")) issue("maxRadiusKm", "Maximum radius must be at least the initial radius");
    if (n("maxRadiusKm") > n("technicalMaxRadiusKm")) issue("maxRadiusKm", "Maximum radius cannot exceed the technical maximum radius");
    if (n("initialRadiusKm") > n("technicalMaxRadiusKm")) issue("initialRadiusKm", "Initial radius cannot exceed the technical maximum radius");
    if (n("radiusStepKm") > 0 && n("maxRadiusKm") >= n("initialRadiusKm")) {
      const steps = Math.ceil((n("maxRadiusKm") - n("initialRadiusKm")) / n("radiusStepKm")) + 1;
      if (steps > MAX_RADIUS_STEPS) issue("radiusStepKm", `This creates ${steps} search steps; the limit is ${MAX_RADIUS_STEPS}. Use a larger step.`);
    }
  });

/** API settings -> form values (numbers become strings for the inputs). */
export function toFormValues(settings) {
  const values = {};
  for (const k of NUMBER_FIELDS) values[k] = settings?.[k] === undefined || settings?.[k] === null ? "" : String(settings[k]);
  for (const k of BOOLEAN_FIELDS) values[k] = Boolean(settings?.[k]);
  return values;
}

/** Validated form values -> the complete settings object the API expects. */
export function toSettingsPayload(values) {
  const payload = {};
  for (const k of NUMBER_FIELDS) payload[k] = Number(values[k]);
  for (const k of BOOLEAN_FIELDS) payload[k] = Boolean(values[k]);
  return payload;
}

const round2 = (v) => Math.round(v * 100) / 100;

/**
 * Search radii customers go through: initial, +step, ..., maximum (always last).
 * Same rule as the backend's allowedRadii. Returns [] for incomplete input.
 */
export function previewRadii({ initialRadiusKm, radiusStepKm, maxRadiusKm }) {
  const initial = Number(initialRadiusKm);
  const step = Number(radiusStepKm);
  const max = Number(maxRadiusKm);
  if (![initial, step, max].every((x) => Number.isFinite(x) && x > 0) || max < initial) return [];
  const out = [];
  for (let k = 0; k < MAX_RADIUS_STEPS; k += 1) {
    const r = round2(initial + k * step);
    if (r >= max) break;
    out.push(r);
  }
  if (out.length >= MAX_RADIUS_STEPS) return [];
  out.push(round2(max));
  return out;
}
