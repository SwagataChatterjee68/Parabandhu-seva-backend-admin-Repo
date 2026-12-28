/**
 * Admin role-request endpoints (backend/docs/API.md, section 4). All need roles.review.
 *
 *   GET  /api/admin/role-requests?status=ALL|PENDING|...&roleKey&q&page&pageSize
 *   GET  /api/admin/role-requests/:userPublicId/:roleKey
 *   POST /api/admin/role-requests/:userPublicId/:roleKey/decision   { decision, note? }
 *   GET  /api/admin/users/:userPublicId/provider-documents
 *   POST /api/admin/provider-documents/:documentId/link       -> { url, expiresInSeconds }
 *   POST /api/admin/provider-documents/:documentId/decision   { decision, note? }
 */
import { apiRequest } from "./client";

/**
 * @param {{ status?: string, roleKey?: string, q?: string, page?: number, pageSize?: number }} params
 * @param {AbortSignal} [signal]
 */
export const listRoleRequests = (params, signal) =>
  apiRequest("/admin/role-requests", { auth: true, signal, query: params });

const requestPath = (userPublicId, roleKey) =>
  `/admin/role-requests/${encodeURIComponent(userPublicId)}/${encodeURIComponent(roleKey)}`;

/**
 * @param {string} userPublicId
 * @param {string} roleKey
 * @param {AbortSignal} [signal]
 */
export const getRoleRequest = (userPublicId, roleKey, signal) =>
  apiRequest(requestPath(userPublicId, roleKey), { auth: true, signal });

/**
 * @param {string} userPublicId
 * @param {string} roleKey
 * @param {{ decision: "APPROVE" | "REJECT" | "SUSPEND", note?: string }} body
 */
export const decideRoleRequest = (userPublicId, roleKey, body) =>
  apiRequest(`${requestPath(userPublicId, roleKey)}/decision`, { auth: true, method: "POST", body });

export const listProviderDocuments = (userPublicId, signal) =>
  apiRequest(`/admin/users/${encodeURIComponent(userPublicId)}/provider-documents`, { auth: true, signal });

/** @param {number} documentId */
export const getProviderDocumentLink = (documentId) => apiRequest(`/admin/provider-documents/${documentId}/link`, { auth: true, method: "POST" });

/**
 * @param {number} documentId
 * @param {{ decision: "APPROVE" | "REJECT", note?: string }} body
 */
export const decideProviderDocument = (documentId, body) =>
  apiRequest(`/admin/provider-documents/${documentId}/decision`, { auth: true, method: "POST", body });

export const roleRequestKeys = {
  all: ["role-requests"],
  lists: () => ["role-requests", "list"],
  list: (params) => ["role-requests", "list", params],
  documents: (userPublicId) => ["provider-documents", userPublicId],
  detail: (userPublicId, roleKey) => ["role-requests", "detail", userPublicId, roleKey],
};
