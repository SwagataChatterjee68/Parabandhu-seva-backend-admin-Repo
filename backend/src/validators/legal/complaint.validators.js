// Request validation of the complaint APIs (Zod strictObject: unknown fields are refused).
const { z, pagination } = require('../common');
const { text, emptyQuery } = require('./legal.validators');
const { codeParams: appointmentParams } = require('./appointment.validators');
const { codeParams: caseParams } = require('./case.validators');

const CATEGORIES = ['NO_SHOW', 'CONDUCT', 'FEE', 'PRIVACY', 'FALSE_PROFILE', 'OTHER'];
const STATUSES = ['OPEN', 'IN_REVIEW', 'RESOLVED', 'REJECTED'];
const oneOf = (name, values) => z.enum(values, { error: `${name} must be one of ${values.join(', ')}` });
const code = z.string().trim().toUpperCase().regex(/^LP[A-HJ-NP-Z2-9]{8}$/, 'This is not a complaint code');
const codeParams = z.strictObject({ code });

const createBody = z
  .strictObject({
    appointmentCode: appointmentParams.shape.code.optional(),
    caseCode: caseParams.shape.code.optional(),
    category: oneOf('category', CATEGORIES),
    description: text(10, 3000),
  })
  .refine((v) => v.appointmentCode || v.caseCode, { path: ['appointmentCode'], message: 'Choose the appointment or the case' });
const ownListQuery = z.strictObject({ ...pagination });

const adminListQuery = z.strictObject({ status: oneOf('status', STATUSES).optional(), category: oneOf('category', CATEGORIES).optional(), code: code.optional(), ...pagination });
const statusBody = z
  .strictObject({ status: oneOf('status', STATUSES.slice(1)), note: text(5, 2000).optional() })
  .refine((v) => v.status === 'IN_REVIEW' || v.note, { path: ['note'], message: 'An answer for the client is required' })
  .refine((v) => v.status !== 'IN_REVIEW' || !v.note, { path: ['note'], message: 'Only a closed complaint has an answer' });

module.exports = { emptyQuery, codeParams, createBody, ownListQuery, adminListQuery, statusBody };
