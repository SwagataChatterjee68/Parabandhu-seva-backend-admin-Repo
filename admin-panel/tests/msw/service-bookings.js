import { http, HttpResponse } from "msw";
import { API } from "./server";

export const SVC_AC = "22222222-2222-4222-8222-000000000001";
export const SVC_PLUMB = "22222222-2222-4222-8222-000000000002";
const pub = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;

const STATUSES = ["REQUESTED", "ACCEPTED", "REJECTED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "DISPUTED"];

const pricing = (over = {}) => ({ pricingModel: "FIXED", listedPrice: "499.00", currency: "INR", quotedAmount: null, finalAmount: null, ...over });
const provider = { publicId: pub(601), fullName: "Mohan Kumar", deleted: false, displayName: "Mohan AC Works", verificationStatus: "APPROVED" };

export const BOOKING_ITEMS = [
  {
    id: 2,
    bookingCode: "PBS-CCCC-DDDD-02",
    status: "ACCEPTED",
    scheduledAt: "2026-12-21T05:00:00.000Z",
    service: { publicId: SVC_PLUMB, name: "Plumbing", categoryName: "Home Repairs", listingTitle: "Plumbing by Mohan", source: "snapshot" },
    customer: { publicId: pub(501), fullName: "Ritika Sen", deleted: false },
    provider,
    pricing: pricing(),
    createdAt: "2026-12-15T11:00:00.000Z",
    updatedAt: "2026-12-15T12:00:00.000Z",
  },
  {
    id: 1,
    bookingCode: "PBS-AAAA-BBBB-01",
    status: "REQUESTED",
    scheduledAt: "2026-12-20T05:00:00.000Z",
    service: { publicId: SVC_AC, name: "AC Repair", categoryName: "Home Appliances", listingTitle: "AC Repair by Mohan", source: "snapshot" },
    customer: { publicId: pub(501), fullName: "Ritika Sen", deleted: false },
    provider,
    pricing: pricing({ pricingModel: "HOURLY", listedPrice: "300.00" }),
    createdAt: "2026-12-15T10:00:00.000Z",
    updatedAt: "2026-12-15T10:00:00.000Z",
  },
  {
    id: 3,
    bookingCode: "PBS-EEEE-FFFF-03",
    status: "CANCELLED",
    scheduledAt: "2026-12-19T20:00:00.000Z",
    service: { publicId: SVC_AC, name: "AC Repair", categoryName: "Home Appliances", listingTitle: "AC Repair by Mohan", source: "snapshot" },
    customer: { publicId: pub(502), fullName: null, deleted: true },
    provider,
    pricing: pricing({ pricingModel: "QUOTE", listedPrice: null }),
    createdAt: "2026-12-14T09:00:00.000Z",
    updatedAt: "2026-12-14T10:00:00.000Z",
  },
];

export const BOOKING_DETAIL = {
  booking: {
    ...BOOKING_ITEMS[0],
    customer: { publicId: pub(501), fullName: "Ritika Sen", deleted: false, accountStatus: "ACTIVE" },
    statusReason: null,
    respondedAt: "2026-12-15T12:00:00.000Z",
    cancelledAt: null,
    cancelledBy: null,
    customerNote: "Kitchen sink is leaking",
  },
  serviceSnapshot: {
    catalog: { publicId: SVC_PLUMB, name: "Plumbing", slug: "plumbing" },
    category: { name: "Home Repairs" },
    listing: { title: "Plumbing by Mohan", serviceType: "HOME_VISIT" },
    provider: { publicId: pub(601), displayName: "Mohan Kumar" },
    pricing: { pricingModel: "FIXED", basePrice: "499.00", currency: "INR" },
    capturedAt: "2026-12-15T11:00:00.000Z",
  },
  addressSnapshot: {
    label: "HOME",
    contactName: "Ritika Sen",
    contactPhone: "+919800000501",
    addressLine1: "12 Lake Road",
    addressLine2: "Salt Lake",
    landmark: "Near park",
    city: "Kolkata",
    district: "North 24 Parganas",
    state: "West Bengal",
    postalCode: "700091",
    countryCode: "IN",
    latitude: 22.58,
    longitude: 88.41,
    formattedAddress: "12 Lake Road, Salt Lake, Kolkata, West Bengal 700091",
    capturedAt: "2026-12-15T11:00:00.000Z",
  },
  events: [
    { id: 10, eventType: "BOOKING_CREATED", fromStatus: null, toStatus: "REQUESTED", actorRole: "CUSTOMER", actor: { publicId: pub(501), fullName: "Ritika Sen", deleted: false }, reason: null, createdAt: "2026-12-15T11:00:00.000Z" },
    { id: 11, eventType: "BOOKING_ACCEPTED", fromStatus: "REQUESTED", toStatus: "ACCEPTED", actorRole: "SERVICE_PROVIDER", actor: { publicId: pub(601), fullName: "Mohan Kumar", deleted: false }, reason: null, createdAt: "2026-12-15T12:00:00.000Z" },
    { id: 12, eventType: "BOOKING_CANCELLED", fromStatus: "ACCEPTED", toStatus: "CANCELLED", actorRole: "CUSTOMER", actor: { publicId: null, fullName: null, deleted: true }, reason: "Plans changed", createdAt: "2026-12-15T13:00:00.000Z" },
  ],
};

/**
 * In-memory stand-in for GET /api/admin/service-bookings and /:bookingId.
 * Records every list query so tests can check what the page asked for.
 * @param {{ items?: object[], listError?: object, detail?: object, detailError?: object, actionError?: object }} [opts]
 */
export function serviceBookingsBackend({ items = BOOKING_ITEMS, listError = null, detail = BOOKING_DETAIL, detailError = null, actionError = null } = {}) {
  const calls = { list: [], detail: [], actions: [] };
  let current = detail;
  const answer = (action, change) => async ({ request, params }) => {
    const body = await request.json();
    calls.actions.push({ action, bookingId: params.bookingId, body });
    if (actionError) return HttpResponse.json(actionError.body, { status: actionError.status });
    current = { ...current, booking: { ...current.booking, ...change(body) } };
    return HttpResponse.json({ success: true, message: "OK", data: current });
  };
  const completed = (body) => ({ status: "COMPLETED", pricing: { ...current.booking.pricing, finalAmount: body.finalAmount } });
  const handlers = [
    http.get(`${API}/admin/service-bookings`, ({ request }) => {
      const query = Object.fromEntries(new URL(request.url).searchParams.entries());
      calls.list.push(query);
      if (listError) return HttpResponse.json(listError.body, { status: listError.status });
      const page = Number(query.page || 1);
      const pageSize = Number(query.pageSize || 20);
      const search = (query.search || "").toLowerCase();
      let rows = items.filter(
        (b) =>
          (!query.servicePublicId || b.service?.publicId === query.servicePublicId) &&
          (!search || b.bookingCode.toLowerCase().includes(search) || (b.customer?.fullName || "").toLowerCase().includes(search))
      );
      const statusCounts = Object.fromEntries(STATUSES.map((s) => [s, rows.filter((b) => b.status === s).length]));
      if (query.status) rows = rows.filter((b) => b.status === query.status);
      return HttpResponse.json({
        success: true,
        message: "Service bookings",
        data: { items: rows.slice((page - 1) * pageSize, page * pageSize), statusCounts, pagination: { page, pageSize, total: rows.length } },
      });
    }),
    http.get(`${API}/admin/service-bookings/:bookingId`, ({ params }) => {
      calls.detail.push(params.bookingId);
      if (detailError) return HttpResponse.json(detailError.body, { status: detailError.status });
      return HttpResponse.json({ success: true, message: "Service booking", data: current });
    }),
    http.post(`${API}/admin/service-bookings/:bookingId/cancel`, answer("cancel", (body) => ({ status: "CANCELLED", cancelledBy: "ADMIN", statusReason: body.reason }))),
    http.post(`${API}/admin/service-bookings/:bookingId/complete`, answer("complete", completed)),
    http.patch(`${API}/admin/service-bookings/:bookingId/final-amount`, answer("final-amount", completed)),
    http.post(`${API}/admin/service-bookings/:bookingId/resolve-dispute`, answer("resolve-dispute", completed)),
    http.delete(`${API}/admin/service-bookings/:bookingId/review`, answer("remove-review", () => ({ review: null }))),
    http.get(`${API}/admin/services`, () =>
      HttpResponse.json({
        success: true,
        message: "Services",
        data: {
          items: [
            { publicId: SVC_AC, name: "AC Repair" },
            { publicId: SVC_PLUMB, name: "Plumbing" },
          ],
          pagination: { page: 1, pageSize: 100, total: 2 },
        },
      })
    ),
  ];
  return { handlers, calls };
}

export const DEFAULT_BOOKING_SETTINGS = { minLeadMinutes: 30, maxAdvanceDays: 30, cancelCutoffMinutes: 60, maxOpenRequests: 10 };

/**
 * In-memory stand-in for GET/PUT /api/admin/settings/service-booking, including the
 * version check (a stale expectedVersion answers 409 SETTINGS_CHANGED).
 * @param {{ canEdit?: boolean, stored?: object | null, putError?: object, changedElsewhere?: boolean }} [opts]
 */
export function bookingSettingsBackend({ canEdit = true, stored = null, putError = null, changedElsewhere = false } = {}) {
  let current = stored ? { ...stored } : null;
  let version = stored ? "aaaaaaaaaaaaaaaa" : "default";
  let saves = 0;
  const calls = { get: 0, put: [] };

  const view = (changed) => ({
    settings: { ...DEFAULT_BOOKING_SETTINGS, ...(current ?? {}) },
    source: current ? "stored" : "default",
    invalidStoredValue: false,
    defaults: DEFAULT_BOOKING_SETTINGS,
    limits: { cancelCutoffMinutes: { min: 0, max: 10080 } },
    editableKeys: ["cancelCutoffMinutes"],
    pendingCancellationAllowed: true,
    version,
    updatedAt: current ? "2026-12-16T12:00:00.000Z" : null,
    updatedBy: current ? { fullName: "Asha Roy" } : null,
    canEdit,
    ...(changed ? { changed } : {}),
  });

  const handlers = [
    http.get(`${API}/admin/settings/service-booking`, () => {
      calls.get += 1;
      return HttpResponse.json({ success: true, message: "Service booking settings", data: view() });
    }),
    http.put(`${API}/admin/settings/service-booking`, async ({ request }) => {
      const body = await request.json();
      calls.put.push(body);
      if (putError) return HttpResponse.json(putError.body, { status: putError.status });
      if (changedElsewhere && calls.put.length === 1) {
        // Someone else saved after this page was loaded.
        current = { cancelCutoffMinutes: 45 };
        version = "bbbbbbbbbbbbbbbb";
      }
      if (body.expectedVersion !== version) {
        return HttpResponse.json(
          {
            success: false,
            message: "These settings were changed by someone else after you opened them. Reload to see the current values, then save again.",
            code: "SETTINGS_CHANGED",
          },
          { status: 409 }
        );
      }
      const before = { ...DEFAULT_BOOKING_SETTINGS, ...(current ?? {}) };
      current = { ...(current ?? {}), cancelCutoffMinutes: body.cancelCutoffMinutes };
      saves += 1;
      version = `c${String(saves).padStart(15, "0")}`;
      const changed = before.cancelCutoffMinutes === body.cancelCutoffMinutes ? [] : ["cancelCutoffMinutes"];
      return HttpResponse.json({ success: true, message: "Service booking settings saved", data: view(changed) });
    }),
  ];
  return { handlers, calls };
}
