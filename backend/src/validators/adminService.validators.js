const { z, publicId, pagination } = require('./common');

const numericId = z.coerce.number().int().positive('Must be a positive id').max(Number.MAX_SAFE_INTEGER, 'Id is too large');

const searchText = z
  .string()
  .trim()
  .max(100, 'Search text is too long')
  .optional()
  .transform((v) => (v ? v : undefined));

const optionalBoolQuery = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true'));

const categorySlug = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Slug must be at least 2 characters')
  .max(140, 'Slug is too long')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must use lowercase letters, numbers, and hyphens');

const serviceSlug = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Slug must be at least 2 characters')
  .max(200, 'Slug is too long')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must use lowercase letters, numbers, and hyphens');

const httpUrl = z
  .string()
  .trim()
  .max(500, 'URL is too long')
  .pipe(z.url({ protocol: /^https?$/, error: 'imageUrl must be an http(s) URL' }));

const MONEY_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
const optionalPrice = z
  .union([z.number(), z.string().trim()])
  .refine((v) => MONEY_PATTERN.test(String(v)) && Number(v) >= 0, 'Price must be a non-negative amount (e.g. 500 or 499.50)')
  .transform((v) => Number(v).toFixed(2))
  .nullable()
  .optional();

// --- Service Categories ---

const categoryListQuery = z.strictObject({
  q: searchText,
  isActive: optionalBoolQuery,
  parentId: numericId.optional(),
  ...pagination,
});

const categoryIdParams = z.strictObject({ id: numericId });

/**
 * Icon keys the mobile app knows how to draw for a service category; the app maps each key
 * to its own icon. Mirrored by admin-panel/src/constants/services.js.
 */
const SERVICE_CATEGORY_ICONS = [
  'ac-repair', 'appliance-repair', 'electrician', 'plumber', 'carpenter', 'painter', 'cleaning', 'pest-control',
  'beauty', 'cook', 'driver', 'gardening', 'laundry', 'tailor', 'moving', 'construction', 'mechanic',
  'computer-repair', 'mobile-repair', 'cctv', 'water-purifier', 'tutor', 'healthcare', 'event', 'other',
];

const categoryIcon = z
  .union([z.literal(''), z.enum(SERVICE_CATEGORY_ICONS, { error: `Choose one of the icons: ${SERVICE_CATEGORY_ICONS.join(', ')}` })])
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

const createCategoryBody = z.strictObject({
  name: z.string({ error: 'Name is required' }).trim().min(2, 'Name must be at least 2 characters').max(120, 'Name is too long'),
  slug: categorySlug.optional(),
  parentId: numericId.nullable().optional(),
  description: z.string().trim().max(2000, 'Description is too long').nullable().optional(),
  icon: categoryIcon,
  sortOrder: z.coerce.number().int().min(0).max(100000).default(0),
  isActive: z.boolean().default(true),
});

