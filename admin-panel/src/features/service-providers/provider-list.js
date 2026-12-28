/** Page text and URL filters of the Service Providers page. Plain module (no React). */
export const PAGE_TITLE = "Service Providers";
export const PAGE_DESCRIPTION = "Every provider with rating, finished jobs, cancellations and complaints.";
export const PAGE_HREF = "/dashboard/providers";

export const PAGE_SIZES = [10, 20, 50];

export const STATUS_OPTIONS = [
  { value: "", label: "All" },
  { value: "PENDING", label: "Pending" },
  { value: "APPROVED", label: "Approved" },
  { value: "SUSPENDED", label: "Suspended" },
  { value: "REJECTED", label: "Rejected" },
];

export const SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "rating", label: "Best rating" },
  { value: "completed", label: "Most jobs completed" },
  { value: "complaints", label: "Most complaints" },
  { value: "cancelled", label: "Most cancelled" },
];

const oneOf = (options, value, fallback) => (options.some((o) => o.value === value) ? value : fallback);

/** Unknown values fall back to the defaults. */
export function readProviderFilters(searchParams) {
  const pageSize = Number(searchParams.get("pageSize"));
  return {
    q: (searchParams.get("q") || "").trim().slice(0, 100),
    status: oneOf(STATUS_OPTIONS, searchParams.get("status"), ""),
    sort: oneOf(SORT_OPTIONS, searchParams.get("sort"), "newest"),
    page: Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1),
    pageSize: PAGE_SIZES.includes(pageSize) ? pageSize : 20,
  };
}

/** URL filters -> API query; empty filters are left out. */
export const toProviderQuery = ({ q, status, ...rest }) => ({ ...rest, ...(q ? { q } : {}), ...(status ? { status } : {}) });
