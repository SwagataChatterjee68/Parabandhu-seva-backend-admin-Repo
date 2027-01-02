// /api/legal-documents - one document of a case or an appointment. The service finds it only
// for the client and the advocate it belongs to; for everyone else it is 404.
const express = require('express');
const { document } = require('../controllers/legal/case.controller');
const { requireUploadsOpen, readDocument } = require('../controllers/legal/legal.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser } = require('../middleware/auth');
const { legalUploadLimiter } = require('../middleware/rateLimiters');
const v = require('../validators/legal/case.validators');

const router = express.Router();
const byId = validate({ params: v.documentParams, query: v.emptyQuery });

router.use(authenticateUser);
router.get('/:publicId/content', byId, document.open);
router.get('/:publicId/versions', byId, document.versions);
router.post('/:publicId/versions', byId, legalUploadLimiter, requireUploadsOpen, readDocument, document.uploadVersion);
router.get('/:publicId/access-log', byId, document.accessLog);
router.delete('/:publicId', byId, document.remove);

module.exports = router;
