// /api/advocate-appointments - the client's own appointments. Booking and asking for another
// time answer 404 LEGAL_SERVICES_DISABLED while the booking switch is off (the default).
const express = require('express');
const { client } = require('../controllers/legal/appointment.controller');
const { client: cases } = require('../controllers/legal/case.controller');
const { requireUploadsOpen, readDocument } = require('../controllers/legal/legal.controller');
const { legalUploadLimiter } = require('../middleware/rateLimiters');
const { validate } = require('../middleware/validate');
const { authenticateUser } = require('../middleware/auth');
const v = require('../validators/legal/appointment.validators');
const { clientUploadQuery } = require('../validators/legal/case.validators');

const router = express.Router();

router.use(authenticateUser);
router.post('/', validate({ body: v.bookBody }), client.book);
router.get('/', validate({ query: v.listQuery }), client.list);
router.get('/:code', validate({ params: v.codeParams, query: v.emptyQuery }), client.get);
router.post('/:code/cancel', validate({ params: v.codeParams, body: v.cancelBody }), client.cancel);
router.post('/:code/reschedule', validate({ params: v.codeParams, body: v.rescheduleBody }), client.requestReschedule);
router.delete('/:code/reschedule', validate({ params: v.codeParams }), client.withdrawReschedule);
router.get('/:code/documents', validate({ params: v.codeParams, query: v.emptyQuery }), cases.listAppointmentDocuments);
router.post('/:code/documents', validate({ params: v.codeParams, query: clientUploadQuery }), legalUploadLimiter, requireUploadsOpen, readDocument, cases.uploadAppointmentDocument);

module.exports = router;
