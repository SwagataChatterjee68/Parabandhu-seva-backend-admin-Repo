// Main API router: every feature's routes are mounted here under /api.
const express = require('express');
const healthRoutes = require('./health.routes');
const authRoutes = require('./auth.routes');
const userRoutes = require('./user.routes');
const roleRoutes = require('./role.routes');
const adminRoutes = require('./admin.routes');
const providerRoutes = require('./provider.routes');
const servicesRoutes = require('./services.routes');
const customerRoutes = require('./customer.routes');
const jobsRoutes = require('./jobs.routes');
const notificationRoutes = require('./notification.routes');
const bookingController = require('../controllers/serviceBooking.controller');
const { providerReviewsParams, providerReviewsQuery, availableTimesQuery } = require('../validators/serviceBooking.validators');
const { authenticateUser } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const privacyPolicyController = require('../controllers/privacyPolicy.controller');

const router = express.Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/roles', roleRoutes);
router.use('/admin', adminRoutes);
router.use('/provider', providerRoutes);
router.use('/services', servicesRoutes);
router.use('/customer', customerRoutes);
router.use('/jobs', jobsRoutes);
router.use('/notifications', notificationRoutes);
router.use('/maps', require('./maps.routes'));
router.use('/legal', require('./legal.routes'));
router.use('/advocate', require('./advocate.routes'));
router.use('/advocates', require('./advocateDirectory.routes'));
router.use('/advocate-appointments', require('./advocateAppointment.routes'));
router.use('/legal-cases', require('./legalCase.routes'));
router.use('/legal-documents', require('./legalDocument.routes'));
router.use('/legal-complaints', require('./legalComplaint.routes'));
router.get('/providers/:publicId/reviews', authenticateUser, validate({ params: providerReviewsParams, query: providerReviewsQuery }), bookingController.listProviderReviews);
router.get('/providers/:publicId/available-times', authenticateUser, validate({ params: providerReviewsParams, query: availableTimesQuery }), bookingController.getAvailableTimes);
router.get('/privacy-policy', privacyPolicyController.getPublic); // public: also shown before login

module.exports = router;
