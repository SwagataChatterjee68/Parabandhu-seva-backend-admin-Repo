export const DEFAULT_PAGE_SIZE = 20;

export function readServiceFilters(searchParams) {
  const page = Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1);
  const pageSize = Math.min(
    100,
    Math.max(1, Number.parseInt(searchParams.get("pageSize") || String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE)
  );
  const q = searchParams.get("q") || "";
  const categoryId = searchParams.get("categoryId") || "";
  const status = searchParams.get("status") || "";
  const isPublished = searchParams.get("isPublished") || "";
  const sort = searchParams.get("sort") || "newest";
  return { q, categoryId, status, isPublished, sort, page, pageSize };
}

export function toServiceListQuery(filters) {
  const query = { page: filters.page, pageSize: filters.pageSize, sort: filters.sort || "newest" };
  if (filters.q.trim()) query.q = filters.q.trim();
  if (filters.categoryId) query.categoryId = filters.categoryId;
  if (filters.status) query.status = filters.status;
  if (filters.isPublished === "true" || filters.isPublished === "false") query.isPublished = filters.isPublished;
  return query;
}

export function hasServiceFilters(filters) {
  return Boolean(filters.q.trim() || filters.categoryId || filters.status || filters.isPublished);
}

export function formatServicePrice(price, currency = "INR", pricingType = "QUOTE") {
  if (pricingType === "FREE") return "Free";
  if (price === null || price === undefined || price === "") {
    return pricingType === "QUOTE" ? "Quote" : "—";
  }
  return `${currency} ${price}`;
}

export function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

