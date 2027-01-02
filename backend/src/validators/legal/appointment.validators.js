// Request validation of the appointment APIs (Zod strictObject: unknown fields, such as a fee
// sent by the app, are refused).
const { z, publicId, pagination } = require('../common');
const { numericId, text, moment, mode, notEmpty, emptyQuery } = require('./legal.validators');
const { MAX_RESCHEDULE_REASON } = require('../../services/legal/appointmentStatus.rules');

const code = z.string().trim().toUpperCase().regex(/^LA[A-HJ-NP-Z2-9]{8}$/, 'This is not an appointment code');
const codeParams = z.strictObject({ code });
const reason = text(5, 500);
// A POST without a body is the same as an empty one.
const optionalBody = (schema) => z.preprocess((v) => v ?? {}, schema);

// ---- Client -------------------------------------------------------------------------------------
const bookBody = z.strictObject({
  advocatePublicId: publicId,
  appointmentAt: moment,
  consultationType: mode,
  practiceAreaId: numericId.optional(),
  clientNote: z.string().trim().max(500, 'At most 500 characters').optional().transform((v) => v || undefined),
  isAdult: z.boolean(),
  consentVersion: z.string().trim().min(1).max(20),
  idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9._:-]{8,64}$/, 'Use 8-64 letters, digits, dots, colons, hyphens or underscores'),
});

const STATUSES = ['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];
const filters = {
  view: z.enum(['ALL', 'UPCOMING', 'HISTORY'], { error: 'view must be ALL, UPCOMING or HISTORY' }).default('ALL'),
  status: z.enum(STATUSES, { error: `status must be one of ${STATUSES.join(', ')}` }).optional(),
  ...pagination,
};
const listQuery = z.strictObject(filters);
const cancelBody = optionalBody(z.strictObject({ reason: z.string().trim().max(500).optional().transform((v) => v || undefined) }));
const rescheduleBody = z.strictObject({
  appointmentAt: moment,
  reason: z.string().trim().max(MAX_RESCHEDULE_REASON, `At most ${MAX_RESCHEDULE_REASON} characters`).optional().transform((v) => v || undefined),
});

// ---- Advocate -----------------------------------------------------------------------------------
const isMeetingLink = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.');
  } catch {
    return false;
  }
};
const meetingUrl = z.string().trim().max(500).refine(isMeetingLink, 'Use a full link that starts with https://');
const confirmBody = optionalBody(z.strictObject({ meetingUrl: meetingUrl.optional(), joiningNote: text(2, 500).optional() }));
const rejectBody = z.strictObject({ reason });
const needsReason = (when) => [(v) => !when(v) || v.reason, { path: ['reason'], message: 'A reason is required' }];
const statusBody = z
  .strictObject({ action: z.enum(['CANCEL', 'COMPLETE', 'NO_SHOW'], { error: 'action must be CANCEL, COMPLETE or NO_SHOW' }), reason: reason.optional() })
  .refine(...needsReason((v) => v.action === 'CANCEL'))
  .refine((v) => v.action === 'CANCEL' || !v.reason, { path: ['reason'], message: 'Only a cancellation has a reason' });
const rescheduleDecisionBody = z
  .strictObject({ decision: z.enum(['ACCEPT', 'REJECT'], { error: 'decision must be ACCEPT or REJECT' }), reason: reason.optional() })
  .refine(...needsReason((v) => v.decision === 'REJECT'))
  .refine((v) => v.decision === 'REJECT' || !v.reason, { path: ['reason'], message: 'Only a rejection has a reason' });
const consultationBody = z
  .strictObject({
    meetingUrl: meetingUrl.nullable().optional(),
    joiningNote: text(2, 500).nullable().optional(),
    sharedSummary: text(2, 5000).nullable().optional(),
    nextSteps: text(2, 5000).nullable().optional(),
    privateNote: text(2, 5000).nullable().optional(),
  })
  .refine(notEmpty, 'Send at least one field');

// ---- Admin --------------------------------------------------------------------------------------
const date = z.iso.date('Use a date like 2027-01-31');
const adminListQuery = z
  .strictObject({ ...filters, code: code.optional(), advocatePublicId: publicId.optional(), from: date.optional(), to: date.optional() })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { path: ['to'], message: 'to must not be before from' });
const adminCancelBody = z.strictObject({ reason });

module.exports = {
  emptyQuery,
  codeParams,
  bookBody,
  listQuery,
  cancelBody,
  rescheduleBody,
  confirmBody,
  rejectBody,
  statusBody,
  rescheduleDecisionBody,
  consultationBody,
  adminListQuery,
  adminCancelBody,
};
