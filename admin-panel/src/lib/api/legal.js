/**
 * Legal Services (backend/docs, /api/admin/legal).
 *
 *   advocates.manage: overview, practice areas, appointments, complaints, settings (read)
 *   roles.review:     advocate review and verification documents
 *   Super Admin:      saving the settings
 *
 * The list of applications and the approve / reject / suspend decision are the role-request
 * endpoints (./role-requests). There is no endpoint for cases, notes or client documents.
 */
import { apiRequest } from "./client";

const ROOT = "/admin/legal";
const get = (path, signal, query) => apiRequest(`${ROOT}${path}`, { auth: true, signal, query });
const send = (method, path, body) => apiRequest(`${ROOT}${path}`, { auth: true, method, body });
const id = (value) => encodeURIComponent(String(value));

/** @param {AbortSignal} [signal] */
export const getLegalOverview = (signal) => get("/overview", signal);

/** @param {string} publicId the advocate's user public id */
export const getAdvocateReview = (publicId, signal) => get(`/advocates/${id(publicId)}`, signal);
/** @param {{ barRegistrationNo?: string, stateBarCouncil?: string, enrolledOn?: string, reason: string }} body */
export const correctAdvocateRegistration = (publicId, body) => send("PATCH", `/advocates/${id(publicId)}/registration`, body);
/** The decrypted file as a Blob. Every download is written to the audit log. */
export const downloadAdvocateDocument = (publicId) => apiRequest(`${ROOT}/advocate-documents/${id(publicId)}/content`, { auth: true, download: true });
/** @param {{ decision: "APPROVE" | "REJECT", note?: string }} body */
export const decideAdvocateDocument = (publicId, body) => send("POST", `/advocate-documents/${id(publicId)}/decision`, body);

export const listPracticeAreas = (signal) => get("/practice-areas", signal);
/** @param {{ key: string, name: string, description?: string | null, sortOrder?: number, isActive?: boolean }} body */
export const createPracticeArea = (body) => send("POST", "/practice-areas", body);
export const updatePracticeArea = (areaId, body) => send("PATCH", `/practice-areas/${id(areaId)}`, body);

/** @param {{ view?: string, status?: string, code?: string, advocatePublicId?: string, from?: string, to?: string, page?: number, pageSize?: number }} params */
export const listLegalAppointments = (params, signal) => get("/appointments", signal, params);
export const getLegalAppointment = (code, signal) => get(`/appointments/${id(code)}`, signal);
/** @param {{ reason: string }} body */
export const cancelLegalAppointment = (code, body) => send("POST", `/appointments/${id(code)}/cancel`, body);

/** @param {{ status?: string, category?: string, code?: string, page?: number, pageSize?: number }} params */
export const listLegalComplaints = (params, signal) => get("/complaints", signal, params);
export const getLegalComplaint = (code, signal) => get(`/complaints/${id(code)}`, signal);
/** @param {{ status: "IN_REVIEW" | "RESOLVED" | "REJECTED", note?: string }} body */
export const setLegalComplaintStatus = (code, body) => send("POST", `/complaints/${id(code)}/status`, body);

export const getLegalSettings = (signal) => get("/settings", signal);
export const saveLegalSettings = (body) => send("PUT", "/settings", body);

export const legalKeys = {
  all: ["legal"],
  overview: ["legal", "overview"],
  advocate: (publicId) => ["legal", "advocate", publicId],
  practiceAreas: ["legal", "practice-areas"],
  appointments: (params) => ["legal", "appointments", params],
  appointment: (code) => ["legal", "appointment", code],
  complaints: (params) => ["legal", "complaints", params],
  complaint: (code) => ["legal", "complaint", code],
  settings: ["legal", "settings"],
};
