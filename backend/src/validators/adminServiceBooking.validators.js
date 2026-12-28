// Validation for the Admin service booking APIs (Phase 6.8A): booking views, support
// actions and the booking cancellation setting.
//
//   GET /api/admin/service-bookings
//     page, pageSize (max 50), search (booking code, customer or provider name),
//     status, servicePublicId (catalog service), fromDate / toDate (scheduled date),
//     sortBy (createdAt | scheduledAt), sortOrder (asc | desc)
//   GET /api/admin/service-bookings/:bookingId
//   POST  /api/admin/service-bookings/:bookingId/cancel        { reason }
//   POST  /api/admin/service-bookings/:bookingId/complete      { finalAmount, reason }
//   PATCH /api/admin/service-bookings/:bookingId/final-amount  { finalAmount, reason }
//   PUT /api/admin/settings/service-booking   { cancelCutoffMinutes, expectedVersion }
//
// fromDate / toDate: a calendar date (YYYY-MM-DD, India time: the whole day from
// 00:00 to 23:59:59 +05:30) or an ISO 8601 date-time with a time zone.
const { z } = require('./common');
const { numericId, optionalPrice } = require('./adminService.validators');
const { BOOKING_STATUSES, MAX_PAGE_SIZE } = require('./serviceBooking.validators');
const { SETTING_LIMITS } = require('../services/serviceBooking.rules');

const IST_OFFSET = '+05:30';
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

// { from: Date (inclusive), to: Date (exclusive) } for one boundary value.
const dateBoundary = (name, end) =>
  z
    .string({ error: `${name} must be text` })
    .trim()
    .transform((v, ctx) => {
      let d;
      if (DATE_ONLY.test(v)) {
        const utc = new Date(`${v}T00:00:00Z`);
        // Rejects impossible dates such as 2026-02-30.
        const real = !Number.isNaN(utc.getTime()) && utc.toISOString().slice(0, 10) === v;
        d = real ? new Date(`${v}T00:00:00${IST_OFFSET}`) : new Date(NaN);
        // toDate=2026-12-20 includes the whole of that day.
        if (end && !Number.isNaN(d.getTime())) d = new Date(d.getTime() + DAY_MS);
      } else if (z.iso.datetime({ offset: true }).safeParse(v).success) {
        d = new Date(v);
        if (end) d = new Date(d.getTime() + 1); // inclusive upper bound
      } else {
        d = new Date(NaN);
      }
      if (Number.isNaN(d.getTime())) {
        ctx.addIssue({ code: 'custom', message: `${name} must be a date (YYYY-MM-DD) or an ISO 8601 date-time with a time zone` });
        return z.NEVER;
      }
      return d;
    });

const adminBookingListQuery = z
  .strictObject({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE, `pageSize can be at most ${MAX_PAGE_SIZE}`).default(20),
    search: z
      .string({ error: 'search must be text' })
      .trim()
      .max(100, 'search is too long (max 100 characters)')
      .optional()
      .transform((v) => (v ? v : undefined)),
    status: z.enum(BOOKING_STATUSES, { error: `status must be one of ${BOOKING_STATUSES.join(', ')}` }).optional(),
    servicePublicId: z.uuid('servicePublicId must be a service public id').optional(),
    fromDate: dateBoundary('fromDate', false).optional(),
    toDate: dateBoundary('toDate', true).optional(),
    sortBy: z.enum(['createdAt', 'scheduledAt'], { error: 'sortBy must be createdAt or scheduledAt' }).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc'], { error: 'sortOrder must be asc or desc' }).default('desc'),
  })
  .superRefine((q, ctx) => {
    if (q.fromDate && q.toDate && q.fromDate >= q.toDate) {
      ctx.addIssue({ code: 'custom', path: ['toDate'], message: 'toDate must not be before fromDate' });
    }
  });

const adminBookingParams = z.strictObject({ bookingId: numericId });

const actionReason = z
  .string({ error: 'reason is required' })
  .trim()
  .min(5, 'Write a reason (at least 5 characters)')
  .max(500, 'reason is too long (max 500 characters)');
const adminCancelBookingBody = z.strictObject({ reason: actionReason });
//   POST   .../resolve-dispute { reason, finalAmount? }   DELETE .../review { reason }
// finalAmount is required except for a FREE booking (the service checks this).
const adminBookingAmountBody = z.strictObject({ finalAmount: optionalPrice, reason: actionReason });

const [CUTOFF_MIN, CUTOFF_MAX] = SETTING_LIMITS.cancelCutoffMinutes;

// Only the accepted-booking cancellation cutoff can be changed here. expectedVersion is
// the `version` the GET returned: a save based on an older view is refused (409).
const bookingSettingsBody = z.strictObject({
  cancelCutoffMinutes: z
    .number({ error: 'cancelCutoffMinutes must be a whole number of minutes' })
    .int('cancelCutoffMinutes must be a whole number of minutes')
    .min(CUTOFF_MIN, `cancelCutoffMinutes must be at least ${CUTOFF_MIN}`)
    .max(CUTOFF_MAX, `cancelCutoffMinutes can be at most ${CUTOFF_MAX} (7 days)`),
  expectedVersion: z
    .string({ error: 'expectedVersion is required: send the version from GET /api/admin/settings/service-booking' })
    .regex(/^[a-f0-9]{16}$|^default$/, 'expectedVersion is not valid'),
});

module.exports = { adminBookingListQuery, adminBookingParams, adminCancelBookingBody, adminBookingAmountBody, bookingSettingsBody };
