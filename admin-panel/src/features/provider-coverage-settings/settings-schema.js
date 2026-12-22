import { z } from "zod";

/**
 * Form rules for the Provider Coverage Settings. They mirror the backend
 * (backend/src/services/providerCoverage/settings.js), which validates again on save.
 *
 *   defaultRadiusKm, maxRadiusKm   more than 0, at most 200 km, at most 2 decimals
 *   maxAreasPerListing             whole number 0-20
 *   defaultRadiusKm <= maxRadiusKm
 */
export const RADIUS_LIMIT_KM = 200;
export const AREAS_LIMIT = 20;

export const DEFAULT_COVERAGE_SETTINGS = Object.freeze({
  defaultRadiusKm: 10,
  maxRadiusKm: 50,
  maxAreasPerListing: 5,
  allowProviderCoverageUpdatesAfterApproval: true,
});

/** Same comparison as the backend: hundredths of a km, so 10.1 and "10.10" are equal. */
export const toHundredths = (v) => Math.round(Number(v) * 100);
export const isAboveMax = (radiusKm, maxRadiusKm) => toHundredths(radiusKm) > toHundredths(maxRadiusKm);

/** A radius text field: "> 0 and <= limit, at most 2 decimals". */
export const radiusField = (label, limit = RADIUS_LIMIT_KM) =>
  z
    .string()
    .trim()
    .min(1, `Enter the ${label.toLowerCase()}`)
    .regex(/^\d+(\.\d{1,2})?$/, `${label} must be a number with at most 2 decimal places`)
    .refine((v) => Number(v) > 0, `${label} must be more than 0 km`)
    .refine((v) => Number(v) <= limit, `${label} must be at most ${limit} km`);

export const coverageSettingsFormSchema = z
  .object({
    defaultRadiusKm: radiusField("Default radius"),
    maxRadiusKm: radiusField("Maximum radius"),
    maxAreasPerListing: z
      .string()
      .trim()
      .min(1, "Enter the number of areas")
      .regex(/^\d+$/, "Enter a whole number")
      .refine((v) => Number(v) <= AREAS_LIMIT, `Must be at most ${AREAS_LIMIT}`),
    allowProviderCoverageUpdatesAfterApproval: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const d = Number(v.defaultRadiusKm);
    const m = Number(v.maxRadiusKm);
    if (Number.isFinite(d) && Number.isFinite(m) && v.defaultRadiusKm && v.maxRadiusKm && isAboveMax(d, m)) {
      ctx.addIssue({ code: "custom", path: ["defaultRadiusKm"], message: "The default radius cannot be greater than the maximum radius" });
    }
  });

export const toFormValues = (settings) => {
  const s = { ...DEFAULT_COVERAGE_SETTINGS, ...(settings ?? {}) };
  return {
    defaultRadiusKm: String(s.defaultRadiusKm),
    maxRadiusKm: String(s.maxRadiusKm),
    maxAreasPerListing: String(s.maxAreasPerListing),
    allowProviderCoverageUpdatesAfterApproval: Boolean(s.allowProviderCoverageUpdatesAfterApproval),
  };
};

/** Form values -> PUT body (numbers and a boolean, as the backend expects). */
export const toRequestBody = (values) => ({
  defaultRadiusKm: Number(values.defaultRadiusKm),
  maxRadiusKm: Number(values.maxRadiusKm),
  maxAreasPerListing: Number(values.maxAreasPerListing),
  allowProviderCoverageUpdatesAfterApproval: Boolean(values.allowProviderCoverageUpdatesAfterApproval),
});

/** 10 -> "10 km", 7.5 -> "7.5 km", null -> "—". */
export const formatKm = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? "—" : `${Number(v)} km`);

/** The settings the backend uses (field name -> display label), in display order. */
export const SETTING_LABELS = {
  defaultRadiusKm: "Default Provider Coverage Radius",
  maxRadiusKm: "Maximum Provider Coverage Radius",
  maxAreasPerListing: "Maximum Additional Service Areas per Listing",
  allowProviderCoverageUpdatesAfterApproval: "Allow Provider Coverage Updates After Approval",
};

/** Human-readable list of what a save would change ("Maximum ... : 50 km → 40 km"). */
export function describeChanges(before, after) {
  const fmt = (key, v) => {
    if (key === "allowProviderCoverageUpdatesAfterApproval") return v ? "Allowed" : "Not allowed";
    if (key === "maxAreasPerListing") return String(v);
    return formatKm(v);
  };
  return Object.keys(SETTING_LABELS)
    .filter((key) => (key === "allowProviderCoverageUpdatesAfterApproval" ? Boolean(before?.[key]) !== Boolean(after[key]) : Number(before?.[key]) !== Number(after[key])))
    .map((key) => ({ key, label: SETTING_LABELS[key], from: fmt(key, before?.[key]), to: fmt(key, after[key]) }));
}
