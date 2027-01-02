// /api/legal-complaints - complaints of a client about an own appointment or case. They work
// while the public Legal switches are off: old appointments can still need help.
const express = require('express');
const controller = require('../controllers/legal/complaint.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser } = require('../middleware/auth');
const v = require('../validators/legal/complaint.validators');

const router = express.Router();

router.use(authenticateUser);
router.get('/', validate({ query: v.ownListQuery }), controller.listOwn);
router.post('/', validate({ body: v.createBody }), controller.create);
router.get('/:code', validate({ params: v.codeParams, query: v.emptyQuery }), controller.getOwn);

module.exports = router;
