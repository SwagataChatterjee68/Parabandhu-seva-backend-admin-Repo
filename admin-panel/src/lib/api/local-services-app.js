/**
 * Popular services, Trust page and Help page of the app's Local Services section.
 *
 *   GET /api/admin/settings/local-services-app   services.approve
 *   PUT /api/admin/settings/local-services-app   Super Admin only
 */
import { apiRequest } from "./client";

const PATH = "/admin/settings/local-services-app";

/** @param {AbortSignal} [signal] */
export const getLocalServicesApp = (signal) => apiRequest(PATH, { auth: true, signal });

/** @param {{ popularServiceIds: string[], trust: object | null, help: object | null, expectedVersion: string }} body */
export const saveLocalServicesApp = (body) => apiRequest(PATH, { auth: true, method: "PUT", body });

export const localServicesAppKeys = { all: ["local-services-app"] };
