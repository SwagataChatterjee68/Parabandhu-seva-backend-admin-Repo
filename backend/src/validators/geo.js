// Shared geographic validation (Phase 6.4): provider service areas and customer
// discovery. Coordinates are WGS84 degrees with at most 7 decimals (the columns
// are DECIMAL(10,7)); (0, 0) is rejected as an unset / invalid GPS fix.
const { z } = require('./common');

const MAX_COORDINATE_DECIMALS = 7;

const hasAtMostDecimals = (value, decimals) => {
  if (!Number.isFinite(value)) return false;
  const text = String(value);
  if (/e/i.test(text)) {
    // Exponent form (e.g. 1e-8): compare with the rounded value instead.
    return Number(value.toFixed(decimals)) === value;
  }
  const dot = text.indexOf('.');
  return dot === -1 || text.length - dot - 1 <= decimals;
};

// `coerce`: true for query strings ("22.57"), false for JSON bodies (numbers only).
// A blank query value ("lat=") must not silently coerce to 0.
const blankToUndefined = (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const coordinate = (label, min, max, { coerce = false } = {}) => {
  const base = coerce ? z.coerce.number({ error: `${label} must be a number` }) : z.number({ error: `${label} must be a number` });
  const checked = base
    .refine((v) => Number.isFinite(v), `${label} must be a finite number`)
    .refine((v) => v >= min && v <= max, `${label} must be between ${min} and ${max}`)
    .refine((v) => hasAtMostDecimals(v, MAX_COORDINATE_DECIMALS), `${label} can have at most ${MAX_COORDINATE_DECIMALS} decimal places`);
  return coerce ? z.preprocess(blankToUndefined, checked) : checked;
};

const latitude = (opts) => coordinate('latitude', -90, 90, opts);
const longitude = (opts) => coordinate('longitude', -180, 180, opts);

const isNullIsland = (lat, lng) => Number(lat) === 0 && Number(lng) === 0;

module.exports = { MAX_COORDINATE_DECIMALS, hasAtMostDecimals, blankToUndefined, latitude, longitude, isNullIsland };
