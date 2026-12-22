// Builds a strict Zod schema for each role's profile fields from the role policy,
// so the allowed fields always match src/constants/rolePolicy.js exactly.
const { z, phone, publicId } = require('./common');
const { PROFILE_ROLES } = require('../constants/rolePolicy');
const geo = require('./geo');
const { serviceCoverageItem } = require('./providerCoverage.validators');

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;

const fieldSchema = (def) => {
  let s;
  switch (def.type) {
    case 'integer':
      s = z.number().int().min(def.min).max(def.max);
      break;
    case 'money':
      s = z
        .union([z.number(), z.string().trim()])
        .refine((v) => MONEY.test(String(v)) && Number(v) >= 0, 'Must be an amount like 500 or 499.50')
        .transform((v) => Number(v).toFixed(2));
      break;
    case 'enum':
      s = z.enum(def.values);
      break;
    case 'phone': // normalized to E.164, same rule as registration
      s = phone;
      break;
    case 'id': // a database id (existence is checked by the service)
      s = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
      break;
    case 'publicIdList': // distinct public ids (UUIDs)
      s = z
        .array(publicId)
        .max(def.maxItems)
        .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))]);
      break;
    case 'latitude': // WGS84, at most 7 decimals (same rule as service areas)
      s = geo.latitude();
      break;
    case 'longitude':
      s = geo.longitude();
      break;
    case 'postalCode':
      s = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$/, 'Postal code must be 2-12 letters, digits, spaces or hyphens');
      break;
    case 'countryCode':
      s = z
        .string()
        .trim()
        .regex(/^[A-Za-z]{2}$/, 'Must be a 2-letter country code, e.g. IN')
        .transform((v) => v.toUpperCase());
      break;
    case 'serviceCoverageList': // [{ servicePublicId, coverageRadiusKm }], one entry per service
      s = z
        .array(serviceCoverageItem)
        .max(def.maxItems)
        .transform((items) => items.map((i) => ({ ...i, servicePublicId: i.servicePublicId.toLowerCase() })))
        .refine((items) => new Set(items.map((i) => i.servicePublicId)).size === items.length, 'Each service can appear only once');
      break;
    case 'url':
      s = z
        .string()
        .trim()
        .max(def.max)
        .pipe(z.url({ protocol: /^https?$/, error: 'Must be an http(s) URL' }));
      break;
    default: // string, text
      s = def.required ? z.string().trim().min(1, 'Required').max(def.max) : z.string().trim().max(def.max);
  }
  return def.required ? s : s.optional();
};

const profileSchemas = Object.fromEntries(
  Object.entries(PROFILE_ROLES).map(([key, role]) => [
    key,
    z.strictObject(Object.fromEntries(Object.entries(role.fields).map(([name, def]) => [name, fieldSchema(def)]))),
  ])
);

// Public description of the fields, used by GET /api/roles.
const describeFields = (roleKey) => {
  const role = PROFILE_ROLES[roleKey];
  if (!role) return [];
  return Object.entries(role.fields).map(([name, def]) => ({
    name,
    required: def.required,
    type: def.type,
    ...(def.type === 'integer' ? { min: def.min, max: def.max } : def.max ? { maxLength: def.max } : {}),
    ...(def.maxItems ? { maxItems: def.maxItems } : {}),
    ...(def.values ? { values: def.values } : {}),
  }));
};

module.exports = { profileSchemas, describeFields };
