const { z } = require('./common');
const { numericId } = require('./adminService.validators');
const { DOCUMENT_TYPES } = require('../services/upload.service');

const documentTypeParams = z.strictObject({ documentType: z.enum(DOCUMENT_TYPES, { error: `documentType must be one of ${DOCUMENT_TYPES.join(', ')}` }) });
const documentParams = z.strictObject({ documentId: numericId });
const providerParams = z.strictObject({ userPublicId: z.uuid('userPublicId must be a user public id') });
const documentDecisionBody = z.strictObject({
  decision: z.enum(['APPROVE', 'REJECT'], { error: 'decision must be APPROVE or REJECT' }),
  note: z
    .string({ error: 'note must be text' })
    .trim()
    .max(300, 'note is too long (max 300 characters)')
    .optional()
    .transform((v) => v || null),
});

module.exports = { documentTypeParams, documentParams, providerParams, documentDecisionBody };
