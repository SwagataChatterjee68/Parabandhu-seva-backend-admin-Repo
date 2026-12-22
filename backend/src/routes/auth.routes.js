// /api/auth - mobile-app user authentication
const express = require('express');
const controller = require('../controllers/auth.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser } = require('../middleware/auth');
const { appLoginLimiters, registerLimiter, refreshLimiter, googleLoginLimiter } = require('../middleware/rateLimiters');
const { registerBody, loginBody, refreshBody, googleLoginBody } = require('../validators/auth.validators');

const router = express.Router();

router.post('/register', registerLimiter, validate({ body: registerBody }), controller.register);
router.post('/login', ...appLoginLimiters, validate({ body: loginBody }), controller.login);
router.post('/google', googleLoginLimiter, validate({ body: googleLoginBody }), controller.googleLogin);
router.post('/refresh', refreshLimiter, validate({ body: refreshBody }), controller.refresh);
router.post('/logout', authenticateUser, controller.logout);
router.post('/logout-all', authenticateUser, controller.logoutAll);
router.get('/me', authenticateUser, controller.me);

module.exports = router;
