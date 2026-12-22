// Validation for Government Jobs & Exams notices:
//   public  /api/jobs/govt-notices          (mobile app, read only)
//   admin   /api/admin/govt-notices         (jobs.manage)
const { z, publicId, pagination } = require('./common');
const { searchText, optionalText, isoDate } = require('./adminJob.validators');

const NOTICE_SCOPES = ['CENTRAL', 'STATE'];
const NOTICE_TYPES = ['RECRUITMENT', 'ADMIT_CARD', 'RESULT', 'EXAM_DATE', 'SYLLABUS', 'ANSWER_KEY', 'OTHER'];
const NOTICE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'];
/** App tabs: All / Central / WB Govt (STATE) / Exam Updates. */
const NOTICE_TABS = ['ALL', 'CENTRAL', 'STATE', 'EXAM_UPDATES'];
/** Notice types shown under the "Exam Updates" tab. */
const EXAM_UPDATE_TYPES = ['ADMIT_CARD', 'RESULT', 'EXAM_DATE', 'SYLLABUS', 'ANSWER_KEY'];

const optionalUrl = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .max(500, 'Link is too long')
      .refine((v) => /^https?:\/\/[^\s]+$/i.test(v), 'Enter a valid link starting with http:// or https://'),
  ])
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

const optionalDate = z
  .union([z.literal(''), isoDate])
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

// --- Public ---

const publicNoticeListQuery = z.strictObject({
  tab: z.enum(NOTICE_TABS).default('ALL'),
  /** State name for the STATE tab (default West Bengal). */
  state: searchText,
  type: z.enum(NOTICE_TYPES).optional(),
  /** true: only notices whose exam date is today or later, soonest first ("Upcoming Exams"). */
  upcoming: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  q: searchText,
  ...pagination,
});

const noticeParams = z.strictObject({ publicId });

// --- Admin ---

const title = z.string({ error: 'Title is required' }).trim().min(5, 'Title must be at least 5 characters').max(255, 'Title is too long');
const organization = z
  .string({ error: 'Organization is required' })
  .trim()
  .min(2, 'Organization must be at least 2 characters')
  .max(180, 'Organization is too long');

const noticeFields = {
  title,
  organization,
  scope: z.enum(NOTICE_SCOPES, { error: 'Choose CENTRAL or STATE' }),
  stateName: optionalText(100, 'State'),
  noticeType: z.enum(NOTICE_TYPES, { error: 'Choose a notice type' }),
  summary: optionalText(500, 'Summary'),
  details: optionalText(20000, 'Details'),
  vacancies: z.coerce.number().int().min(1).max(10000000).nullable().optional(),
  qualification: optionalText(255, 'Qualification'),
  applicationStartDate: optionalDate,
  lastDate: optionalDate,
  examDate: optionalDate,
  officialUrl: optionalUrl,
  attachmentUrl: optionalUrl,
};

const datesInOrder = (b) => !b.applicationStartDate || !b.lastDate || b.lastDate >= b.applicationStartDate;

const createNoticeBody = z
  .strictObject({
    ...noticeFields,
    noticeType: noticeFields.noticeType.default('RECRUITMENT'),
    status: z.enum(['DRAFT', 'PUBLISHED']).default('DRAFT'),
  })
  .refine((b) => b.scope !== 'STATE' || b.stateName, { message: 'Give the state for a state government notice', path: ['stateName'] })
  .refine(datesInOrder, { message: 'Last date cannot be before the application start date', path: ['lastDate'] });

const updateNoticeBody = z
  .strictObject({
    title: title.optional(),
    organization: organization.optional(),
    scope: noticeFields.scope.optional(),
    stateName: noticeFields.stateName,
    noticeType: noticeFields.noticeType.optional(),
    summary: noticeFields.summary,
    details: noticeFields.details,
    vacancies: noticeFields.vacancies,
    qualification: noticeFields.qualification,
    applicationStartDate: noticeFields.applicationStartDate,
    lastDate: noticeFields.lastDate,
    examDate: noticeFields.examDate,
    officialUrl: noticeFields.officialUrl,
    attachmentUrl: noticeFields.attachmentUrl,
  })
  .refine((b) => Object.keys(b).length > 0, 'Provide at least one field to update')
  .refine(datesInOrder, { message: 'Last date cannot be before the application start date', path: ['lastDate'] });

const adminNoticeListQuery = z.strictObject({
  q: searchText,
  status: z.enum(NOTICE_STATUSES).optional(),
  scope: z.enum(NOTICE_SCOPES).optional(),
  type: z.enum(NOTICE_TYPES).optional(),
  ...pagination,
});

const noticeStatusBody = z.strictObject({
  status: z.enum(NOTICE_STATUSES, { error: 'Choose DRAFT, PUBLISHED or ARCHIVED' }),
});

module.exports = {
  NOTICE_SCOPES,
  NOTICE_TYPES,
  NOTICE_STATUSES,
  NOTICE_TABS,
  EXAM_UPDATE_TYPES,
  publicNoticeListQuery,
  noticeParams,
  createNoticeBody,
  updateNoticeBody,
  adminNoticeListQuery,
  noticeStatusBody,
};
