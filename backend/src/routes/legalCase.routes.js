// /api/legal-cases - the client's own cases. Accepting a proposal answers 404
// LEGAL_SERVICES_DISABLED while the booking switch is off (the default). Uploading answers
// 503 UPLOADS_DISABLED until the scanner, the key and the storage are set up.
const express = require('express');
const { client } = require('../controllers/legal/case.controller');
const { requireUploadsOpen, readDocument } = require('../controllers/legal/legal.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser } = require('../middleware/auth');
const { legalUploadLimiter } = require('../middleware/rateLimiters');
const v = require('../validators/legal/case.validators');

const router = express.Router();
const read = (query = v.emptyQuery) => validate({ params: v.codeParams, query });
const write = (body) => validate({ params: v.codeParams, body });

router.use(authenticateUser);
router.get('/', validate({ query: v.listQuery }), client.list);
router.get('/:code', read(), client.get);
router.post('/:code/decision', write(v.decisionBody), client.decide);
router.post('/:code/close', write(v.closeBody), client.close);
router.get('/:code/events', read(), client.events);
router.get('/:code/hearings', read(), client.listHearings);
router.get('/:code/notes', read(v.notesQuery), client.listNotes);
router.post('/:code/notes', write(v.noteBody), client.addNote);
router.delete('/:code/notes/:id', validate({ params: v.itemParams }), client.removeNote);
router.get('/:code/documents', read(), client.listDocuments);
router.post('/:code/documents', read(v.clientUploadQuery), legalUploadLimiter, requireUploadsOpen, readDocument, client.uploadDocument);

module.exports = router;
