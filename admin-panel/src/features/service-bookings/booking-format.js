/**
 * Service booking labels, URL filters and formatting (Phase 6.8A).
 * Plain module (no React) so it can be unit tested and used by the pages.
 */

export const PAGE_TITLE = "Service Bookings";
export const PAGE_DESCRIPTION = "Follow every service booking: who booked what, when, at which address, and what happened to it.";
export const PAGE_HREF = "/dashboard/service-bookings";

export const BOOKING_STATUSES = ["REQUESTED", "ACCEPTED", "REJECTED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "DISPUTED"];

/** Backend status -> what admins see. REQUESTED is the pending state. */
export const BOOKING_STATUS_LABELS = {
  REQUESTED: "Pending",
  ACCEPTED: "Accepted",
  REJECTED: "Rejected",
  IN_PROGRESS: "In Progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  DISPUTED: "Disputed",
};

/** Badge colours (StatusBadge tones). */
export const BOOKING_STATUS_TONES = {
  REQUESTED: "warning",
  ACCEPTED: "info",
  REJECTED: "danger",
  IN_PROGRESS: "info",
  COMPLETED: "success",
  CANCELLED: "neutral",
  DISPUTED: "danger",
};

export const bookingStatusLabel = (status) => BOOKING_STATUS_LABELS[status] ?? String(status ?? "—");

export const BOOKING_STATUS_TABS = [{ value: "", label: "All" }, ...BOOKING_STATUSES.map((s) => ({ value: s, label: BOOKING_STATUS_LABELS[s] }))];

export const PRICING_TYPE_LABELS = { FIXED: "Fixed price", HOURLY: "Hourly", QUOTE: "Quote", FREE: "Free" };

export const BOOKING_SORTS = {
  created_desc: { sortBy: "createdAt", sortOrder: "desc", label: "Newest bookings first" },
  created_asc: { sortBy: "createdAt", sortOrder: "asc", label: "Oldest bookings first" },
  scheduled_asc: { sortBy: "scheduledAt", sortOrder: "asc", label: "Scheduled: earliest first" },
  scheduled_desc: { sortBy: "scheduledAt", sortOrder: "desc", label: "Scheduled: latest first" },
};
export const BOOKING_SORT_OPTIONS = Object.entries(BOOKING_SORTS).map(([value, s]) => ({ value, label: s.label }));

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50; // backend limit
export const PAGE_SIZES = [10, 20, 50];

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads the list filters from the URL (unknown values fall back to defaults). */
export function readBookingFilters(searchParams) {
  const page = Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Number.parseInt(searchParams.get("pageSize") || String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE)
  );
  const status = searchParams.get("status") || "";
  const service = searchParams.get("service") || "";
  const from = searchParams.get("from") || "";
  const to = searchParams.get("to") || "";
  const sort = searchParams.get("sort") || "";
  return {
    q: (searchParams.get("q") || "").slice(0, 100),
    status: BOOKING_STATUSES.includes(status) ? status : "",
    service: UUID.test(service) ? service : "",
    from: DATE_ONLY.test(from) ? from : "",
    to: DATE_ONLY.test(to) ? to : "",
    sort: BOOKING_SORTS[sort] ? sort : "created_desc",
    page,
    pageSize,
  };
}

/** True when "Scheduled to" is before "Scheduled from" (the list is not requested then). */
export const isDateRangeInvalid = (filters) => Boolean(filters.from && filters.to && filters.to < filters.from);

/** URL filters -> API query (GET /api/admin/service-bookings). */
export function toBookingListQuery(filters) {
  const { sortBy, sortOrder } = BOOKING_SORTS[filters.sort] ?? BOOKING_SORTS.created_desc;
  const query = { page: filters.page, pageSize: filters.pageSize, sortBy, sortOrder };
  if (filters.q.trim()) query.search = filters.q.trim();
  if (filters.status) query.status = filters.status;
  if (filters.service) query.servicePublicId = filters.service;
  if (filters.from) query.fromDate = filters.from;
  if (filters.to) query.toDate = filters.to;
  return query;
}

/** Filters that narrow the list (status is a tab and handled separately). */
export function hasBookingFilters(filters) {
  return Boolean(filters.q.trim() || filters.service || filters.from || filters.to);
}

export const CLEARED_BOOKING_FILTERS = { q: "", service: "", from: "", to: "" };

const amount = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
};

