// Request validation of the case and document APIs (Zod strictObject: unknown fields are refused).
const { z, publicId, pagination } = require('../common');
const { numericId, text, moment, notEmpty, emptyQuery } = require('./legal.validators');
const { codeParams: appointmentParams } = require('./appointment.validators');
const { CASE_TYPES } = require('../../services/legal/caseStatus.rules');

const oneOf = (name, values) => z.enum(values, { error: `${name} must be one of ${values.join(', ')}` });
const code = z.string().trim().toUpperCase().regex(/^LC[A-HJ-NP-Z2-9]{8}$/, 'This is not a case code');
const codeParams = z.strictObject({ code });
const itemParams = z.strictObject({ code, id: numericId });
const optionalReason = z.string().trim().max(500, 'At most 500 characters').optional().transform((v) => v || undefined);

// ---- Cases --------------------------------------------------------------------------------------
const caseType = oneOf('caseType', CASE_TYPES);
const court = z
  .strictObject({
    name: text(2, 180).nullable().optional(),
    caseNo: text(1, 80).nullable().optional(),
    // 16 letters and digits. Often written with hyphens or spaces.
    cnrNumber: z
      .string()
      .transform((v) => v.replace(/[\s-]/g, '').toUpperCase())
      .pipe(z.string().regex(/^[A-Z0-9]{16}$/, 'A CNR number has 16 letters and digits'))
      .nullable()
      .optional(),
  })
  .refine(notEmpty, 'Send at least one court detail');
const details = { title: text(3, 180), practiceAreaId: numericId, caseType };
const proposeBody = z.strictObject({ appointmentCode: appointmentParams.shape.code, ...details, description: text(2, 5000).nullable().optional(), court: court.optional() });
const editBody = z
  .strictObject({
    title: details.title.optional(),
    practiceAreaId: numericId.optional(),
    caseType: caseType.optional(),
    description: text(2, 5000).nullable().optional(),
    court: court.optional(),
  })
  .refine(notEmpty, 'Send at least one field');

const STATUSES = ['PROPOSED', 'ACTIVE', 'ON_HOLD', 'CLOSED', 'DECLINED', 'WITHDRAWN'];
const listQuery = z.strictObject({
  view: oneOf('view', ['ALL', 'OPEN', 'ENDED']).default('ALL'),
  status: oneOf('status', STATUSES).optional(),
  caseType: caseType.optional(),
  ...pagination,
});
const decisionBody = z
  .strictObject({ decision: oneOf('decision', ['ACCEPT', 'DECLINE']), consentVersion: z.string().trim().min(1).max(20).optional(), reason: optionalReason })
  .refine((v) => v.decision !== 'ACCEPT' || v.consentVersion, { path: ['consentVersion'], message: 'Accepting needs the version of the terms' })
  .refine((v) => v.decision !== 'ACCEPT' || !v.reason, { path: ['reason'], message: 'Only declining has a reason' });
const closeBody = z.preprocess((v) => v ?? {}, z.strictObject({ reason: optionalReason }));
const statusBody = z
  .strictObject({ action: oneOf('action', ['WITHDRAW', 'HOLD', 'RESUME', 'CLOSE']), note: z.string().trim().max(2000, 'At most 2000 characters').optional().transform((v) => v || undefined) })
  .refine((v) => v.action !== 'CLOSE' || (v.note && v.note.length >= 5), { path: ['note'], message: 'A closing note is required' })
  .refine((v) => v.action === 'CLOSE' || !v.note || v.note.length <= 500, { path: ['note'], message: 'At most 500 characters' });

// ---- Hearings -----------------------------------------------------------------------------------
const hearingAt = moment.refine((v) => v.getUTCFullYear() >= 1950 && v.getUTCFullYear() <= 2100, 'Enter a real hearing date');
const purpose = text(2, 255).nullable().optional();
const courtRoom = text(1, 80).nullable().optional();
const hearingBody = z.strictObject({ hearingAt, purpose, courtRoom });
const hearingUpdateBody = z
  .strictObject({
    hearingAt: hearingAt.optional(),
    purpose,
    courtRoom,
    status: oneOf('status', ['COMPLETED', 'ADJOURNED', 'CANCELLED']).optional(),
    result: text(2, 5000).nullable().optional(),
    nextHearing: hearingBody.optional(),
  })
  .refine(notEmpty, 'Send at least one field')
  .refine((v) => !v.nextHearing || ['COMPLETED', 'ADJOURNED'].includes(v.status), { path: ['nextHearing'], message: 'Only together with COMPLETED or ADJOURNED' })
  .refine((v) => !v.status || !v.hearingAt, { path: ['hearingAt'], message: 'Use nextHearing for the new date' });

// ---- Notes --------------------------------------------------------------------------------------
const visibility = oneOf('visibility', ['SHARED', 'PRIVATE']);
const notesQuery = z.strictObject({ visibility: visibility.optional(), ...pagination });
const noteBody = z.strictObject({ visibility, body: text(1, 5000) }); // no default: the author must choose who reads it

// ---- Documents ------------------------------------------------------------------------------------
const CATEGORIES = ['IDENTITY', 'EVIDENCE', 'COURT_ORDER', 'PETITION', 'AGREEMENT', 'NOTICE', 'OTHER'];
const about = { category: oneOf('category', CATEGORIES), title: text(2, 180) };
// The details are in the query because the body is the file.
const clientUploadQuery = z.strictObject({ ...about, visibility: z.literal('SHARED', { error: 'Your documents are always shared with the advocate' }).default('SHARED') });
const advocateUploadQuery = z.strictObject({ ...about, visibility });
const documentParams = z.strictObject({ publicId });

module.exports = {
  emptyQuery,
  appointmentParams,
  codeParams,
  itemParams,
  proposeBody,
  editBody,
  listQuery,
  decisionBody,
  closeBody,
  statusBody,
  hearingBody,
  hearingUpdateBody,
  notesQuery,
  noteBody,
  clientUploadQuery,
  advocateUploadQuery,
  documentParams,
};
