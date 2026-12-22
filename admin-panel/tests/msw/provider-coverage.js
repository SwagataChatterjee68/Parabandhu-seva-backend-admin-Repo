import { http, HttpResponse } from "msw";
import { API } from "./server";

export const DEFAULT_COVERAGE = {
  defaultRadiusKm: 10,
  maxRadiusKm: 50,
  maxAreasPerListing: 5,
  allowProviderCoverageUpdatesAfterApproval: true,
};

const fail = (status, body) => HttpResponse.json({ success: false, ...body }, { status });

/**
 * In-memory stand-in for the Admin Provider Coverage API (Phase 6.9 backend):
 *   GET/PUT /api/admin/settings/provider-coverage (version check: stale expectedVersion -> 409 SETTINGS_CHANGED)
 *   PATCH   /api/admin/provider-coverage/:userPublicId/services/:servicePublicId
 *
 * @param {{ stored?: object | null, canEdit?: boolean, invalidStoredValue?: Array | null,
 *   getError?: { status: number, body: object } | null, putError?: { status: number, body: object } | null,
 *   changedElsewhere?: boolean, correctError?: { status: number, body: object } | null }} [opts]
 */
export function coverageBackend({
  stored = null,
  canEdit = true,
  invalidStoredValue = null,
  getError = null,
  putError = null,
  changedElsewhere = false,
  correctError = null,
  overview = undefined,
  overviewError = null,
} = {}) {
  let current = stored ? { ...stored } : null;
  let version = stored ? "aaaaaaaaaaaaaaaa" : "default";
  let saves = 0;
  const correctedRadii = new Map();
  const calls = { get: 0, put: [], patch: [], overview: [] };

  const view = (changed) => ({
    settings: { ...DEFAULT_COVERAGE, ...(current ?? {}) },
    source: current ? "stored" : "default",
    invalidStoredValue,
    defaults: DEFAULT_COVERAGE,
    limits: { radiusKm: { min: 0.01, max: 200 }, maxAreasPerListing: { min: 0, max: 20 } },
    rules: [
      "defaultRadiusKm cannot be greater than maxRadiusKm.",
      "Lowering maxRadiusKm or maxAreasPerListing never changes saved provider radii or areas.",
      "Approval is refused while a saved radius is above maxRadiusKm.",
    ],
    version,
    updatedAt: current ? "2026-12-17T09:00:00.000Z" : null,
    updatedBy: current ? { fullName: "Asha Roy" } : null,
    canEdit,
    ...(changed ? { changed } : {}),
  });

  const handlers = [
    http.get(`${API}/admin/settings/provider-coverage`, () => {
      calls.get += 1;
      if (getError) return fail(getError.status, getError.body);
      return HttpResponse.json({ success: true, message: "Provider coverage settings", data: view() });
    }),
    http.put(`${API}/admin/settings/provider-coverage`, async ({ request }) => {
      const body = await request.json();
      calls.put.push(body);
      if (putError) return fail(putError.status, putError.body);
      if (changedElsewhere && calls.put.length === 1) {
        current = { ...DEFAULT_COVERAGE, maxRadiusKm: 30 };
        version = "bbbbbbbbbbbbbbbb";
      }
      if (body.expectedVersion !== version) {
        return fail(409, {
          message: "These settings were changed by someone else after you opened them. Reload to see the current values, then save again.",
          code: "SETTINGS_CHANGED",
        });
      }
      const before = { ...DEFAULT_COVERAGE, ...(current ?? {}) };
      const { expectedVersion: _v, ...next } = body;
      current = next;
      saves += 1;
      version = `c${String(saves).padStart(15, "0")}`;
      const changed = Object.keys(next).filter((k) => before[k] !== next[k]);
      return HttpResponse.json({ success: true, message: "Provider coverage settings saved", data: view(changed) });
    }),
    http.patch(`${API}/admin/provider-coverage/:userPublicId/services/:servicePublicId`, async ({ params, request }) => {
      const body = await request.json();
      calls.patch.push({ userPublicId: params.userPublicId, servicePublicId: params.servicePublicId, body });
      if (correctError) return fail(correctError.status, correctError.body);
      correctedRadii.set(params.servicePublicId, body.coverageRadiusKm);
      const max = (current ?? DEFAULT_COVERAGE).maxRadiusKm ?? DEFAULT_COVERAGE.maxRadiusKm;
      return HttpResponse.json({
        success: true,
        message: "Coverage radius corrected",
        data: {
          provider: { userPublicId: params.userPublicId, verificationStatus: "PENDING" },
          service: { publicId: params.servicePublicId, name: "AC Repair" },
          coverageRadiusKm: body.coverageRadiusKm,
          previous: { requestedServiceRadiusKm: 60, listingRadiusKm: null },
          updated: { requestedService: true, listing: false },
          listingStatus: null,
          maxRadiusKm: max,
        },
      });
    }),
    http.get(`${API}/admin/providers/:userPublicId/coverage`, ({ params, request }) => {
      const url = new URL(request.url);
      const page = Number(url.searchParams.get("page") || 1);
      const pageSize = Number(url.searchParams.get("pageSize") || 20);
      calls.overview.push({ userPublicId: params.userPublicId, page, pageSize });
      if (overviewError) return fail(overviewError.status, overviewError.body);
      const s = { ...DEFAULT_COVERAGE, ...(current ?? {}) };
      const data =
        typeof overview === "function"
          ? overview({ userPublicId: params.userPublicId, page, pageSize, settings: s })
          : overview ?? {
              provider: {
                userPublicId: params.userPublicId,
                fullName: "Asha Test",
                displayName: "Asha Services",
                accountStatus: "ACTIVE",
                verificationStatus: "PENDING",
              },
              baseLocation: {
                isSet: true,
                latitude: 22.5726,
                longitude: 88.3639,
                locality: "Salt Lake",
                city: "Kolkata",
                district: "North 24 Parganas",
                state: "West Bengal",
                postalCode: "700091",
                countryCode: "IN",
                updatedAt: "2026-12-17T08:00:00.000Z",
              },
              settings: { ...s, source: current ? "stored" : "default", storedValueInvalid: false },
              listings: [],
              pagination: { page, pageSize, total: 0 },
              requestedServices: [
                {
                  service: { publicId: "22222222-2222-4222-8222-0000000000a1", name: "AC Repair" },
                  coverageRadiusKm: correctedRadii.get("22222222-2222-4222-8222-0000000000a1") ?? 60,
                  effectiveRadiusKm: correctedRadii.get("22222222-2222-4222-8222-0000000000a1") ?? 60,
                  radiusStatus: (correctedRadii.get("22222222-2222-4222-8222-0000000000a1") ?? 60) > s.maxRadiusKm ? "ABOVE_MAXIMUM" : "WITHIN_MAXIMUM",
                },
                {
                  service: { publicId: "22222222-2222-4222-8222-0000000000b2", name: "Plumbing" },
                  coverageRadiusKm: correctedRadii.get("22222222-2222-4222-8222-0000000000b2") ?? null,
                  effectiveRadiusKm: correctedRadii.get("22222222-2222-4222-8222-0000000000b2") ?? s.defaultRadiusKm,
                  radiusStatus: correctedRadii.has("22222222-2222-4222-8222-0000000000b2")
                    ? correctedRadii.get("22222222-2222-4222-8222-0000000000b2") > s.maxRadiusKm
                      ? "ABOVE_MAXIMUM"
                      : "WITHIN_MAXIMUM"
                    : "USES_DEFAULT",
                },
              ],
              providerWideServiceAreas: { source: "LEGACY_PROVIDER_WIDE", count: 0, items: [] },
            };
      return HttpResponse.json({ success: true, message: "Provider coverage overview", data });
    }),
  ];
  return { handlers, calls };
}

/** Body of the approval refusal: 409 COVERAGE_RADIUS_ABOVE_MAXIMUM. */
export function radiusConflictBody(services, maxRadiusKm = 50) {
  return {
    success: false,
    // Same wording as backend radiusAboveMaximumError.
    message:
      `Approval refused: a saved coverage radius is above the current maximum of ${maxRadiusKm} km. ` +
      "Correct the radius first (PATCH /api/admin/provider-coverage/{userPublicId}/services/{servicePublicId}); it is never reduced automatically.",
    code: "COVERAGE_RADIUS_ABOVE_MAXIMUM",
    details: { maxRadiusKm, services: services.map((s) => ({ maxRadiusKm, ...s })) },
  };
}
