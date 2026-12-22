/**
 * Display helpers for role-profile fields (the details an applicant submitted),
 * shared by the role-request and user details pages.
 */

/** "registrationNo" -> "Registration no" */
export function fieldLabel(name) {
  const words = String(name).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Fields that hold a schema ENUM value (e.g. MOTORCYCLE) rather than free text. */
const ENUM_FIELDS = new Set(["vehicleType"]);

function formatItem(item) {
  if (item === null || item === undefined) return "";
  if (typeof item === "object") {
    return String(item.name ?? item.title ?? item.label ?? item.publicId ?? item.id ?? JSON.stringify(item));
  }
  return String(item);
}

/**
 * Display value of one field. Always plain text: never HTML and never a live
 * link (a submitted website URL is shown, not opened).
 */
export function fieldValue(name, value) {
  if (value === null || value === undefined || value === "") return null;
  if (Array.isArray(value)) {
    const formatted = value.map(formatItem).filter(Boolean);
    return formatted.length ? formatted.join(", ") : null;
  }
  if (typeof value === "object") return formatItem(value);
  if (ENUM_FIELDS.has(name)) return String(value).charAt(0) + String(value).slice(1).toLowerCase().replace(/_/g, " ");
  return String(value);
}
