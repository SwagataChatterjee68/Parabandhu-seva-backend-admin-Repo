// Validation for /api/admin/job-categories and /api/admin/jobs.
const { z, email, phone, publicId, pagination } = require('./common');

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

/** Optional text: trimmed; an empty string means "no value" (null). */
const optionalText = (max, label) =>
  z
    .string()
    .trim()
    .max(max, `${label} is too long`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

// --- Job Categories ---

const categorySlug = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Slug must be at least 2 characters')
  .max(140, 'Slug is too long')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must use lowercase letters, numbers, and hyphens');

/**
 * Icon keys the mobile app knows how to draw for a job category ("Popular job categories").
 * The app maps each key to its own icon; unknown keys are rejected so the app never
 * receives a key it cannot draw.
 */
const JOB_CATEGORY_ICONS = [
  'reception', 'sales', 'teaching', 'technical', 'healthcare', 'skilled', 'it-computer', 'other',
  'driver', 'delivery', 'domestic-help', 'cook', 'security', 'electrician', 'plumber', 'carpenter',
  'painter', 'mechanic', 'office', 'data-entry', 'beautician', 'tailor', 'construction', 'cleaning',
];

const categoryIcon = z
  .union([z.literal(''), z.enum(JOB_CATEGORY_ICONS, { error: `Choose one of the icons: ${JOB_CATEGORY_ICONS.join(', ')}` })])
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

const categoryName = z.string({ error: 'Name is required' }).trim().min(2, 'Name must be at least 2 characters').max(120, 'Name is too long');

const jobCategoryListQuery = z.strictObject({
  q: searchText,
  isActive: optionalBoolQuery,
  ...pagination,
});

const jobCategoryIdParams = z.strictObject({ id: numericId });

const createJobCategoryBody = z.strictObject({
  name: categoryName,
  slug: categorySlug.optional(),
  description: optionalText(2000, 'Description'),
  icon: categoryIcon,
  sortOrder: z.coerce.number().int().min(0).max(100000).default(0),
  isActive: z.boolean().default(true),
});

const updateJobCategoryBody = z
  .strictObject({
    name: categoryName.optional(),
    slug: categorySlug.optional(),
    description: optionalText(2000, 'Description'),
    icon: categoryIcon,
    sortOrder: z.coerce.number().int().min(0).max(100000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to update');

const jobCategoryStatusBody = z.strictObject({
  isActive: z.boolean({ error: 'isActive must be a boolean' }),
});

// --- Jobs ---

const JOB_TYPES = ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'TEMPORARY', 'INTERNSHIP'];
const WORKPLACE_TYPES = ['ONSITE', 'REMOTE', 'HYBRID'];
const SALARY_PERIODS = ['HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
const JOB_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'CLOSED', 'REJECTED'];

const MONEY_PATTERN = /^\d{1,10}(\.\d{1,2})?$/;
const salary = z
  .union([z.number(), z.string().trim()])
  .transform((v) => (v === '' ? null : v))
  .refine((v) => v === null || (MONEY_PATTERN.test(String(v)) && Number(v) >= 0), 'Salary must be a non-negative amount (e.g. 12000 or 450.50)')
  .transform((v) => (v === null ? null : Number(v).toFixed(2)))
  .nullable()
  .optional();

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the date format YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), 'Enter a real date');

const optionalPhone = z
  .union([z.literal(''), phone])
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();
const optionalEmail = z
  .union([z.literal(''), email])
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

const pincode = z
  .string()
  .trim()
  .transform((v) => (v === '' ? null : v))
  .refine((v) => v === null || /^[1-9]\d{5}$/.test(v), 'PIN code must be 6 digits')
  .nullable()
  .optional();

const title = z.string({ error: 'Job title is required' }).trim().min(3, 'Job title must be at least 3 characters').max(180, 'Job title is too long');
const description = z
  .string({ error: 'Job description is required' })
  .trim()
  .min(10, 'Describe the job in at least 10 characters')
  .max(10000, 'Description is too long');
const companyName = z.string({ error: 'Company or employer name is required' }).trim().min(2, 'Company name must be at least 2 characters').max(180, 'Company name is too long');

const jobFields = {
  title,
  description,
  categoryId: numericId,
  companyName,
  contactName: optionalText(120, 'Contact name'),
  contactPhone: optionalPhone,
  contactEmail: optionalEmail,
  jobType: z.enum(JOB_TYPES, { error: 'Choose a job type' }),
  workplaceType: z.enum(WORKPLACE_TYPES),
  vacancies: z.coerce.number().int('Vacancies must be a whole number').min(1, 'At least 1 vacancy').max(10000, 'Too many vacancies'),
  minExperienceYears: z.coerce.number().int().min(0).max(50, 'Experience must be 50 years or less').nullable().optional(),
  salaryMin: salary,
  salaryMax: salary,
  salaryPeriod: z.enum(SALARY_PERIODS),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter ISO code (e.g. INR)'),
  address: optionalText(255, 'Address'),
  locality: optionalText(120, 'Locality'),
  city: optionalText(100, 'City'),
  state: optionalText(100, 'State'),
  pincode,
  applicationDeadline: isoDate.nullable().optional(),
};

const salaryRange = (b) => b.salaryMin == null || b.salaryMax == null || Number(b.salaryMax) >= Number(b.salaryMin);
const today = () => new Date().toISOString().slice(0, 10);

const createJobBody = z
  .strictObject({
    ...jobFields,
    workplaceType: jobFields.workplaceType.default('ONSITE'),
    vacancies: jobFields.vacancies.default(1),
    salaryPeriod: jobFields.salaryPeriod.default('MONTHLY'),
    currency: jobFields.currency.default('INR'),
    status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT'),
  })
  .refine((b) => b.contactPhone || b.contactEmail, { message: 'Give a contact phone number or email', path: ['contactPhone'] })
  .refine(salaryRange, { message: 'Maximum salary cannot be less than minimum salary', path: ['salaryMax'] })
  .refine((b) => !b.applicationDeadline || b.applicationDeadline >= today(), {
    message: 'The application deadline cannot be in the past',
    path: ['applicationDeadline'],
  });

const updateJobBody = z
  .strictObject({
    title: title.optional(),
    description: description.optional(),
    categoryId: numericId.optional(),
    companyName: companyName.optional(),
    contactName: jobFields.contactName,
    contactPhone: jobFields.contactPhone,
    contactEmail: jobFields.contactEmail,
    jobType: jobFields.jobType.optional(),
    workplaceType: jobFields.workplaceType.optional(),
    vacancies: jobFields.vacancies.optional(),
    minExperienceYears: jobFields.minExperienceYears,
    salaryMin: jobFields.salaryMin,
    salaryMax: jobFields.salaryMax,
    salaryPeriod: jobFields.salaryPeriod.optional(),
    currency: jobFields.currency.optional(),
    address: jobFields.address,
    locality: jobFields.locality,
    city: jobFields.city,
    state: jobFields.state,
    pincode: jobFields.pincode,
    applicationDeadline: jobFields.applicationDeadline,
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to update')
  .refine(salaryRange, { message: 'Maximum salary cannot be less than minimum salary', path: ['salaryMax'] });

const jobListQuery = z.strictObject({
  q: searchText,
  categoryId: numericId.optional(),
  status: z.enum(JOB_STATUSES).optional(),
  jobType: z.enum(JOB_TYPES).optional(),
  city: searchText,
  source: z.enum(['ADMIN', 'EMPLOYER', 'USER']).optional(),
  sort: z.enum(['newest', 'oldest', 'deadline', 'title_asc']).default('newest'),
  ...pagination,
});

const jobPublicIdParams = z.strictObject({ publicId });

const APPLICATION_STATUSES = ['APPLIED', 'SHORTLISTED', 'INTERVIEW', 'SELECTED', 'REJECTED', 'WITHDRAWN'];

/** GET /admin/job-applications: dates are India-time calendar days, both inclusive. */
const allApplicationsQuery = z
  .strictObject({
    q: searchText,
    status: z.enum(APPLICATION_STATUSES).optional(),
    jobPublicId: publicId.optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    ...pagination,
  })
  .refine((v) => !v.from || !v.to || v.to >= v.from, { message: "'To' date cannot be before 'From' date", path: ['to'] });

const jobStatusBody = z.strictObject({
  status: z.enum(['PUBLISHED', 'CLOSED', 'DRAFT', 'REJECTED'], { error: 'Choose PUBLISHED, CLOSED, DRAFT or REJECTED' }),
  reason: z.string().trim().min(3, 'Reason must be at least 3 characters').max(500, 'Reason is too long').optional(),
});

module.exports = {
  // building blocks reused by the app Local Jobs validators (jobs.validators.js)
  numericId,
  searchText,
  optionalBoolQuery,
  optionalText,
  isoDate,
  jobFields,
  salaryRange,
  today,
  updateJobBody,
  JOB_CATEGORY_ICONS,
  JOB_TYPES,
  WORKPLACE_TYPES,
  SALARY_PERIODS,
  JOB_STATUSES,
  jobCategoryListQuery,
  jobCategoryIdParams,
  createJobCategoryBody,
  updateJobCategoryBody,
  jobCategoryStatusBody,
  jobListQuery,
  jobPublicIdParams,
  allApplicationsQuery,
  createJobBody,
  jobStatusBody,
};
