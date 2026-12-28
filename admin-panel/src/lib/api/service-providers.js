/**
 * Service providers with their booking record.
 *
 *   GET /api/admin/service-providers   providers.manage or roles.review
 *     -> { items, statusCounts, pagination }; item.money is null without payments.view
 */
import { apiRequest } from "./client";

/**
 * @param {{ page?: number, pageSize?: number, q?: string, status?: string, sort?: string }} params
 * @param {AbortSignal} [signal]
 */
export const listServiceProviders = (params, signal) => apiRequest("/admin/service-providers", { auth: true, signal, query: params });

export const serviceProviderKeys = { list: (params) => ["service-providers", "list", params] };
