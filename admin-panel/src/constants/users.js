/**
 * Values used by the Users and Role Requests pages (Phase 5 Stage E).
 * Every value mirrors the existing database schema (database/schema.sql):
 *   users.status ENUM, the seeded `roles` rows and the *_profiles
 *   verification_status ENUMs. Nothing here is invented.
 */

/** users.status values. */
export const USER_STATUSES = ["ACTIVE", "PENDING", "SUSPENDED", "DELETED"];

/** Application roles seeded in the `roles` table (role_key -> display_name). */
export const APP_ROLES = [
  { key: "CUSTOMER", label: "Customer" },
  { key: "SERVICE_PROVIDER", label: "Service Provider" },
  { key: "SELLER", label: "Seller" },
  { key: "JOB_SEEKER", label: "Job Seeker" },
  { key: "EMPLOYER", label: "Employer" },
  { key: "DOCTOR", label: "Doctor" },
  { key: "ADVOCATE", label: "Advocate" },
  { key: "RIDER", label: "Rider" },
  { key: "RESTAURANT_OWNER", label: "Restaurant Owner" },
];

/** Roles that need admin approval (backend constants/rolePolicy.js PROFILE_ROLES). */
export const APPROVAL_ROLE_KEYS = ["SERVICE_PROVIDER", "SELLER", "EMPLOYER", "DOCTOR", "ADVOCATE", "RIDER"];
export const APPROVAL_ROLES = APP_ROLES.filter((role) => APPROVAL_ROLE_KEYS.includes(role.key));

const ROLE_LABELS = Object.fromEntries(APP_ROLES.map((role) => [role.key, role.label]));

/** "JOB_SEEKER" -> "Job Seeker" (unknown keys are prettified, never hidden). */
export function roleLabel(key) {
  if (ROLE_LABELS[key]) return ROLE_LABELS[key];
  const text = String(key ?? "").replace(/_/g, " ").toLowerCase();
  return text.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Status tabs on the Role Requests page ("ALL" is a filter, not a status). */
export const ROLE_REQUEST_TABS = [
  { value: "ALL", label: "All" },
  { value: "PENDING", label: "Pending" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
  { value: "SUSPENDED", label: "Suspended" },
];
export const DEFAULT_ROLE_REQUEST_TAB = "PENDING";

/** Page sizes offered in list footers (the backend allows 1-100). */
export const PAGE_SIZES = [10, 20, 50];
export const DEFAULT_PAGE_SIZE = 20;

/** Delay before a typed search is sent to the server. */
export const SEARCH_DEBOUNCE_MS = 350;

/** Max length of search text and notes (backend validators). */
export const MAX_SEARCH_LENGTH = 100;
export const MAX_NOTE_LENGTH = 500;

/**
 * The role-request decisions. The backend decides which are allowed
 * (`allowedDecisions` in the details response); this only holds UI copy.
 */
export const DECISIONS = {
  APPROVE: {
    label: "Approve",
    title: "Approve this role request?",
    description: "The user gets this role immediately and can start using it in the app.",
    noteLabel: "Note (optional)",
    confirm: "Approve request",
    variant: "default",
    success: "Role request approved",
  },
  REJECT: {
    label: "Reject",
    title: "Reject this role request?",
    description: "The user will not get this role. They can submit a new request with updated details.",
    noteLabel: "Reason for rejection (optional)",
    confirm: "Reject request",
    variant: "destructive",
    success: "Role request rejected",
  },
  SUSPEND: {
    label: "Suspend role",
    title: "Suspend this role?",
    description: "The user loses this role straight away. You can approve it again later.",
    noteLabel: "Reason for suspension (optional)",
    confirm: "Suspend role",
    variant: "destructive",
    success: "Role suspended",
  },
};
