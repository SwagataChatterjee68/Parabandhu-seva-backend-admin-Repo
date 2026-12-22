import { http, HttpResponse } from "msw";
import { API } from "./server";

export const DEFAULT_SETTINGS = {
  initialRadiusKm: 30,
  radiusStepKm: 10,
  maxRadiusKm: 60,
  technicalMaxRadiusKm: 200,
  minResultsBeforeExpand: 1,
  onlineTtlSeconds: 300,
  hideOfflineProviders: false,
  hideBusyProviders: false,
  distanceBandKm: 0,
  distancePrecisionKm: 0.5,
};

const radii = ({ initialRadiusKm, radiusStepKm, maxRadiusKm }) => {
  const out = [];
  for (let r = initialRadiusKm; r < maxRadiusKm; r += radiusStepKm) out.push(r);
  out.push(maxRadiusKm);
  return out;
};

/**
 * In-memory stand-in for GET/PUT /api/admin/settings/discovery.
 * The API path is unchanged by the page rename ("Service Provider Search Configuration").
 * systemRadiusLimitKm mirrors the backend constant (SYSTEM_RADIUS_LIMIT_KM = 500).
 * @param {{ canEdit?: boolean, stored?: object | null, invalid?: boolean, putError?: object, systemRadiusLimitKm?: number }} [opts]
 */
export function discoverySettingsBackend({ canEdit = true, stored = null, invalid = false, putError = null, systemRadiusLimitKm = 500 } = {}) {
  let current = stored ? { ...stored } : null;
  const calls = { get: 0, put: [] };

  const view = (changed) => {
    const settings = current ?? DEFAULT_SETTINGS;
    return {
      settings,
      source: current ? "stored" : "default",
      invalidStoredValue: invalid ? [{ field: "maxRadiusKm", message: "bad" }] : null,
      defaults: DEFAULT_SETTINGS,
      allowedRadiiKm: radii(settings),
      limits: { systemRadiusLimitKm, maxRadiusSteps: 50 },
      updatedAt: current ? "2026-12-14T12:00:00.000Z" : null,
      updatedBy: current ? { fullName: "Asha Roy" } : null,
      canEdit,
      ...(changed ? { changed } : {}),
    };
  };

  const handlers = [
    http.get(`${API}/admin/settings/discovery`, () => {
      calls.get += 1;
      return HttpResponse.json({ success: true, message: "Discovery settings", data: view() });
    }),
    http.put(`${API}/admin/settings/discovery`, async ({ request }) => {
      const body = await request.json();
      calls.put.push(body);
      if (putError) return HttpResponse.json(putError.body, { status: putError.status });
      const before = current ?? DEFAULT_SETTINGS;
      const changed = Object.keys(body).filter((k) => before[k] !== body[k]);
      current = { ...body };
      return HttpResponse.json({ success: true, message: "Discovery settings saved", data: view(changed) });
    }),
  ];
  return { handlers, calls };
}
