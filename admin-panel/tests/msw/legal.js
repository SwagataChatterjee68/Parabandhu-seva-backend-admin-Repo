import { http, HttpResponse } from "msw";
import { API } from "./server";

/** In-memory stand-in for /api/admin/legal and the role-request calls that those pages use. */
const ok = (data, message = "ok") => HttpResponse.json({ success: true, message, data });
export const fail = (status, code, message, details) => HttpResponse.json({ success: false, message, code, ...(details ? { details } : {}) }, { status });

export const ADVOCATE_ID = "5a4c1f0e-8d1b-4c57-9b1c-2f7f0a6f1c11";
export const CLIENT_ID = "7c0c6c52-3f0e-4a53-9c6e-0d8f7a1f2b33";
const advocate = { publicId: ADVOCATE_ID, fullName: "Asha Advocate" };
const client = { publicId: CLIENT_ID, fullName: "Bimal Client" };

export const REVIEW = {
  user: { ...advocate, email: "asha@example.com", phone: "+919876543210", status: "ACTIVE" },
  status: "PENDING",
  appliedAt: "2027-01-03T06:00:00.000Z",
  verifiedAt: null,
  missingForApproval: [],
  profile: {
    barRegistrationNo: "WB/1234/2015", stateBarCouncil: "Bar Council of West Bengal", enrolledOn: "2015-08-20", qualification: "LL.B.", courtName: "Bankura District Court", consultationFee: "500.00",
    languages: ["bn", "en"], officeAddress: "Court Road", city: "Bankura", district: "Bankura", state: "West Bengal", postalCode: "722101", offersInPerson: true, offersOnline: false, offersPhone: true,
  },
  practiceAreas: [{ id: 3, name: "Family", isActive: true }],
  documentTypes: [
    { documentType: "BAR_COUNCIL_ID", label: "Bar Council enrolment certificate or ID", required: true },
    { documentType: "ID_PROOF", label: "Government-issued identity proof", required: true },
  ],
  documents: [{ publicId: "0b9a7a52-43e3-4f0e-bb0c-5b7b0a4f3e21", documentType: "BAR_COUNCIL_ID", status: "PENDING", mimeType: "application/pdf", sizeBytes: 184320, scannedAt: "2027-01-04T06:10:00.000Z", uploadedAt: "2027-01-04T06:10:00.000Z", reviewNote: null, reviewedAt: null }],
};

export const APPOINTMENT = {
  appointmentCode: "LA8F3KQ2ZT", status: "CONFIRMED", rejected: false, cancelledBy: null, startsAt: "2027-01-11T04:30:00.000Z", endsAt: "2027-01-11T05:00:00.000Z", timeZone: "Asia/Kolkata",
  consultationType: "PHONE", requestedAt: "2027-01-08T04:30:00.000Z", respondedAt: null, cancelledAt: null, completedAt: null, advocate, client,
};
export const COMPLAINT = {
  complaintCode: "LP4H8T2WXM", category: "NO_SHOW", status: "OPEN", createdAt: "2027-01-12T06:00:00.000Z", updatedAt: "2027-01-12T06:00:00.000Z", closedAt: null,
  complainant: client, advocate, appointment: { appointmentCode: APPOINTMENT.appointmentCode, status: "CONFIRMED", startsAt: APPOINTMENT.startsAt }, case: { caseCode: "LC7K2M9QXD", status: "ACTIVE" },
};
const NEXT = { OPEN: ["IN_REVIEW", "RESOLVED", "REJECTED"], IN_REVIEW: ["RESOLVED", "REJECTED"], RESOLVED: [], REJECTED: [] };

