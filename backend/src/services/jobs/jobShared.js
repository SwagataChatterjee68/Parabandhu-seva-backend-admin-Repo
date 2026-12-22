// Shared helpers for the app Local Jobs services (/api/jobs).
const ApiError = require('../../utils/ApiError');

const JOB_TYPE = 'JOB'; // categories.category_type for job categories

const money = (v) => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object' && typeof v.toFixed === 'function') return v.toFixed(2);
  const n = Number(v);
  return Number.isNaN(n) ? null : n.toFixed(2);
};

/** DATE column -> "YYYY-MM-DD" (calendar date, no time zone shift). */
const dateOnly = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const todayUtc = () => new Date().toISOString().slice(0, 10);
/** Today as a DATE value (midnight UTC), for comparisons with DATE columns. */
const todayDate = () => new Date(`${todayUtc()}T00:00:00.000Z`);
const toDate = (v) => (v ? new Date(`${v}T00:00:00.000Z`) : null);

const deadlinePassed = (job) => {
  const d = dateOnly(job.applicationDeadline);
  return Boolean(d && d < todayUtc());
};

/** A job the app can show: PUBLISHED and the deadline (if any) not passed. */
const openJobWhere = () => ({
  status: 'PUBLISHED',
  OR: [{ applicationDeadline: null }, { applicationDeadline: { gte: todayDate() } }],
});

const CATEGORY_SELECT = { id: true, name: true, slug: true, icon: true, isActive: true };

const PUBLIC_INCLUDE = { category: { select: CATEGORY_SELECT } };

const categoryDto = (c) => (c ? { id: Number(c.id), name: c.name, slug: c.slug, icon: c.icon ?? null } : null);

const excerpt = (text, max = 160) => {
  if (!text) return '';
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

/** Job as the app shows it in lists (no contact details, short description). */
const toJobCardDto = (row) => ({
  publicId: row.publicId,
  title: row.title,
  companyName: row.companyName ?? row.employer?.companyName ?? null,
  category: categoryDto(row.category),
  jobType: row.jobType,
  workplaceType: row.workplaceType,
  vacancies: row.vacancies,
  minExperienceYears: row.minExperienceYears ?? null,
  salaryMin: money(row.salaryMin),
  salaryMax: money(row.salaryMax),
  salaryPeriod: row.salaryPeriod,
  currency: row.currency,
  locality: row.locality ?? null,
  city: row.city ?? null,
  state: row.state ?? null,
  pincode: row.pincode ?? null,
  applicationDeadline: dateOnly(row.applicationDeadline),
  publishedAt: row.publishedAt ?? null,
  descriptionPreview: excerpt(row.description),
});

/** Full job for the job details screen. Contact details are NOT included (see contactDto). */
const toJobDetailDto = (row) => {
  const { descriptionPreview, ...card } = toJobCardDto(row);
  return {
    ...card,
    description: row.description,
    address: row.address ?? null,
    acceptingApplications: row.status === 'PUBLISHED' && !deadlinePassed(row),
  };
};

/** Employer contact: only given to someone who has applied, and to the poster. */
const contactDto = (row) => ({
  companyName: row.companyName ?? row.employer?.companyName ?? null,
  contactName: row.contactName ?? null,
  contactPhone: row.contactPhone ?? null,
  contactEmail: row.contactEmail ?? null,
});

const JOB_NOT_FOUND = () => new ApiError(404, 'Job not found', undefined, 'JOB_NOT_FOUND');

const fieldError = (status, message, field, code) => new ApiError(status, message, [{ field, message }], code);

const pageArgs = ({ page = 1, pageSize = 20 }) => ({ skip: (page - 1) * pageSize, take: pageSize });

module.exports = {
  JOB_TYPE,
  money,
  dateOnly,
  todayUtc,
  todayDate,
  toDate,
  deadlinePassed,
  openJobWhere,
  CATEGORY_SELECT,
  PUBLIC_INCLUDE,
  categoryDto,
  excerpt,
  toJobCardDto,
  toJobDetailDto,
  contactDto,
  JOB_NOT_FOUND,
  fieldError,
  pageArgs,
};
