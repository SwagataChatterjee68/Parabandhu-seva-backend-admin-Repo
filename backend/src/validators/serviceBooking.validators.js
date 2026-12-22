// Validation for service bookings (Phase 6.8).
//
// Create (POST /api/services/:publicId/bookings), body:
//   providerPublicId  the provider's public id from the discovery results (users.public_id).
//                     The server finds that provider's listing for this catalog service itself.
//   addressId         one of the customer's own saved addresses (must have a map location)
//   scheduledAt       ISO 8601 date-time WITH a time zone, e.g. 2026-12-20T10:30:00+05:30
//   customerNote      optional problem description (max 1000)
//   idempotencyKey    optional, 8-64 of A-Z a-z 0-9 _ - : sending the same key again returns
//                     the booking already created instead of creating a second one
//
// Deliberately NOT accepted (strict objects reject them): customerId / userId, listing or
// service ids, price, amount, currency, status, commission - all of these come from the server.
const { z } = require('./common');
const { numericId } = require('./adminService.validators');

const BOOKING_STATUSES = ['REQUESTED', 'ACCEPTED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED'];
const MAX_PAGE_SIZE = 50;

const reason = (name) =>
  z
    .string({ error: `${name} must be text` })
    .trim()
    .max(500, `${name} is too long (max 500 characters)`)
    .optional()
    .transform((v) => (v === '' || v === undefined ? null : v));

const scheduledAt = z
  .string({ error: 'scheduledAt is required' })
  .trim()
  .pipe(z.iso.datetime({ offset: true, error: 'scheduledAt must be an ISO 8601 date-time with a time zone, e.g. 2026-12-20T10:30:00+05:30' }))
  .transform((v) => new Date(v));

const createBookingBody = z.strictObject({
  providerPublicId: z.uuid('providerPublicId must be a provider public id'),
  addressId: numericId,
  scheduledAt,
  customerNote: z
    .string({ error: 'customerNote must be text' })
    .trim()
    .max(1000, 'customerNote is too long (max 1000 characters)')
    .optional()
    .transform((v) => (v === '' || v === undefined ? null : v)),
  idempotencyKey: z
    .string({ error: 'idempotencyKey must be text' })
    .regex(/^[A-Za-z0-9_-]{8,64}$/, 'idempotencyKey must be 8-64 letters, digits, _ or -')
    .optional(),
});

const dateFilter = (name) => z.iso.datetime({ offset: true, error: `${name} must be an ISO 8601 date-time with a time zone` }).transform((v) => new Date(v));

const bookingListQuery = z
  .strictObject({
    status: z.enum(BOOKING_STATUSES, { error: `status must be one of ${BOOKING_STATUSES.join(', ')}` }).optional(),
    scheduledFrom: dateFilter('scheduledFrom').optional(),
    scheduledTo: dateFilter('scheduledTo').optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE, `pageSize can be at most ${MAX_PAGE_SIZE}`).default(20),
  })
  .superRefine((q, ctx) => {
    if (q.scheduledFrom && q.scheduledTo && q.scheduledFrom > q.scheduledTo) {
      ctx.addIssue({ code: 'custom', path: ['scheduledTo'], message: 'scheduledTo must not be before scheduledFrom' });
    }
  });

const bookingParams = z.strictObject({ bookingId: numericId });
const emptyQuery = z.strictObject({});
const emptyBody = z.strictObject({});
const rejectBookingBody = z.strictObject({ reason: reason('reason') });
const cancelBookingBody = z.strictObject({ reason: reason('reason') });
const progressBookingBody = z.strictObject({
  note: z
    .string({ error: 'note is required' })
    .trim()
    .min(1, 'Progress note is required')
    .max(500, 'note is too long (max 500 characters)'),
});

module.exports = {
  BOOKING_STATUSES,
  MAX_PAGE_SIZE,
  createBookingBody,
  bookingListQuery,
  bookingParams,
  emptyQuery,
  emptyBody,
  rejectBookingBody,
  cancelBookingBody,
  progressBookingBody,
};
