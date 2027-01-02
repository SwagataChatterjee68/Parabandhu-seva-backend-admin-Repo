/** Page titles, links, labels and small helpers of the Legal Services pages. */

const ROOT = "/dashboard/legal";

export const LEGAL_PAGES = {
  overview: { title: "Legal Overview", href: ROOT, description: "Advocate applications, appointments and complaints at a glance." },
  advocates: { title: "Advocates", href: `${ROOT}/advocates`, description: "Check applications and manage approved advocates." },
  practiceAreas: { title: "Practice Areas", href: `${ROOT}/practice-areas`, description: "The fields of law that advocates can choose." },
  appointments: { title: "Legal Appointments", href: `${ROOT}/appointments`, description: "Who, when and status only. What the client wrote to the advocate is private." },
  complaints: { title: "Legal Complaints", href: `${ROOT}/complaints`, description: "Complaints of clients about an appointment or a case." },
  settings: { title: "Legal Settings", href: `${ROOT}/settings`, description: "Switches, legal opinion, upload conditions, limits and terms." },
};

const under = (page) => (value) => `${LEGAL_PAGES[page].href}/${encodeURIComponent(value)}`;
export const advocateHref = under("advocates");
export const appointmentHref = under("appointments");
export const complaintHref = under("complaints");

const options = (labels, all) => [{ value: "", label: all }, ...Object.entries(labels).map(([value, label]) => ({ value, label }))];

export const APPOINTMENT_STATUSES = { PENDING: "Waiting for answer", CONFIRMED: "Confirmed", COMPLETED: "Completed", CANCELLED: "Cancelled", NO_SHOW: "Missed" };
export const APPOINTMENT_TONES = { PENDING: "warning", CONFIRMED: "info", COMPLETED: "success", CANCELLED: "danger", NO_SHOW: "neutral" };
export const APPOINTMENT_STATUS_OPTIONS = options(APPOINTMENT_STATUSES, "All statuses");
export const APPOINTMENT_VIEWS = [
  { value: "ALL", label: "All" },
  { value: "UPCOMING", label: "Upcoming" },
  { value: "HISTORY", label: "History" },
];
export const CONSULTATION_TYPES = { IN_PERSON: "In person", ONLINE: "Online", PHONE: "Phone" };
export const ACTORS = { CLIENT: "Client", ADVOCATE: "Advocate", ADMIN: "Admin", SYSTEM: "System" };
export const APPOINTMENT_EVENTS = {
  CREATED: "Requested",
  CONFIRMED: "Confirmed",
  REJECTED: "Not accepted",
  CANCELLED: "Cancelled",
  COMPLETED: "Completed",
  NO_SHOW: "Marked as missed",
  DETAILS_UPDATED: "Meeting details changed",
  RESCHEDULE_REQUESTED: "Another time requested",
  RESCHEDULE_WITHDRAWN: "Request for another time withdrawn",
  RESCHEDULE_REJECTED: "Other time not accepted",
  RESCHEDULED: "Moved to another time",
};

export const COMPLAINT_STATUSES = { OPEN: "Open", IN_REVIEW: "In review", RESOLVED: "Resolved", REJECTED: "Rejected" };
export const COMPLAINT_TONES = { OPEN: "warning", IN_REVIEW: "info", RESOLVED: "success", REJECTED: "neutral" };
export const COMPLAINT_TABS = [{ value: "", label: "All" }, ...options(COMPLAINT_STATUSES, "All").slice(1)];
export const COMPLAINT_CATEGORIES = { NO_SHOW: "Did not join", CONDUCT: "Conduct", FEE: "Fee", PRIVACY: "Privacy", FALSE_PROFILE: "False profile", OTHER: "Other" };
export const COMPLAINT_CATEGORY_OPTIONS = options(COMPLAINT_CATEGORIES, "All categories");
export const CASE_STATUSES = { PROPOSED: "Proposed", ACTIVE: "Active", ON_HOLD: "On hold", CLOSED: "Closed", DECLINED: "Declined", WITHDRAWN: "Withdrawn" };

/** Items of the approval checklist (`missingForApproval`). Documents have their own label. */
export const APPROVAL_ITEMS = {
  FULL_NAME: "Full name",
  BAR_REGISTRATION_NO: "Bar registration number",
  STATE_BAR_COUNCIL: "State Bar Council",
  ENROLLED_ON: "Enrolment date",
  PRACTICE_AREAS: "At least one practice area",
  CITY: "City",
  DISTRICT: "District",
  STATE: "State",
  CONSULTATION_TYPE: "At least one consultation type",
  OFFICE_ADDRESS: "Office address",
  BAR_COUNCIL_CHECK: "Checked with the State Bar Council",
};
export const DOCUMENT_LABELS = {
  BAR_COUNCIL_ID: "Bar Council enrolment certificate or ID",
  ID_PROOF: "Government-issued identity proof",
  CERTIFICATE_OF_PRACTICE: "Certificate of Practice",
};
export const approvalItemLabel = (code) => APPROVAL_ITEMS[code] ?? (DOCUMENT_LABELS[code] ? `${DOCUMENT_LABELS[code]} (approved)` : code);

/** Why a switch cannot be opened (`gates.*.missing`). */
export const GATE_ITEMS = {
  SERVER_LOCK: "The server setting LEGAL_PUBLIC_ACCESS_ALLOWED is not switched on",
  LEGAL_OPINION: "No written legal opinion is recorded",
  OPINION_OUTCOME: "The legal opinion does not allow it",
  OPINION_FEATURE: "The legal opinion does not cover this feature",
  OPINION_TOPICS: "The legal opinion does not cover topics C1, C2, C3 and C5",
  OPINION_DATE: "The date of the legal opinion is in the future",
  APPROVED_TERMS: "The terms version is still “draft”",
  SCANNER: "The malware scanner is not set up on the server",
  FILE_STORAGE: "The private file storage is not set up on the server",
  ENCRYPTION_KEY: "The encryption key is not set up on the server",
  KEY_FINGERPRINT: "The encryption key on the server is not recorded here, or it does not match",
  KEY_BACKUPS_CHECKED: "The key backups are not confirmed",
  FILE_BACKUP_WORKING: "The file backup is not confirmed",
  RETENTION_AND_NOTICE_APPROVED: "The retention rules and privacy notice are not confirmed",
  SCANNER_TEST: "The malware scanner did not pass its test",
};
export const gateItemLabel = (code) => GATE_ITEMS[code] ?? code;

const CODE = /^L[ACP][A-HJ-NP-Z2-9]{8}$/;
/**
 * A code typed into a search box. The backend finds complete codes only.
 * @param {string} text
 * @param {"LA" | "LP"} prefix
 * @returns {{ code: string, incomplete: boolean }}
 */
export function readCode(text, prefix) {
  const code = String(text ?? "").trim().toUpperCase();
  return { code, incomplete: code !== "" && !(CODE.test(code) && code.startsWith(prefix)) };
}

const indiaFormatter = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
/** Appointment times are India times, whatever the time zone of the admin's computer is. */
export const formatIndiaTime = (iso) => (iso ? indiaFormatter.format(new Date(iso)) : "—");

export const readPaging = (params) => {
  const whole = (name, fallback, max) => {
    const n = Number(params.get(name));
    return Number.isInteger(n) && n >= 1 && n <= max ? n : fallback;
  };
  return { page: whole("page", 1, 1_000_000), pageSize: whole("pageSize", 20, 100) };
};
/** The value when it is one of the keys, otherwise "". */
export const oneOfKeys = (value, labels) => (Object.hasOwn(labels, value ?? "") ? value : "");
