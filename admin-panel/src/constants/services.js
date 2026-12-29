export const PRICING_TYPES = ["FIXED", "HOURLY", "QUOTE", "FREE"];

export const PRICING_LABELS = {
  FIXED: "Fixed price",
  HOURLY: "Hourly rate",
  QUOTE: "Quote based",
  FREE: "Free",
};

/** Icon keys the mobile app can draw for a service category (backend SERVICE_CATEGORY_ICONS). */
export const SERVICE_CATEGORY_ICONS = [
  { value: "ac-repair", label: "AC repair" },
  { value: "appliance-repair", label: "Appliance repair" },
  { value: "electrician", label: "Electrician" },
  { value: "plumber", label: "Plumber" },
  { value: "carpenter", label: "Carpenter" },
  { value: "painter", label: "Painter" },
  { value: "cleaning", label: "Cleaning" },
  { value: "pest-control", label: "Pest control" },
  { value: "beauty", label: "Beauty / Salon" },
  { value: "cook", label: "Cook" },
  { value: "driver", label: "Driver" },
  { value: "gardening", label: "Gardening" },
  { value: "laundry", label: "Laundry" },
  { value: "tailor", label: "Tailor" },
  { value: "moving", label: "Packers & movers" },
  { value: "construction", label: "Construction / Mason" },
  { value: "mechanic", label: "Vehicle mechanic" },
  { value: "computer-repair", label: "Computer repair" },
  { value: "mobile-repair", label: "Mobile repair" },
  { value: "cctv", label: "CCTV / Security" },
  { value: "water-purifier", label: "Water purifier" },
  { value: "tutor", label: "Home tutor" },
  { value: "healthcare", label: "Healthcare" },
  { value: "event", label: "Event / Decoration" },
  { value: "other", label: "Other" },
];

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

