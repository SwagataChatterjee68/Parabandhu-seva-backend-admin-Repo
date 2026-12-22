// /api/roles - public catalog of application roles
const express = require('express');
const controller = require('../controllers/role.controller');

const router = express.Router();

router.get('/', controller.listRoles);

module.exports = router;
