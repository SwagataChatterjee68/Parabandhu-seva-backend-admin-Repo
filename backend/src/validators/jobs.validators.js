// Validation for the mobile app Local Jobs API (/api/jobs).
const { z, publicId, pagination } = require('./common');
const {
  numericId,
  searchText,
  optionalText,
  jobFields,
  salaryRange,
  today,
  updateJobBody,
  JOB_TYPES,
  WORKPLACE_TYPES,
} = require('./adminJob.validators');

const APPLICATION_STATUSES = ['APPLIED', 'SHORTLISTED', 'INTERVIEW', 'SELECTED', 'REJECTED', 'WITHDRAWN'];
/** Statuses a job poster can give an application. */
const POSTER_APPLICATION_STATUSES = ['SHORTLISTED', 'INTERVIEW', 'SELECTED', 'REJECTED'];
const POSTED_JOB_STATUSES = ['PENDING_APPROVAL', 'PUBLISHED', 'CLOSED', 'REJECTED'];

const emptyQuery = z.strictObject({});
const emptyBody = z.strictObject({}).optional();

const slugText = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid category slug')
  .max(140)
  .optional();

const pincodeQuery = z
  .string()
  .trim()
  .regex(/^[1-9]\d{5}$/, 'PIN code must be 6 digits')
  .optional();

const httpsUrl = z
  .string()
  .trim()
  .max(500, 'Link is too long')
  .refine((v) => /^https?:\/\/[^\s]+$/i.test(v), 'Enter a valid link starting with http:// or https://');

// --- Public browsing ---

const jobCategoriesQuery = z.strictObject({
  /** "Popular job categories" on the home screen: e.g. limit=8. Omit for "See all". */
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const jobListQuery = z.strictObject({
  q: searchText, // job title, company or keyword
  categoryId: numericId.optional(),
  category: slugText, // category slug, e.g. sales-retail
  city: searchText,
  pincode: pincodeQuery,
  jobType: z.enum(JOB_TYPES).optional(),
  workplaceType: z.enum(WORKPLACE_TYPES).optional(),
  minSalary: z.coerce.number().min(0).max(9999999999).optional(),
  sort: z.enum(['newest', 'salary_high', 'deadline']).default('newest'),
  ...pagination,
});

const jobParams = z.strictObject({ publicId });
const applicationParams = z.strictObject({ applicationId: numericId });
const postedApplicationParams = z.strictObject({ publicId, applicationId: numericId });

// --- Job seeker ---

const applyBody = z
  .strictObject({
    coverLetter: optionalText(2000, 'Message'),
    resumeUrl: httpsUrl.nullable().optional(),
  })
  .optional()
  .transform((b) => b ?? {});

const myApplicationsQuery = z.strictObject({
  status: z.enum(APPLICATION_STATUSES).optional(),
  ...pagination,
});

const savedJobsQuery = z.strictObject({ ...pagination });

// --- Job alerts ---

const alertFields = {
  categoryId: numericId.nullable().optional(),
  keyword: optionalText(100, 'Keyword'),
  city: optionalText(100, 'City'),
  jobType: z.enum(JOB_TYPES).nullable().optional(),
};

const hasCriterion = (b) => Boolean(b.categoryId || b.keyword || b.city || b.jobType);

const createAlertBody = z
  .strictObject({ ...alertFields, isActive: z.boolean().default(true) })
  .refine(hasCriterion, { message: 'Choose at least one of category, keyword, city or job type', path: ['categoryId'] });

const updateAlertBody = z
  .strictObject({ ...alertFields, isActive: z.boolean().optional() })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to update');

const alertParams = z.strictObject({ alertId: publicId });

// --- Posting a job from the app ---

const postJobBody = z
  .strictObject({
    ...jobFields,
    companyName: jobFields.companyName.optional(), // default: the employer profile's company name
    workplaceType: jobFields.workplaceType.default('ONSITE'),
    vacancies: jobFields.vacancies.default(1),
    salaryPeriod: jobFields.salaryPeriod.default('MONTHLY'),
    currency: jobFields.currency.default('INR'),
  })
  .refine((b) => b.contactPhone || b.contactEmail, { message: 'Give a contact phone number or email', path: ['contactPhone'] })
  .refine(salaryRange, { message: 'Maximum salary cannot be less than minimum salary', path: ['salaryMax'] })
  .refine((b) => !b.applicationDeadline || b.applicationDeadline >= today(), {
    message: 'The application deadline cannot be in the past',
    path: ['applicationDeadline'],
  });

const updatePostedJobBody = updateJobBody.refine(
  (b) => !b.applicationDeadline || b.applicationDeadline >= today(),
  { message: 'The application deadline cannot be in the past', path: ['applicationDeadline'] }
);

const postedJobsQuery = z.strictObject({
  status: z.enum(POSTED_JOB_STATUSES).optional(),
  ...pagination,
});

const postedApplicationsQuery = z.strictObject({
  status: z.enum(APPLICATION_STATUSES).optional(),
  ...pagination,
});

const posterApplicationStatusBody = z.strictObject({
  status: z.enum(POSTER_APPLICATION_STATUSES, { error: `Choose ${POSTER_APPLICATION_STATUSES.join(', ')}` }),
});

// --- Notifications ---

const notificationsQuery = z.strictObject({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  ...pagination,
});
const notificationParams = z.strictObject({ notificationId: numericId });

module.exports = {
  APPLICATION_STATUSES,
  POSTER_APPLICATION_STATUSES,
  POSTED_JOB_STATUSES,
  emptyQuery,
  emptyBody,
  jobCategoriesQuery,
  jobListQuery,
  jobParams,
  applicationParams,
  postedApplicationParams,
  applyBody,
  myApplicationsQuery,
  savedJobsQuery,
  createAlertBody,
  updateAlertBody,
  alertParams,
  postJobBody,
  updatePostedJobBody,
  postedJobsQuery,
  postedApplicationsQuery,
  posterApplicationStatusBody,
  notificationsQuery,
  notificationParams,
};
