/**
 * UI-only permission helpers. These decide what to SHOW; the backend still
 * authorises every request on its own.
 */

/**
 * @typedef {object} AdminAccess
 * @property {string[]} permissions permission keys returned by /api/admin/auth/me
 * @property {boolean} isSuperAdmin  returned by the backend, never derived on the client
 */

/**
 * True when the admin holds at least one of `required`.
 * An empty `required` list means "any signed-in admin".
 * @param {AdminAccess | null | undefined} access
 * @param {string[]} required
 */
export function hasAnyPermission(access, required) {
  if (!access) return false;
  if (access.isSuperAdmin === true) return true;
  if (!required || required.length === 0) return true;
  const granted = new Set(access.permissions ?? []);
  return required.some((key) => granted.has(key));
}

/**
 * @param {import("@/constants/navigation").NavItem} item
 * @param {AdminAccess | null | undefined} access
 */
export function canAccessNavItem(item, access) {
  if (!access) return false;
  if (item.superAdminOnly) return access.isSuperAdmin === true;
  return hasAnyPermission(access, item.permissions);
}

/**
 * Keeps only the items the admin may see and drops empty groups.
 * @param {import("@/constants/navigation").NavGroup[]} groups
 * @param {AdminAccess | null | undefined} access
 */
export function filterNavigation(groups, access) {
  return groups
    .map((group) => ({ ...group, items: group.items.filter((item) => canAccessNavItem(item, access)) }))
    .filter((group) => group.items.length > 0);
}