export const SETTINGS = {
  directoryEnabled: false, bookingEnabled: false, uploadsEnabled: false, legalOpinion: null, showConsultationFee: false, minLeadMinutes: 120, maxAdvanceDays: 30, maxPendingAppointments: 3, closedCaseRetentionDays: null,
  disclaimerText: "DRAFT, not yet approved by a lawyer.", consentVersion: "draft",
  documentRequirements: { BAR_COUNCIL_ID: "REQUIRED", ID_PROOF: "REQUIRED", CERTIFICATE_OF_PRACTICE: "OPTIONAL" },
  documentKeyFingerprints: [], uploadConfirmations: { keyBackupsChecked: false, fileBackupWorking: false, retentionAndNoticeApproved: false },
};
const ACCESS = ["SERVER_LOCK", "LEGAL_OPINION", "APPROVED_TERMS"];

export function legalBackend({ review = REVIEW, complaint = COMPLAINT, settings = SETTINGS, missing = { access: ACCESS, uploads: ["SCANNER", "ENCRYPTION_KEY"] }, loadedKeys = [], canEdit = true, overview = {}, areas = [{ id: 3, key: "FAMILY", name: "Family", description: null, sortOrder: 30, isActive: true, advocateCount: 2 }] } = {}) {
  const s = { review, complaint: { ...complaint }, settings, version: "default", areas: [...areas], calls: [] };
  const log = async (request, name) => {
    const body = ["GET", "HEAD"].includes(request.method) ? undefined : await request.json();
    s.calls.push({ name, body, query: Object.fromEntries(new URL(request.url).searchParams) });
    return body;
  };
  const at = (path) => `${API}/admin/legal${path}`;
  const page = (items) => ({ items, pagination: { page: 1, pageSize: 20, total: items.length } });
  const adminComplaint = () => ({ description: "The advocate did not join.", resolutionNote: null, handledBy: null, ...s.complaint, nextStatuses: NEXT[s.complaint.status] });
  const gate = (enabled, list) => ({ enabled, open: enabled && !list.length, missing: list });
  const settingsView = () => ({
    settings: s.settings, source: "stored", invalidStoredValue: false, defaults: SETTINGS, loadedKeys, version: s.version, updatedAt: null, updatedBy: null, canEdit,
    gates: { directory: gate(s.settings.directoryEnabled, missing.access), booking: gate(s.settings.bookingEnabled, missing.access), uploads: gate(s.settings.uploadsEnabled, missing.uploads) },
  });
  const allowed = () => ({ PENDING: ["APPROVE", "REJECT"], APPROVED: ["SUSPEND"], REJECTED: ["APPROVE"], SUSPENDED: ["APPROVE"] })[s.review.status];
  const requestPath = `${API}/admin/role-requests/:id/ADVOCATE`;

  s.handlers = [
    http.get(at("/overview"), () =>
      ok({ waitingApplications: 2, appointments: { PENDING: 1, CONFIRMED: 3, COMPLETED: 5, CANCELLED: 1, NO_SHOW: 0 }, cases: { PROPOSED: 1, ACTIVE: 7, ON_HOLD: 0, CLOSED: 1, DECLINED: 0, WITHDRAWN: 0 }, complaints: { OPEN: 4, IN_REVIEW: 1, RESOLVED: 2, REJECTED: 0 }, upcomingAppointments: 6, overlappingAppointments: 0, ...overview })
    ),
    http.get(at("/advocates/:id"), ({ params }) => (params.id === ADVOCATE_ID ? ok(s.review) : fail(404, "ADVOCATE_NOT_FOUND", "Advocate not found"))),
    http.patch(at("/advocates/:id/registration"), async ({ request }) => {
      const { reason, ...fields } = await log(request, "registration");
      s.calls.at(-1).reason = reason;
      s.review = { ...s.review, profile: { ...s.review.profile, ...fields } };
      return ok(s.review);
    }),
    http.get(at("/advocate-documents/:id/content"), async ({ request }) => {
      await log(request, "download");
      return new HttpResponse(new Uint8Array([37, 80, 68, 70]), { headers: { "Content-Type": "application/pdf" } });
    }),
    http.post(at("/advocate-documents/:id/decision"), async ({ request }) => {
      const { decision, note = null } = await log(request, "document");
      s.review = { ...s.review, documents: s.review.documents.map((d) => ({ ...d, status: decision === "APPROVE" ? "APPROVED" : "REJECTED", reviewNote: note })) };
      return ok({ document: s.review.documents[0] });
    }),
    http.get(`${API}/admin/role-requests`, async ({ request }) => {
      await log(request, "requests");
      return ok(page([{ roleKey: "ADVOCATE", status: s.review.status, requestedAt: REVIEW.appliedAt, user: { id: ADVOCATE_ID, fullName: advocate.fullName, email: "asha@example.com", phone: "+919876543210", status: "ACTIVE" } }]));
    }),
    http.get(requestPath, () =>
      ok({ roleKey: "ADVOCATE", status: s.review.status, requestedAt: REVIEW.appliedAt, user: { id: ADVOCATE_ID, fullName: advocate.fullName, status: "ACTIVE", phone: "+919876543210" }, profile: {}, allowedDecisions: allowed(), lastDecision: null })
    ),
    http.post(`${requestPath}/decision`, async ({ request }) => {
      const { decision } = await log(request, "decision");
      s.review = { ...s.review, status: { APPROVE: "APPROVED", REJECT: "REJECTED", SUSPEND: "SUSPENDED" }[decision] };
      return ok({});
    }),
    http.get(at("/practice-areas"), () => ok({ items: s.areas })),
    http.post(at("/practice-areas"), async ({ request }) => {
      const body = await log(request, "area-create");
      if (s.areas.some((a) => a.key === body.key)) return fail(409, "PRACTICE_AREA_EXISTS", "A practice area with this key already exists");
      s.areas.push({ id: 9, isActive: true, advocateCount: 0, ...body });
      return ok({ practiceArea: s.areas.at(-1) });
    }),
    http.patch(at("/practice-areas/:id"), async ({ request, params }) => {
      const body = await log(request, "area-update");
      s.areas = s.areas.map((a) => (a.id === Number(params.id) ? { ...a, ...body } : a));
      return ok({});
    }),
    http.get(at("/appointments"), async ({ request }) => {
      await log(request, "appointments");
      return ok(page([APPOINTMENT]));
    }),
    http.get(at("/appointments/:code"), ({ params }) =>
      params.code === APPOINTMENT.appointmentCode
        ? ok({ appointment: { ...APPOINTMENT, status: s.cancelled ? "CANCELLED" : APPOINTMENT.status, history: [{ event: "CREATED", status: "PENDING", by: "CLIENT", at: APPOINTMENT.requestedAt, reason: null }] } })
        : fail(404, "APPOINTMENT_NOT_FOUND", "Appointment not found")
    ),
    http.post(at("/appointments/:code/cancel"), async ({ request }) => {
      await log(request, "cancel");
      s.cancelled = true;
      return ok({});
    }),
    http.get(at("/complaints"), async ({ request }) => {
      await log(request, "complaints");
      return ok(page([s.complaint]));
    }),
    http.get(at("/complaints/:code"), () => ok({ complaint: adminComplaint() })),
    http.post(at("/complaints/:code/status"), async ({ request }) => {
      const { status, note } = await log(request, "complaint");
      Object.assign(s.complaint, { status, resolutionNote: note ?? null, handledBy: { fullName: "Admin Person" } });
      return ok({ complaint: adminComplaint() });
    }),
    http.get(at("/settings"), () => ok(settingsView())),
    http.put(at("/settings"), async ({ request }) => {
      const { expectedVersion, ...next } = await log(request, "settings");
      if (expectedVersion !== s.version) return fail(409, "SETTINGS_CHANGED", "These settings were changed by someone else.");
      s.settings = next;
      s.version = `${s.version}+`;
      return ok({ ...settingsView(), changed: [] });
    }),
  ];
  s.last = (name) => s.calls.filter((c) => c.name === name).at(-1);
  return s;
}
