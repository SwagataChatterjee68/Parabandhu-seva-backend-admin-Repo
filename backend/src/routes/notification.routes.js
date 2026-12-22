// /api/notifications - the signed-in app user's in-app notifications
// (job applications, job approval, application status, job alerts, ...).
const express = require('express');
const notifications = require('../services/notification.service');
const { validate } = require('../middleware/validate');
const { authenticateUser } = require('../middleware/auth');
const { notificationsQuery, notificationParams, emptyBody } = require('../validators/jobs.validators');

const router = express.Router();
router.use(authenticateUser);

router.get('/', validate({ query: notificationsQuery }), async (req, res) => {
  const data = await notifications.list({ userId: req.auth.userId, ...req.validated.query });
  res.json({ success: true, message: 'Notifications', data });
});

// Literal path before "/:notificationId".
router.post('/read-all', validate({ body: emptyBody }), async (req, res) => {
  const data = await notifications.markAllRead({ userId: req.auth.userId });
  res.json({ success: true, message: 'All notifications marked as read', data });
});

router.patch('/:notificationId/read', validate({ params: notificationParams, body: emptyBody }), async (req, res) => {
  const notification = await notifications.markRead({ userId: req.auth.userId, notificationId: req.validated.params.notificationId });
  res.json({ success: true, message: 'Notification marked as read', data: { notification } });
});

module.exports = router;
