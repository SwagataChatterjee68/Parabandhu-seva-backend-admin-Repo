export const PRICING_TYPES = ["FIXED", "HOURLY", "QUOTE", "FREE"];

export const PRICING_LABELS = {
  FIXED: "Fixed price",
  HOURLY: "Hourly rate",
  QUOTE: "Quote based",
  FREE: "Free",
};

export const SERVICE_STATUSES = ["ACTIVE", "INACTIVE"];

export const SERVICE_SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "name_asc", label: "Name (A–Z)" },
  { value: "name_desc", label: "Name (Z–A)" },
];

export const DEFAULT_CURRENCY = "INR";

// Provider listing statuses (service_listings.status)
export const LISTING_STATUS_OPTIONS = [
  { value: "", label: "All listing statuses" },
  { value: "PENDING_APPROVAL", label: "Pending approval" },
  { value: "PUBLISHED", label: "Published" },
  { value: "PAUSED", label: "Paused" },
  { value: "REJECTED", label: "Rejected" },
  { value: "DRAFT", label: "Draft" },
  { value: "ARCHIVED", label: "Archived" },
];

// Why a catalog service cannot take provider listings (backend unavailableReasons)
export const LISTING_UNAVAILABLE_REASONS = {
  CATALOG_INACTIVE: "service inactive",
  CATALOG_UNPUBLISHED: "service unpublished",
  CATEGORY_INACTIVE: "category inactive",
  CATEGORY_NOT_SERVICE: "category is not a SERVICE category",
};