const updateCategoryBody = z
  .strictObject({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120, 'Name is too long').optional(),
    slug: categorySlug.optional(),
    parentId: numericId.nullable().optional(),
    description: z.string().trim().max(2000, 'Description is too long').nullable().optional(),
    icon: categoryIcon,
    sortOrder: z.coerce.number().int().min(0).max(100000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to update');

const categoryStatusBody = z.strictObject({
  isActive: z.boolean({ error: 'isActive must be a boolean' }),
});

// --- Service Catalog ---

const pricingTypeEnum = z.enum(['FIXED', 'HOURLY', 'QUOTE', 'FREE']);
const serviceStatusEnum = z.enum(['ACTIVE', 'INACTIVE']);

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO code (e.g. INR)');

const serviceListQuery = z.strictObject({
  q: searchText,
  categoryId: numericId.optional(),
  status: serviceStatusEnum.optional(),
  isPublished: optionalBoolQuery,
  sort: z.enum(['newest', 'oldest', 'name_asc', 'name_desc']).default('newest'),
  ...pagination,
});

const servicePublicIdParams = z.strictObject({ publicId });

const stringListItem = z
  .string({ error: 'Each item must be text' })
  .trim()
  .min(1, 'Item cannot be empty')
  .max(300, 'Item is too long (max 300 characters)');

const stringListField = z.array(stringListItem).max(50, 'At most 50 items allowed').nullable().optional();

const additionalChargeItem = z.strictObject({
  title: z.string({ error: 'Title is required' }).trim().min(1, 'Title is required').max(150, 'Title is too long (max 150 characters)'),
  description: z
    .string({ error: 'Description must be text' })
    .trim()
    .max(500, 'Description is too long (max 500 characters)')
    .nullable()
    .optional()
    .transform((v) => (v === '' || v === undefined ? null : v)),
});

const additionalChargesField = z.array(additionalChargeItem).max(50, 'At most 50 items allowed').nullable().optional();

const optionalDetailText = (label) =>
  z
    .string({ error: `${label} must be text` })
    .trim()
    .max(10000, `${label} is too long (max 10000 characters)`)
    .nullable()
    .optional()
    .transform((v) => (v === '' ? null : v));

const createServiceBody = z.strictObject({
  name: z.string({ error: 'Name is required' }).trim().min(2, 'Name must be at least 2 characters').max(180, 'Name is too long'),
  categoryId: numericId,
  slug: serviceSlug.optional(),
  description: z.string().trim().max(10000, 'Description is too long').nullable().optional(),
  includedServices: stringListField,
  excludedServices: stringListField,
  additionalCharges: additionalChargesField,
  termsAndConditions: optionalDetailText('Terms & Conditions'),
  serviceInstructions: optionalDetailText('Service Instructions'),
  imageUrl: httpUrl.nullable().optional(),
  pricingType: pricingTypeEnum.default('QUOTE'),
  price: optionalPrice,
  currency: currencySchema.default('INR'),
  status: serviceStatusEnum.default('ACTIVE'),
  isPublished: z.boolean().default(false),
});

const updateServiceBody = z
  .strictObject({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(180, 'Name is too long').optional(),
    categoryId: numericId.optional(),
    slug: serviceSlug.optional(),
    description: z.string().trim().max(10000, 'Description is too long').nullable().optional(),
    includedServices: stringListField,
    excludedServices: stringListField,
    additionalCharges: additionalChargesField,
    termsAndConditions: optionalDetailText('Terms & Conditions'),
    serviceInstructions: optionalDetailText('Service Instructions'),
    imageUrl: httpUrl.nullable().optional(),
    pricingType: pricingTypeEnum.optional(),
    price: optionalPrice,
    currency: currencySchema.optional(),
    status: serviceStatusEnum.optional(),
    isPublished: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to update');

const serviceStatusBody = z.strictObject({
  status: serviceStatusEnum,
});

const servicePublishBody = z.strictObject({
  isPublished: z.boolean({ error: 'isPublished must be a boolean' }),
});

// --- Provider listings of a catalog service (admin review) ---

const listingStatusEnum = z.enum(['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'REJECTED', 'PAUSED', 'ARCHIVED']);

const serviceListingsQuery = z.strictObject({
  status: listingStatusEnum.optional(),
  ...pagination,
});

const listingSortEnum = z.enum(['updatedAt_desc', 'updatedAt_asc', 'createdAt_desc', 'createdAt_asc']);

const allServiceListingsQuery = z.strictObject({
  q: searchText,
  categoryId: numericId.optional(),
  servicePublicId: z.string().trim().uuid('Invalid service ID').optional(),
  // Phase 6.11: only the listings of this provider (the provider's user public ID).
  providerPublicId: z
    .string()
    .trim()
    .uuid('Invalid provider ID')
    .transform((v) => v.toLowerCase())
    .optional(),
  status: listingStatusEnum.optional(),
  sort: listingSortEnum.default('updatedAt_desc'),
  ...pagination,
});

const listingIdParams = z.strictObject({ id: numericId });

const listingDecisionBody = z.strictObject({
  decision: z.enum(['APPROVE', 'REJECT'], { error: 'decision must be APPROVE or REJECT' }),
  note: z
    .string()
    .trim()
    .max(500, 'Note is too long')
    .optional()
    .transform((v) => (v ? v : undefined)),
});

module.exports = {
  SERVICE_CATEGORY_ICONS,
  numericId,
  searchText,
  optionalPrice,
  pricingTypeEnum,
  listingStatusEnum,
  listingSortEnum,
  serviceListingsQuery,
  allServiceListingsQuery,
  listingIdParams,
  listingDecisionBody,
  categoryListQuery,
  categoryIdParams,
  createCategoryBody,
  updateCategoryBody,
  categoryStatusBody,
  serviceListQuery,
  servicePublicIdParams,
  createServiceBody,
  updateServiceBody,
  serviceStatusBody,
  servicePublishBody,
};

