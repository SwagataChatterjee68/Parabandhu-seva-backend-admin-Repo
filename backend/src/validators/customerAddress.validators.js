// Validation for customer saved addresses (/api/customer/addresses, Phase 6.7).
//
// Table `user_addresses` (no schema change). API field -> column:
//   label            label           HOME | WORK | OTHER
//   recipientName    recipient_name  VARCHAR(150)?
//   phone            phone           VARCHAR(20)?  normalised like every other phone
//   addressLine1     address_line1   VARCHAR(255)  house / building + street / road (required)
//   addressLine2     address_line2   VARCHAR(255)? area / locality
//   landmark         landmark        VARCHAR(150)?
//   city             city            VARCHAR(100)  (required)
//   district         district        VARCHAR(100)?
//   state            state           VARCHAR(100)  (required)
//   postalCode       postal_code     VARCHAR(12)?  India (IN): 6-digit PIN code
//   countryCode      country_code    CHAR(2), default IN
//   latitude         latitude        DECIMAL(10,7)? together with longitude
//   longitude        longitude       DECIMAL(10,7)?
//   isDefault        is_default      create only; use PATCH /:addressId/default afterwards
//
// The owner is ALWAYS the signed-in user: there is no userId / customerId field, and
// unknown fields are rejected (strict objects).
const { z, phone } = require('./common');
const { numericId } = require('./adminService.validators');
const { latitude, longitude, isNullIsland } = require('./geo');

const ADDRESS_LABELS = ['HOME', 'WORK', 'OTHER'];
const MAX_ADDRESSES_PER_CUSTOMER = 20;
const INDIA_PIN = /^[1-9][0-9]{5}$/;
const OTHER_POSTAL_CODE = /^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$/;

const label = z
  .string({ error: 'label must be HOME, WORK or OTHER' })
  .trim()
  .toUpperCase()
  .pipe(z.enum(ADDRESS_LABELS, { error: 'label must be HOME, WORK or OTHER' }));

// Required text: trimmed, never empty or whitespace only.
const requiredText = (max, name) =>
  z
    .string({ error: `${name} is required` })
    .trim()
    .min(1, `${name} cannot be empty`)
    .max(max, `${name} is too long (max ${max} characters)`);

// Optional text: trimmed; '' and null both clear the value.
const optionalText = (max, name) =>
  z
    .string({ error: `${name} must be text` })
    .trim()
    .max(max, `${name} is too long (max ${max} characters)`)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : v));

const optionalPhone = z
  .union([z.literal(''), z.null(), phone])
  .optional()
  .transform((v) => (v === '' ? null : v));

const postalCode = z
  .string({ error: 'postalCode must be text' })
  .trim()
  .max(12, 'postalCode is too long')
  .nullable()
  .optional()
  .transform((v) => (v === '' ? null : v));

const countryCode = z
  .string({ error: 'countryCode must be a 2-letter country code' })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, 'countryCode must be a 2-letter country code, e.g. IN');

const coordinate = (schema) => schema.nullable().optional();

const fields = {
  label,
  recipientName: optionalText(150, 'recipientName'),
  phone: optionalPhone,
  addressLine1: requiredText(255, 'addressLine1'),
  addressLine2: optionalText(255, 'addressLine2'),
  landmark: optionalText(150, 'landmark'),
  city: requiredText(100, 'city'),
  district: optionalText(100, 'district'),
  state: requiredText(100, 'state'),
  postalCode,
  countryCode,
  latitude: coordinate(latitude()),
  longitude: coordinate(longitude()),
};

// Rules that need more than one field. For PATCH the stored values are checked
// again in the service (e.g. a new countryCode against the saved postal code).
const checkPostalCode = (code, country, ctx) => {
  if (code === null || code === undefined) return;
  if ((country || 'IN') === 'IN') {
    if (!INDIA_PIN.test(code)) ctx.addIssue({ code: 'custom', path: ['postalCode'], message: 'PIN code must be 6 digits and cannot start with 0' });
  } else if (!OTHER_POSTAL_CODE.test(code)) {
    ctx.addIssue({ code: 'custom', path: ['postalCode'], message: 'Postal code must be 2-12 letters, digits, spaces or hyphens' });
  }
};

const checkCoordinates = (b, ctx) => {
  const hasLat = b.latitude !== undefined;
  const hasLng = b.longitude !== undefined;
  if (hasLat !== hasLng) {
    ctx.addIssue({ code: 'custom', path: [hasLat ? 'longitude' : 'latitude'], message: 'latitude and longitude must be sent together' });
    return;
  }
  if (!hasLat) return;
  if ((b.latitude === null) !== (b.longitude === null)) {
    ctx.addIssue({ code: 'custom', path: ['latitude'], message: 'latitude and longitude must both be numbers, or both null to remove the location' });
    return;
  }
  if (b.latitude !== null && isNullIsland(b.latitude, b.longitude)) {
    ctx.addIssue({ code: 'custom', path: ['latitude'], message: 'latitude 0, longitude 0 is not a valid location' });
  }
};

const createAddressBody = z
  .strictObject({
    ...fields,
    label: label.default('OTHER'),
    countryCode: countryCode.default('IN'),
    isDefault: z.boolean({ error: 'isDefault must be true or false' }).optional(),
  })
  .superRefine((b, ctx) => {
    checkCoordinates(b, ctx);
    checkPostalCode(b.postalCode, b.countryCode, ctx);
  });

// Partial update. isDefault is NOT accepted here: use PATCH /:addressId/default.
const updateAddressBody = z
  .strictObject({
    label: label.optional(),
    recipientName: fields.recipientName,
    phone: fields.phone,
    addressLine1: fields.addressLine1.optional(),
    addressLine2: fields.addressLine2,
    landmark: fields.landmark,
    city: fields.city.optional(),
    district: fields.district,
    state: fields.state.optional(),
    postalCode,
    countryCode: countryCode.optional(),
    latitude: fields.latitude,
    longitude: fields.longitude,
  })
  .superRefine((b, ctx) => {
    if (Object.keys(b).length === 0) ctx.addIssue({ code: 'custom', path: [], message: 'Provide at least one field to update' });
    checkCoordinates(b, ctx);
    // Country unknown here when only postalCode changes: the service re-checks.
    if (b.countryCode !== undefined) checkPostalCode(b.postalCode, b.countryCode, ctx);
  });

const addressParams = z.strictObject({ addressId: numericId });
const emptyQuery = z.strictObject({});
const emptyBody = z.strictObject({});

module.exports = {
  ADDRESS_LABELS,
  MAX_ADDRESSES_PER_CUSTOMER,
  INDIA_PIN,
  OTHER_POSTAL_CODE,
  createAddressBody,
  updateAddressBody,
  addressParams,
  emptyQuery,
  emptyBody,
};
