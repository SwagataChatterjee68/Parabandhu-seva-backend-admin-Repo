/**
 * Admin Local Jobs endpoints (all require `jobs.manage`).
 *
 * Job categories (flat `JOB` categories):
 *   GET    /api/admin/job-categories
 *   POST   /api/admin/job-categories
 *   POST   /api/admin/job-categories/defaults   add the common categories that are missing
 *   GET    /api/admin/job-categories/:id
 *   PATCH  /api/admin/job-categories/:id
 *   PATCH  /api/admin/job-categories/:id/status
 *   DELETE /api/admin/job-categories/:id
 *
 * Jobs:
 *   GET    /api/admin/jobs                       list + statusCounts
 *   POST   /api/admin/jobs
 *   GET    /api/admin/jobs/:publicId
 *   PATCH  /api/admin/jobs/:publicId
 *   PATCH  /api/admin/jobs/:publicId/status      { status, reason? }
 *   DELETE /api/admin/jobs/:publicId
 *   GET    /api/admin/jobs/:publicId/applications  applicants (+ statusCounts)
 *   GET    /api/admin/job-applications            every application (who, which job, when)
 *
 * Government Jobs & Exams notices:
 *   GET    /api/admin/govt-notices               list + statusCounts
 *   POST   /api/admin/govt-notices
 *   GET    /api/admin/govt-notices/:publicId
 *   PATCH  /api/admin/govt-notices/:publicId
 *   PATCH  /api/admin/govt-notices/:publicId/status   { status: DRAFT | PUBLISHED | ARCHIVED }
 *   DELETE /api/admin/govt-notices/:publicId
 */
import { apiRequest } from "./client";

const categoryPath = (id) => `/admin/job-categories/${encodeURIComponent(String(id))}`;
const jobPath = (publicId) => `/admin/jobs/${encodeURIComponent(publicId)}`;

// --- Job categories ---

/**
 * @param {{ q?: string, isActive?: string | boolean, page?: number, pageSize?: number }} params
 * @param {AbortSignal} [signal]
 */
export const listJobCategories = (params, signal) =>
  apiRequest("/admin/job-categories", { auth: true, signal, query: params });

/** @param {{ name: string, slug?: string, description?: string | null, sortOrder?: number, isActive?: boolean }} body */
export const createJobCategory = (body) => apiRequest("/admin/job-categories", { auth: true, method: "POST", body });

export const createDefaultJobCategories = () =>
  apiRequest("/admin/job-categories/defaults", { auth: true, method: "POST" });

/**
 * @param {number | string} id
 * @param {Record<string, unknown>} body
 */
export const updateJobCategory = (id, body) => apiRequest(categoryPath(id), { auth: true, method: "PATCH", body });

/**
 * @param {number | string} id
 * @param {boolean} isActive
 */
export const setJobCategoryStatus = (id, isActive) =>
  apiRequest(`${categoryPath(id)}/status`, { auth: true, method: "PATCH", body: { isActive } });

/** @param {number | string} id */
export const deleteJobCategory = (id) => apiRequest(categoryPath(id), { auth: true, method: "DELETE" });

export const jobCategoryKeys = {
  all: ["job-categories"],
  list: (params) => ["job-categories", "list", params],
  allOptions: () => ["job-categories", "options"],
};

// --- Jobs ---

/**
 * @param {{ q?: string, categoryId?: string, status?: string, jobType?: string, city?: string, source?: string, sort?: string, page?: number, pageSize?: number }} params
 * @param {AbortSignal} [signal]
 */
export const listJobs = (params, signal) => apiRequest("/admin/jobs", { auth: true, signal, query: params });

/**
 * @param {string} publicId
 * @param {AbortSignal} [signal]
 */
export const getJob = (publicId, signal) => apiRequest(jobPath(publicId), { auth: true, signal });

/** @param {Record<string, unknown>} body */
export const createJob = (body) => apiRequest("/admin/jobs", { auth: true, method: "POST", body });

/**
 * @param {string} publicId
 * @param {Record<string, unknown>} body
 */
export const updateJob = (publicId, body) => apiRequest(jobPath(publicId), { auth: true, method: "PATCH", body });

/**
 * @param {string} publicId
 * @param {"PUBLISHED" | "CLOSED" | "DRAFT" | "REJECTED"} status
 * @param {string} [reason] required for REJECTED
 */
export const setJobStatus = (publicId, status, reason) =>
  apiRequest(`${jobPath(publicId)}/status`, {
    auth: true,
    method: "PATCH",
    body: reason ? { status, reason } : { status },
  });

/** @param {string} publicId */
export const deleteJob = (publicId) => apiRequest(jobPath(publicId), { auth: true, method: "DELETE" });

/**
 * @param {string} publicId
 * @param {{ status?: string, page?: number, pageSize?: number }} params
 * @param {AbortSignal} [signal]
 */
export const listJobApplications = (publicId, params, signal) =>
  apiRequest(`${jobPath(publicId)}/applications`, { auth: true, signal, query: params });

/**
 * Every application across all jobs (GET /api/admin/job-applications).
 * @param {{ q?: string, status?: string, jobPublicId?: string, from?: string, to?: string, page?: number, pageSize?: number }} params
 * @param {AbortSignal} [signal]
 */
export const listAllJobApplications = (params, signal) => apiRequest("/admin/job-applications", { auth: true, signal, query: params });

export const jobApplicationKeys = {
  all: ["job-applications"],
  list: (params) => ["job-applications", "list", params],
};

export const jobKeys = {
  all: ["jobs"],
  list: (params) => ["jobs", "list", params],
  detail: (publicId) => ["jobs", "detail", publicId],
  applications: (publicId, params) => ["jobs", "applications", publicId, params],
};

// --- Government Jobs & Exams notices ---

const noticePath = (publicId) => `/admin/govt-notices/${encodeURIComponent(publicId)}`;

/**
 * @param {{ q?: string, status?: string, scope?: string, type?: string, page?: number, pageSize?: number }} params
 * @param {AbortSignal} [signal]
 */
export const listGovtNotices = (params, signal) => apiRequest("/admin/govt-notices", { auth: true, signal, query: params });

/** @param {Record<string, unknown>} body */
export const createGovtNotice = (body) => apiRequest("/admin/govt-notices", { auth: true, method: "POST", body });

/**
 * @param {string} publicId
 * @param {Record<string, unknown>} body
 */
export const updateGovtNotice = (publicId, body) => apiRequest(noticePath(publicId), { auth: true, method: "PATCH", body });

/**
 * @param {string} publicId
 * @param {"DRAFT" | "PUBLISHED" | "ARCHIVED"} status
 */
export const setGovtNoticeStatus = (publicId, status) =>
  apiRequest(`${noticePath(publicId)}/status`, { auth: true, method: "PATCH", body: { status } });

/** Sends the push notification of a published notice again after it failed. @param {string} publicId */
export const notifyGovtNotice = (publicId) => apiRequest(`${noticePath(publicId)}/notify`, { auth: true, method: "POST", body: {} });

/** @param {string} publicId */
export const deleteGovtNotice = (publicId) => apiRequest(noticePath(publicId), { auth: true, method: "DELETE" });

export const govtNoticeKeys = {
  all: ["govt-notices"],
  list: (params) => ["govt-notices", "list", params],
};
