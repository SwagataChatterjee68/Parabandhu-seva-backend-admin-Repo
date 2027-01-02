// /api/advocates - for signed-in users only. Every route answers 404 LEGAL_SERVICES_DISABLED
// until the directory (or booking, for slots) is opened with the written legal opinion.
const express = require('express');
const controller = require('../controllers/legal/advocateDirectory.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser } = require('../middleware/auth');
const { emptyQuery, searchQuery, datesQuery, slotsQuery, publicIdParams } = require('../validators/legal/legal.validators');

const router = express.Router();

router.use(authenticateUser);
router.get('/', validate({ query: searchQuery }), controller.search);
router.get('/:publicId', validate({ params: publicIdParams, query: emptyQuery }), controller.getProfile);
router.get('/:publicId/dates', validate({ params: publicIdParams, query: datesQuery }), controller.getDates);
router.get('/:publicId/slots', validate({ params: publicIdParams, query: slotsQuery }), controller.getSlots);

module.exports = router;
