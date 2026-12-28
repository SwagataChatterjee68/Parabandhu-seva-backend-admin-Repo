// /api/users - the signed-in user's own account. All routes require an app login.
const express = require('express');
const controller = require('../controllers/user.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser, requireRole } = require('../middleware/auth');
const { changePasswordLimiter, deleteAccountLimiter } = require('../middleware/rateLimiters');
const { updateMeBody, changePasswordBody, deleteAccountBody, roleRequestBody, roleKeyParams, registerDeviceBody, deviceParams } = require('../validators/user.validators');

const router = express.Router();

router.use(authenticateUser);

router.get('/me', controller.getMe);
router.patch('/me', validate({ body: updateMeBody }), controller.updateMe);
router.post('/me/password', changePasswordLimiter, validate({ body: changePasswordBody }), controller.changePassword);
router.get('/me/deletion-check', controller.checkDeletion);
router.post('/me/delete-account', deleteAccountLimiter, validate({ body: deleteAccountBody }), controller.deleteAccount);
// This phone/browser for push notifications (services/push.service.js).
router.post('/me/devices', validate({ body: registerDeviceBody }), controller.registerDevice);
router.delete('/me/devices/:deviceId', validate({ params: deviceParams }), controller.removeDevice);
router.get('/me/role-requests', controller.listRoleRequests);
router.post('/me/role-requests', validate({ body: roleRequestBody }), controller.requestRole);
// Role-protected: only users who currently HOLD the role in the URL may access it.
router.get(
  '/me/roles/:roleKey',
  validate({ params: roleKeyParams }),
  requireRole((req) => [req.validated.params.roleKey]),
  controller.getRoleWorkspace
);

module.exports = router;
