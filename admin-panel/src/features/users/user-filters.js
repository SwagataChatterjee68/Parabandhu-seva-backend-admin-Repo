/**
 * Pure helpers for the Users and Role Requests lists: read filters from the
 * URL safely (unknown values are ignored, never sent) and map them to API
 * query parameters.
 */
import {
  APPROVAL_ROLE_KEYS,
  APP_ROLES,
  DEFAULT_PAGE_SIZE,
  DEFAULT_ROLE_REQUEST_TAB,
  MAX_SEARCH_LENGTH,
  PAGE_SIZES,
  ROLE_REQUEST_TABS,
  USER_STATUSES,
} from "@/constants/users";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ROLE_KEYS = APP_ROLES.map((role) => role.key);

/** True for a real calendar date "YYYY-MM-DD" (not 2026-02-30). */
export function isCalendarDate(value) {
  if (!DATE_PATTERN.test(value ?? "")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function readPage(params) {
  const page = Number.parseInt(params.get("page") ?? "", 10);
  return Number.isInteger(page) && page >= 1 && page <= 100000 ? page : 1;
}

function readPageSize(params) {
  const size = Number.parseInt(params.get("pageSize") ?? "", 10);
  return PAGE_SIZES.includes(size) ? size : DEFAULT_PAGE_SIZE;
}

function readSearch(params) {
  return (params.get("q") ?? "").trim().slice(0, MAX_SEARCH_LENGTH);
}

const oneOf = (value, allowed) => (allowed.includes(value) ? value : "");

/**
 * Users list filters from the URL.
 * `role` (not roleKey) is used in the URL so the sidebar shortcuts
 * "/dashboard/users?role=CUSTOMER" keep working.
 * @param {URLSearchParams} params
 */
export function readUserFilters(params) {
  const from = isCalendarDate(params.get("from")) ? params.get("from") : "";
  let to = isCalendarDate(params.get("to")) ? params.get("to") : "";
  if (from && to && from > to) to = "";
  return {
    q: readSearch(params),
    status: oneOf(params.get("status") ?? "", USER_STATUSES),
    role: oneOf((params.get("role") ?? "").toUpperCase(), ROLE_KEYS),
    from,
    to,
    // Registration-date order; "newest" is the default and is left out of the URL.
    sort: params.get("sort") === "oldest" ? "oldest" : "newest",
    page: readPage(params),
    pageSize: readPageSize(params),
  };
}

/** Users filters -> GET /api/admin/users query (empty values are dropped by the client). */
export function toUserListQuery(filters) {
  return {
    q: filters.q || undefined,
    status: filters.status || undefined,
    roleKey: filters.role || undefined,
    registeredFrom: filters.from || undefined,
    registeredTo: filters.to || undefined,
    sort: filters.sort === "oldest" ? "oldest" : undefined,
    page: filters.page,
    pageSize: filters.pageSize,
  };
}

/** True when any filter other than paging is applied. */
export function hasUserFilters(filters) {
  return Boolean(filters.q || filters.status || filters.role || filters.from || filters.to);
}

const TAB_VALUES = ROLE_REQUEST_TABS.map((tab) => tab.value);

/**
 * Role-request list filters from the URL. `status` defaults to PENDING, the
 * review queue, exactly like the backend.
 * @param {URLSearchParams} params
 */
export function readRoleRequestFilters(params) {
  const status = (params.get("status") ?? "").toUpperCase();
  return {
    q: readSearch(params),
    status: TAB_VALUES.includes(status) ? status : DEFAULT_ROLE_REQUEST_TAB,
    role: oneOf((params.get("role") ?? "").toUpperCase(), APPROVAL_ROLE_KEYS),
    page: readPage(params),
    pageSize: readPageSize(params),
  };
}

/** Role-request filters -> GET /api/admin/role-requests query. */
export function toRoleRequestListQuery(filters) {
  return {
    status: filters.status,
    roleKey: filters.role || undefined,
    q: filters.q || undefined,
    page: filters.page,
    pageSize: filters.pageSize,
  };
}

const dateFormatter = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const dateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** ISO timestamp -> "7 Dec 2026" ("—" when missing). */
export function formatDate(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
}

/** ISO timestamp -> "7 Dec 2026, 3:45 pm" ("—" when missing). */
export function formatDateTime(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : dateTimeFormatter.format(date);
}

/** "Asha Roy" -> "AR" */
export function initials(name) {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts.at(-1)[0] : "")).toUpperCase();
}

/** A message for an API error, using the backend's safe message. */
export function errorMessage(error, fallback = "Something went wrong. Please try again.") {
  return error?.message || fallback;
}
