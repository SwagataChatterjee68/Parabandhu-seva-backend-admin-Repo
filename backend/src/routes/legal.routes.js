// /api/legal - general Legal Services information for any signed-in user.
const express = require('express');
const controller = require('../controllers/legal/legal.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser } = require('../middleware/auth');
const { emptyQuery } = require('../validators/legal/legal.validators');

const router = express.Router();

router.use(authenticateUser);
router.get('/config', validate({ query: emptyQuery }), controller.getConfig);
router.get('/practice-areas', validate({ query: emptyQuery }), controller.listPracticeAreas);

module.exports = router;
