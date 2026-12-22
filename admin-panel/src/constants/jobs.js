// Local Jobs values. They mirror the backend validators (adminJob.validators.js).

export const JOB_TYPES = ["FULL_TIME", "PART_TIME", "CONTRACT", "TEMPORARY", "INTERNSHIP"];
export const JOB_TYPE_LABELS = {
  FULL_TIME: "Full time",
  PART_TIME: "Part time",
  CONTRACT: "Contract",
  TEMPORARY: "Temporary",
  INTERNSHIP: "Internship",
};

export const WORKPLACE_TYPES = ["ONSITE", "REMOTE", "HYBRID"];
export const WORKPLACE_LABELS = { ONSITE: "On site", REMOTE: "Remote", HYBRID: "Hybrid" };

export const SALARY_PERIODS = ["HOURLY", "DAILY", "WEEKLY", "MONTHLY", "YEARLY"];
export const SALARY_PERIOD_LABELS = {
  HOURLY: "per hour",
  DAILY: "per day",
  WEEKLY: "per week",
  MONTHLY: "per month",
  YEARLY: "per year",
};

export const JOB_STATUSES = ["DRAFT", "PENDING_APPROVAL", "PUBLISHED", "CLOSED", "REJECTED"];

/** Status tabs on the jobs list (counts come from the API's statusCounts). */
export const JOB_STATUS_TABS = [
  { value: "", label: "All" },
  { value: "PUBLISHED", label: "Published" },
  { value: "PENDING_APPROVAL", label: "Pending approval" },
  { value: "DRAFT", label: "Drafts" },
  { value: "CLOSED", label: "Closed" },
  { value: "REJECTED", label: "Rejected" },
];

export const JOB_SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "deadline", label: "Deadline soonest" },
  { value: "title_asc", label: "Title (A–Z)" },
];

export const JOB_SOURCE_OPTIONS = [
  { value: "", label: "Posted by anyone" },
  { value: "ADMIN", label: "Posted by admin" },
  { value: "EMPLOYER", label: "Posted by employers" },
];

/** Badge text for a job's source (ADMIN / USER / EMPLOYER). */
export const JOB_SOURCE_LABELS = { ADMIN: "Admin", USER: "From app", EMPLOYER: "Employer" };

/**
 * Icon keys the mobile app can draw for a job category (backend JOB_CATEGORY_ICONS).
 * The first 8 are the app's "Popular job categories".
 */
export const JOB_CATEGORY_ICONS = [
  { value: "reception", label: "Reception / Office" },
  { value: "sales", label: "Sales / Retail" },
  { value: "teaching", label: "Teaching / Tuition" },
  { value: "technical", label: "Technical work" },
  { value: "healthcare", label: "Healthcare" },
  { value: "skilled", label: "Skilled work" },
  { value: "it-computer", label: "IT / Computer" },
  { value: "other", label: "Other" },
  { value: "driver", label: "Driver" },
  { value: "delivery", label: "Delivery" },
  { value: "domestic-help", label: "Domestic help" },
  { value: "cook", label: "Cook" },
  { value: "security", label: "Security" },
  { value: "electrician", label: "Electrician" },
  { value: "plumber", label: "Plumber" },
  { value: "carpenter", label: "Carpenter" },
  { value: "painter", label: "Painter" },
  { value: "mechanic", label: "Mechanic" },
  { value: "office", label: "Office assistant" },
  { value: "data-entry", label: "Data entry" },
  { value: "beautician", label: "Beautician" },
  { value: "tailor", label: "Tailor" },
  { value: "construction", label: "Construction" },
  { value: "cleaning", label: "Cleaning" },
];
export const JOB_CATEGORY_ICON_LABELS = Object.fromEntries(JOB_CATEGORY_ICONS.map((i) => [i.value, i.label]));

export const APPLICATION_STATUS_LABELS = {
  APPLIED: "Applied",
  SHORTLISTED: "Shortlisted",
  INTERVIEW: "Interview",
  SELECTED: "Selected",
  REJECTED: "Not selected",
  WITHDRAWN: "Withdrawn",
};

// --- Government Jobs & Exams notices ---

export const NOTICE_SCOPES = [
  { value: "CENTRAL", label: "Central Govt" },
  { value: "STATE", label: "State Govt" },
];
export const NOTICE_SCOPE_LABELS = { CENTRAL: "Central", STATE: "State" };

export const NOTICE_TYPES = [
  { value: "RECRUITMENT", label: "Recruitment" },
  { value: "ADMIT_CARD", label: "Admit card" },
  { value: "RESULT", label: "Result" },
  { value: "EXAM_DATE", label: "Exam date" },
  { value: "SYLLABUS", label: "Syllabus" },
  { value: "ANSWER_KEY", label: "Answer key" },
  { value: "OTHER", label: "Other" },
];
export const NOTICE_TYPE_LABELS = Object.fromEntries(NOTICE_TYPES.map((t) => [t.value, t.label]));

export const NOTICE_STATUS_TABS = [
  { value: "", label: "All" },
  { value: "PUBLISHED", label: "Published" },
  { value: "DRAFT", label: "Drafts" },
  { value: "ARCHIVED", label: "Archived" },
];

/**
 * Status actions an admin can take from each status. Matches the backend TRANSITIONS.
 * `to` is the status sent to PATCH /admin/jobs/:publicId/status.
 */
export const JOB_STATUS_ACTIONS = {
  DRAFT: [{ to: "PUBLISHED", label: "Publish" }],
  PENDING_APPROVAL: [
    { to: "PUBLISHED", label: "Approve & publish" },
    { to: "REJECTED", label: "Reject" },
  ],
  PUBLISHED: [
    { to: "CLOSED", label: "Close job" },
    { to: "DRAFT", label: "Unpublish" },
  ],
  CLOSED: [{ to: "PUBLISHED", label: "Reopen" }],
  REJECTED: [{ to: "PUBLISHED", label: "Publish" }],
};
