/**
 * Privacy policy shown in the app.
 *
 *   GET /api/admin/settings/privacy-policy   any signed-in admin
 *   PUT /api/admin/settings/privacy-policy   Super Admin only
 */
import { apiRequest } from "./client";

const PATH = "/admin/settings/privacy-policy";

/** @param {AbortSignal} [signal] */
export const getPrivacyPolicy = (signal) => apiRequest(PATH, { auth: true, signal });

/** @param {{ title: string, content: string, effectiveDate: string, expectedVersion: string }} body */
export const savePrivacyPolicy = (body) => apiRequest(PATH, { auth: true, method: "PUT", body });

export const privacyPolicyKeys = { all: ["privacy-policy"] };
