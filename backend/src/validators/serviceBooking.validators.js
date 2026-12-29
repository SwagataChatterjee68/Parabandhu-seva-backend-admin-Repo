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
const { numericId, optionalPrice } = require('./adminService.validators');
const { latitude, longitude, isNullIsland } = require('./geo');
const { BOOKING_GROUPS } = require('../services/serviceBooking.rules');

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

const listQuery = (extra) => z
  .strictObject({
    ...extra,
    group: z.enum(Object.keys(BOOKING_GROUPS), { error: `group must be one of ${Object.keys(BOOKING_GROUPS).join(', ')}` }).optional(),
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
    if (q.group && q.status) ctx.addIssue({ code: 'custom', path: ['group'], message: 'Send either group or status, not both' });
  });
const bookingListQuery = listQuery({});
// needsReview=true: completed bookings the customer has not rated yet.
const customerBookingListQuery = listQuery({ needsReview: z.enum(['true'], { error: 'needsReview can only be true' }).transform(() => true).optional() });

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

// finalAmount is required except for a FREE booking (the service checks this).
const completeBookingBody = z.strictObject({ finalAmount: optionalPrice, note: reason('note') });
const providerCancelBookingBody = z.strictObject({
  reason: z
    .string({ error: 'reason is required' })
    .trim()
    .min(1, 'Tell the customer why you are cancelling')
    .max(500, 'reason is too long (max 500 characters)'),
});

// scheduledAt (optional): the time shown to the provider; 409 when the customer moved it since.
const acceptBookingBody = z.strictObject({ scheduledAt: scheduledAt.optional() });
const rescheduleBookingBody = z.strictObject({ scheduledAt });
const reviewBookingBody = z.strictObject({
  rating: z.number({ error: 'rating must be a number from 1 to 5' }).int('rating must be a whole number').min(1, 'rating must be 1 to 5').max(5, 'rating must be 1 to 5'),
  comment: z
    .string({ error: 'comment must be text' })
    .trim()
    .max(1000, 'comment is too long (max 1000 characters)')
    .nullish()
    .transform((v) => v || null),
});
const quoteBody = z
  .strictObject({ amount: optionalPrice, details: reason('details') })
  .refine((b) => Number(b.amount) > 0, { path: ['amount'], message: 'amount must be more than 0' });
const quoteDecisionBody = z.strictObject({
  quoteId: numericId,
  decision: z.enum(['ACCEPT', 'REJECT'], { error: 'decision must be ACCEPT or REJECT' }),
});
const disputeBookingBody = z.strictObject({
  reason: z.string({ error: 'reason is required' }).trim().min(10, 'Describe the problem (at least 10 characters)').max(500, 'reason is too long (max 500 characters)'),
});
// Without a cursor: the latest messages. afterId: newer ones (polling). beforeId: older ones.
const messageListQuery = z
  .strictObject({
    afterId: numericId.optional(),
    beforeId: numericId.optional(),
    limit: z.coerce.number().int().min(1).max(100, 'limit can be at most 100').default(50),
  })
  .refine((q) => !(q.afterId && q.beforeId), { path: ['beforeId'], message: 'Use afterId or beforeId, not both' });
const sendMessageBody = z.strictObject({
  body: z.string({ error: 'body is required' }).trim().min(1, 'Write a message').max(1000, 'The message is too long (max 1000 characters)'),
});
const locationBody = z
  .strictObject({ latitude: latitude(), longitude: longitude() })
  .refine((b) => !isNullIsland(b.latitude, b.longitude), { path: ['latitude'], message: 'No valid GPS position' });
const readMessagesBody = z.strictObject({ messageId: numericId });
const clockTime = z
  .string({ error: 'time must be HH:MM' })
  .regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, 'time must be HH:MM, e.g. 09:00 (24:00 = end of the day)')
  .transform((v) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3)));
// Replaces the whole week. An empty list: bookable at any time. A day left out: closed.
const workingHoursBody = z
  .strictObject({
    days: z
      .array(
        z
          .strictObject({
            weekday: z.number({ error: 'weekday must be 0 (Sunday) to 6 (Saturday)' }).int().min(0).max(6, 'weekday must be 0 (Sunday) to 6 (Saturday)'),
            start: clockTime,
            end: clockTime,
          })
          .refine((d) => d.start < d.end, { path: ['end'], message: 'end must be after start' })
      )
      .max(7),
  })
  .refine((b) => new Set(b.days.map((d) => d.weekday)).size === b.days.length, { path: ['days'], message: 'Each weekday can be given once' });
const availableTimesQuery = z.strictObject({ date: z.iso.date({ error: 'date must be YYYY-MM-DD' }) });
const cashSummaryQuery = z.strictObject({ scheduledFrom: dateFilter('scheduledFrom').optional(), scheduledTo: dateFilter('scheduledTo').optional() });
const providerReviewsParams = z.strictObject({ publicId: z.uuid('publicId must be a provider public id') });
const providerReviewsQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
});

module.exports = {
  BOOKING_STATUSES,
  MAX_PAGE_SIZE,
  createBookingBody,
  bookingListQuery,
  customerBookingListQuery,
  bookingParams,
  emptyQuery,
  emptyBody,
  rejectBookingBody,
  cancelBookingBody,
  progressBookingBody,
  completeBookingBody,
  providerCancelBookingBody,
  acceptBookingBody,
  rescheduleBookingBody,
  reviewBookingBody,
  quoteBody,
  quoteDecisionBody,
  disputeBookingBody,
  messageListQuery,
  sendMessageBody,
  readMessagesBody,
  locationBody,
  workingHoursBody,
  availableTimesQuery,
  cashSummaryQuery,
  providerReviewsParams,
  providerReviewsQuery,
};
