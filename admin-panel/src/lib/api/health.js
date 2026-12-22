/**
 * Public health endpoints (no authentication).
 * GET /api/health     -> { status: "ok", uptimeSeconds, timestamp }
 * GET /api/health/db  -> { status: "connected", database, version, responseTimeMs }
 *                        503 { status: "disconnected", reason, errorCode }
 */
import { apiRequest } from "./client";

/** @param {AbortSignal} [signal] */
export const getApiHealth = (signal) => apiRequest("/health", { signal });

/** @param {AbortSignal} [signal] */
export const getDbHealth = (signal) => apiRequest("/health/db", { signal });
