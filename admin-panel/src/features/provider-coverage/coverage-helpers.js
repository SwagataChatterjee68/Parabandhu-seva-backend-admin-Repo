/**
 * Pure helpers for the Admin Provider Coverage UI (Phase 6.10).
 */
import { RADIUS_ABOVE_MAXIMUM } from "@/lib/api/provider-coverage";
import { formatKm, isAboveMax } from "@/features/provider-coverage-settings/settings-schema";

export { formatKm, isAboveMax };

const toNumberOrNull = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Reads the approval refusal "409 COVERAGE_RADIUS_ABOVE_MAXIMUM" from an ApiRequestError.
 * Returns null for any other error.
 *   details: { maxRadiusKm, services: [{ servicePublicId, serviceName, savedRadiusKm, source, maxRadiusKm }] }
 * @returns {{ maxRadiusKm: number | null, message: string, services: Array<{ servicePublicId: string | null, serviceName: string, savedRadiusKm: number | null, source: string | null, maxRadiusKm: number | null }> } | null}
 */
export function parseRadiusConflict(error) {
  if (!error || error.code !== RADIUS_ABOVE_MAXIMUM || error.status !== 409) return null;
  const details = error.details && !Array.isArray(error.details) ? error.details : {};
  const maxRadiusKm = toNumberOrNull(details.maxRadiusKm);
  const services = (Array.isArray(details.services) ? details.services : []).map((s) => ({
    servicePublicId: s?.servicePublicId ?? null,
    serviceName: s?.serviceName || "Unnamed service",
    savedRadiusKm: toNumberOrNull(s?.savedRadiusKm),
    source: s?.source ?? null,
    maxRadiusKm: toNumberOrNull(s?.maxRadiusKm) ?? maxRadiusKm,
  }));
  return { maxRadiusKm, message: error.message || "A saved coverage radius is above the current maximum.", services };
}

export const RADIUS_SOURCE_LABELS = {
  REQUESTED_SERVICE: "Provider application",
  SERVICE_LISTING: "Service listing",
};

export const hasPin = (lat, lng) => toNumberOrNull(lat) !== null && toNumberOrNull(lng) !== null;

/** "22.5726000, 88.3639000" -> "22.5726, 88.3639" (as stored, trailing zeros trimmed). */
export const formatCoordinates = (lat, lng) => (hasPin(lat, lng) ? `${Number(lat)}, ${Number(lng)}` : null);

/** "Salt Lake, Kolkata, North 24 Parganas, West Bengal 700091, IN" from base* or overview baseLocation fields. */
export function formatBaseAddress(loc) {
  if (!loc) return null;
  const locality = loc.baseLocality ?? loc.locality;
  const city = loc.baseCity ?? loc.city;
  const district = loc.baseDistrict ?? loc.district;
  const state = loc.baseState ?? loc.state;
  const postalCode = loc.basePostalCode ?? loc.postalCode;
  const countryCode = loc.baseCountryCode ?? loc.countryCode;
  const statePin = [state, postalCode].filter(Boolean).join(" ");
  const parts = [locality, city, district, statePin, countryCode].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

/**
 * Which centre the backend uses for a listing's coverage circle (same rule as
 * backend discovery: the listing pin if set, else the provider Base Location).
 * @returns {"LISTING" | "BASE_LOCATION" | null}
 */
export function effectiveCentre(listingLocation, baseProfile) {
  if (hasPin(listingLocation?.latitude, listingLocation?.longitude)) return "LISTING";
  if (hasPin(baseProfile?.baseLatitude, baseProfile?.baseLongitude)) return "BASE_LOCATION";
  return null;
}

/**
 * Radius status against the current maximum.
 * @returns {{ key: "ABOVE_MAXIMUM" | "WITHIN_MAXIMUM" | "DEFAULT" | "UNKNOWN", label: string, tone: string }}
 */
export function radiusStatus(radiusKm, maxRadiusKm) {
  if (radiusKm === null || radiusKm === undefined) return { key: "DEFAULT", label: "Uses the default", tone: "neutral" };
  if (maxRadiusKm === null || maxRadiusKm === undefined) return { key: "UNKNOWN", label: "Maximum unknown", tone: "neutral" };
  return isAboveMax(radiusKm, maxRadiusKm)
    ? { key: "ABOVE_MAXIMUM", label: "Above maximum", tone: "danger" }
    : { key: "WITHIN_MAXIMUM", label: "Within maximum", tone: "success" };
}

export const EFFECTIVE_CENTRE_LABELS = {
  LISTING_LOCATION: "Listing map pin (LISTING_LOCATION)",
  PROVIDER_BASE_LOCATION: "Provider Base Location (PROVIDER_BASE_LOCATION)",
  NO_COVERAGE_CENTRE: "No coverage centre (NO_COVERAGE_CENTRE)",
};

export const AREA_TYPE_LABELS = {
  LOCALITY: "Locality",
  PIN_CODE: "PIN code",
  CITY: "City",
};

/** Text shown wherever Additional Service Areas would be listed when overview is not loaded. */
export const AREAS_UNAVAILABLE_TEXT =
  "Additional Service Areas cannot be shown here yet: the backend has no Admin endpoint for them (only the provider's own app can read them).";
