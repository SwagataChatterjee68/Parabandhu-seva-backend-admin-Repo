/** Links between the Users and Role Requests pages. */

/** @param {string} publicId */
export const userDetailHref = (publicId) => `/dashboard/users/${encodeURIComponent(publicId)}`;

/**
 * @param {string} userPublicId
 * @param {string} roleKey
 */
export const roleRequestHref = (userPublicId, roleKey) =>
  `/dashboard/role-requests/${encodeURIComponent(userPublicId)}/${encodeURIComponent(roleKey)}`;