/** "₹499", "₹300 / hour", "Free", "Quote pending". */
export function formatBookingPrice(pricing) {
  if (!pricing) return "—";
  const { pricingModel, listedPrice, currency = "INR" } = pricing;
  if (pricingModel === "FREE") return "Free";
  if (pricingModel === "QUOTE" || listedPrice == null) return "Quote pending";
  const sym = currency === "INR" ? "₹" : `${currency} `;
  return `${sym}${amount(listedPrice)}${pricingModel === "HOURLY" ? " / hour" : ""}`;
}

/** Name for a person summary; deleted accounts never show a name. */
export function personName(person, fallback = "—") {
  if (!person) return fallback;
  if (person.deleted) return "Deleted user";
  return person.fullName || fallback;
}

export function providerName(provider) {
  if (!provider) return "—";
  if (provider.deleted) return "Deleted user";
  return provider.displayName || provider.fullName || "—";
}

/** Support actions the backend accepts for a status. */
const ACTIONS_BY_STATUS = {
  REQUESTED: ["cancel"],
  ACCEPTED: ["complete", "cancel"],
  IN_PROGRESS: ["complete", "cancel"],
  COMPLETED: ["correctAmount"],
  DISPUTED: ["resolveDispute"],
};
export function bookingActionsFor(booking) {
  const actions = (ACTIONS_BY_STATUS[booking.status] ?? [])
    // A free service is always 0, so there is no amount to correct.
    .filter((key) => !(key === "correctAmount" && booking.pricing?.pricingModel === "FREE"));
  return booking.review ? [...actions, "removeReview"] : actions;
}

/** Same rule as the backend: more than 0 (or 0 with allowZero), at most 2 decimals. Returns an error text or null. */
export function checkFinalAmount(value, { allowZero = false } = {}) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text) || (Number(text) <= 0 && !allowZero)) return allowZero ? "Enter an amount, e.g. 650 or 0" : "Enter an amount more than 0, e.g. 650 or 650.50";
  return null;
}

const EVENT_LABELS = {
  BOOKING_CREATED: "Booking requested",
  BOOKING_ACCEPTED: "Accepted by provider",
  BOOKING_REJECTED: "Rejected by provider",
  BOOKING_STARTED: "Work started",
  BOOKING_PROGRESS_UPDATED: "Progress update",
  BOOKING_COMPLETED: "Work completed",
  BOOKING_CANCELLED: "Cancelled",
  BOOKING_AMOUNT_CORRECTED: "Final amount corrected",
  BOOKING_RESCHEDULED: "Time changed by customer",
  BOOKING_QUOTE_SENT: "Price offered by provider",
  BOOKING_QUOTE_ACCEPTED: "Price accepted by customer",
  BOOKING_QUOTE_REJECTED: "Price refused by customer",
  BOOKING_CASH_RECEIVED: "Cash received by provider",
  BOOKING_REVIEWED: "Reviewed by customer",
  BOOKING_REVIEW_REMOVED: "Review removed",
  BOOKING_DISPUTED: "Complaint from customer",
  BOOKING_DISPUTE_RESOLVED: "Complaint settled",
  BOOKING_CHAT_STARTED: "Chat started",
  BOOKING_REMINDED: "Reminder sent",
  BOOKING_ON_THE_WAY: "Provider on the way",
};
export const eventLabel = (eventType) =>
  EVENT_LABELS[eventType] ?? String(eventType ?? "").replace(/^BOOKING_/, "").replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

const ROLE_LABELS = { CUSTOMER: "Customer", SERVICE_PROVIDER: "Provider", ADMIN: "Admin", SYSTEM: "System" };
export const actorRoleLabel = (role) => ROLE_LABELS[role] ?? (role ? String(role) : "—");

/** "Ritika Sen (Customer)", "Deleted user (Customer)", "System". */
export function actorLabel(event) {
  if (!event.actor) return event.actorRole === "SYSTEM" || !event.actorRole ? "System" : actorRoleLabel(event.actorRole);
  const name = event.actor.deleted ? "Deleted user" : event.actor.fullName || "Unknown user";
  return event.actorRole ? `${name} (${actorRoleLabel(event.actorRole)})` : name;
}

/** Google Maps link for snapshot coordinates, or null. */
export function mapLink(address) {
  const lat = Number(address?.latitude);
  const lng = Number(address?.longitude);
  if (address?.latitude == null || address?.longitude == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

export const bookingHref = (booking) => `${PAGE_HREF}/${encodeURIComponent(String(booking.id))}`;
