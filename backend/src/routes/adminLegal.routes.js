// /api/admin/legal - mounted in admin.routes.js after authenticateAdmin.
// Applications are listed and decided with the existing /api/admin/role-requests APIs.
// Appointments show only who, when and status. There is NO route for their private details,
// case files or case notes. Complaints show what the client wrote in the complaint.
const express = require('express');
const controller = require('../controllers/legal/adminLegal.controller');
const complaints = require('../controllers/legal/complaint.controller');
const { validate } = require('../middleware/validate');
const { requirePermission, requireSuperAdmin } = require('../middleware/auth');
const v = require('../validators/legal/legal.validators');
const a = require('../validators/legal/appointment.validators');
const c = require('../validators/legal/complaint.validators');

const router = express.Router();
const review = requirePermission('roles.review');
const manage = requirePermission('advocates.manage');

router.get('/advocates/:publicId', review, validate({ params: v.publicIdParams, query: v.emptyQuery }), controller.getAdvocate);
router.patch('/advocates/:publicId/registration', review, validate({ params: v.publicIdParams, body: v.registrationBody }), controller.correctRegistration);
router.get('/advocate-documents/:publicId/content', review, validate({ params: v.publicIdParams, query: v.emptyQuery }), controller.openDocument);
router.post('/advocate-documents/:publicId/decision', review, validate({ params: v.publicIdParams, body: v.documentDecisionBody }), controller.decideDocument);

router.get('/practice-areas', manage, validate({ query: v.emptyQuery }), controller.listPracticeAreas);
router.post('/practice-areas', manage, validate({ body: v.createAreaBody }), controller.createPracticeArea);
router.patch('/practice-areas/:id', manage, validate({ params: v.idParams, body: v.updateAreaBody }), controller.updatePracticeArea);

router.get('/overview', manage, validate({ query: v.emptyQuery }), controller.getOverview);
router.get('/appointments', manage, validate({ query: a.adminListQuery }), controller.listAppointments);
router.get('/appointments/:code', manage, validate({ params: a.codeParams, query: v.emptyQuery }), controller.getAppointment);
router.post('/appointments/:code/cancel', manage, validate({ params: a.codeParams, body: a.adminCancelBody }), controller.cancelAppointment);

router.get('/complaints', manage, validate({ query: c.adminListQuery }), complaints.listForAdmin);
router.get('/complaints/:code', manage, validate({ params: c.codeParams, query: c.emptyQuery }), complaints.getForAdmin);
router.post('/complaints/:code/status', manage, validate({ params: c.codeParams, body: c.statusBody }), complaints.setStatus);

router.get('/settings', manage, validate({ query: v.emptyQuery }), controller.getSettings);
router.put('/settings', requireSuperAdmin, validate({ body: v.settingsBody }), controller.updateSettings);

module.exports = router;
