const express = require('express');
const { getHealth, getDbHealth } = require('../controllers/health.controller');

const router = express.Router();

// GET /api/health
router.get('/', getHealth);

// GET /api/health/db
router.get('/db', getDbHealth);

module.exports = router;
