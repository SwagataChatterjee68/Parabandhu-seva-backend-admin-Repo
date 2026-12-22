import { JOB_STATUSES, JOB_TYPES, SALARY_PERIOD_LABELS } from "@/constants/jobs";

export const DEFAULT_PAGE_SIZE = 20;
const SORTS = ["newest", "oldest", "deadline", "title_asc"];

/** Reads the jobs list filters from the URL (unknown values fall back to defaults). */
export function readJobFilters(searchParams) {
  const page = Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1);
  const pageSize = Math.min(
    100,
    Math.max(1, Number.parseInt(searchParams.get("pageSize") || String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE)
  );
  const pick = (key, allowed) => {
    const v = searchParams.get(key) || "";
    return allowed.includes(v) ? v : "";
  };
  const categoryId = searchParams.get("categoryId") || "";
  return {
    q: searchParams.get("q") || "",
    city: searchParams.get("city") || "",
    categoryId: /^\d+$/.test(categoryId) ? categoryId : "",
    status: pick("status", JOB_STATUSES),
    jobType: pick("jobType", JOB_TYPES),
    source: pick("source", ["ADMIN", "USER", "EMPLOYER"]),
    sort: pick("sort", SORTS) || "newest",
    page,
    pageSize,
  };
}

/** Filters that narrow the search (status is a tab and is handled separately). */
export function toJobListQuery(filters) {
  const query = { page: filters.page, pageSize: filters.pageSize, sort: filters.sort };
  if (filters.q.trim()) query.q = filters.q.trim();
  if (filters.city.trim()) query.city = filters.city.trim();
  for (const key of ["categoryId", "status", "jobType", "source"]) {
    if (filters[key]) query[key] = filters[key];
  }
  return query;
}

export function hasJobFilters(filters) {
  return Boolean(filters.q.trim() || filters.city.trim() || filters.categoryId || filters.jobType || filters.source);
}

export const CLEARED_JOB_FILTERS = { q: "", city: "", categoryId: "", jobType: "", source: "" };

const inr = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString("en-IN", { maximumFractionDigits: n % 1 === 0 ? 0 : 2 });
};

/** "₹9,000 – ₹12,000 per month", "From ₹9,000 per month", or "Not disclosed". */
export function formatSalary({ salaryMin, salaryMax, salaryPeriod, currency = "INR" }) {
  if (salaryMin == null && salaryMax == null) return "Not disclosed";
  const sym = currency === "INR" ? "₹" : `${currency} `;
  const period = SALARY_PERIOD_LABELS[salaryPeriod] ? ` ${SALARY_PERIOD_LABELS[salaryPeriod]}` : "";
  if (salaryMin != null && salaryMax != null) {
    if (Number(salaryMin) === Number(salaryMax)) return `${sym}${inr(salaryMin)}${period}`;
    return `${sym}${inr(salaryMin)} – ${sym}${inr(salaryMax)}${period}`;
  }
  if (salaryMin != null) return `From ${sym}${inr(salaryMin)}${period}`;
  return `Up to ${sym}${inr(salaryMax)}${period}`;
}

/** "Salt Lake, Kolkata" from the job's locality / city / state. */
export function formatJobLocation(job) {
  const parts = [job.locality, job.city].filter(Boolean);
  if (parts.length === 0 && job.state) parts.push(job.state);
  return parts.length ? parts.join(", ") : "—";
}

export function formatDate(value) {
  if (!value) return "—";
  // Calendar dates ("2026-12-31") are shown as is, without a time-zone shift.
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/** True when a calendar date (YYYY-MM-DD) is before today (local time). */
export function isPastDate(value) {
  if (!value) return false;
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return value < today;
}
