// /api/admin - admin panel API. Completely separate from /api/auth:
// different login endpoint, token audience ("pbs-admin") and session type.
const express = require('express');
const controller = require('../controllers/admin.controller');
const serviceController = require('../controllers/adminService.controller');
const settingsController = require('../controllers/adminSettings.controller');
const privacyPolicyController = require('../controllers/privacyPolicy.controller');
const localServicesAppController = require('../controllers/localServicesApp.controller');
const { localServicesAppBody } = require('../validators/localServicesApp.validators');
const { privacyPolicyBody } = require('../validators/privacyPolicy.validators');
const { discoverySettingsSchema } = require('../services/discovery/settings');
const { emptyQuery, emptyBody } = require('../validators/provider.validators');
const jobController = require('../controllers/adminJob.controller');
const bookingController = require('../controllers/adminServiceBooking.controller');
const {
  adminBookingListQuery,
  adminBookingParams,
  adminCancelBookingBody,
  adminBookingAmountBody,
  bookingSettingsBody,
} = require('../validators/adminServiceBooking.validators');
const providerController = require('../controllers/adminServiceProvider.controller');
const { providerListQuery } = require('../validators/adminServiceProvider.validators');
const commissionController = require('../controllers/adminCommission.controller');
const { commissionBody } = require('../validators/commission.validators');
const coverageController = require('../controllers/adminProviderCoverage.controller');
const {
  coverageSettingsBody,
  adminCoverageParams,
  adminCoverageRadiusBody,
  adminProviderParams,
  adminProviderCoverageQuery,
} = require('../validators/providerCoverage.validators');
const { validate } = require('../middleware/validate');
const { authenticateAdmin, requirePermission, requireAnyPermission, requireSuperAdmin } = require('../middleware/auth');
const { adminLoginLimiters, refreshLimiter, adminApiLimiter } = require('../middleware/rateLimiters');
const { requireTrustedOrigin } = require('../middleware/csrf');
const {
  adminLoginBody,
  roleRequestListQuery,
  roleRequestParams,
  roleDecisionBody,
  auditLogQuery,
  dashboardSummaryQuery,
  dashboardTrendsQuery,
  userListQuery,
  userParams,
  userStatusBody,
} = require('../validators/admin.validators');
const {
  categoryListQuery,
  categoryIdParams,
  createCategoryBody,
  updateCategoryBody,
  categoryStatusBody,
  serviceListQuery,
  servicePublicIdParams,
  createServiceBody,
  updateServiceBody,
  serviceStatusBody,
  servicePublishBody,
  serviceListingsQuery,
  allServiceListingsQuery,
  listingIdParams,
  listingDecisionBody,
} = require('../validators/adminService.validators');
const {
  jobCategoryListQuery,
  jobCategoryIdParams,
  createJobCategoryBody,
  updateJobCategoryBody,
  jobCategoryStatusBody,
  jobListQuery,
  jobPublicIdParams,
  createJobBody,
  updateJobBody,
  jobStatusBody,
  allApplicationsQuery,
} = require('../validators/adminJob.validators');
const govtNoticeValidators = require('../validators/govtNotice.validators');
const { postedApplicationsQuery } = require('../validators/jobs.validators');

const uploads = require('../controllers/upload.controller');
const uploadValidators = require('../validators/upload.validators');

const router = express.Router();

// Verified admin-panel traffic is rate limited per admin (decision P2).
router.use(adminApiLimiter);

// Public admin auth endpoints. The refresh token travels ONLY in the HttpOnly
// cookie (decision P1); refresh is CSRF-checked and ignores any request body.
router.post('/auth/login', ...adminLoginLimiters, validate({ body: adminLoginBody }), controller.login);
router.post('/auth/refresh', refreshLimiter, requireTrustedOrigin, controller.refresh);
// Logout accepts the bearer token and/or the cookie (CSRF-checked in the controller),
// so it still works when the access token has already expired.
router.post('/auth/logout', controller.logout);

// Everything below requires an ACTIVE admin
router.use(authenticateAdmin);

router.get('/auth/me', controller.me);

// Dashboard: open to every active admin; each statistic inside is filtered by the
// admin's own permissions (src/constants/dashboardAccess.js).
router.get('/dashboard/summary', validate({ query: dashboardSummaryQuery }), controller.dashboardSummary);
router.get('/dashboard/trends', validate({ query: dashboardTrendsQuery }), controller.dashboardTrends);

// User management (Stage E): users.view to read, users.manage to change status.
router.get('/users', requirePermission('users.view'), validate({ query: userListQuery }), controller.listUsers);
router.get('/users/:publicId', requirePermission('users.view'), validate({ params: userParams }), controller.getUser);
router.post(
  '/users/:publicId/status',
  requirePermission('users.manage'),
  validate({ params: userParams, body: userStatusBody }),
  controller.setUserStatus
);

router.get('/role-requests', requirePermission('roles.review'), validate({ query: roleRequestListQuery }), controller.listRoleRequests);
router.get(
  '/role-requests/:userPublicId/:roleKey',
  requirePermission('roles.review'),
  validate({ params: roleRequestParams }),
  controller.getRoleRequest
);
router.post(
  '/role-requests/:userPublicId/:roleKey/decision',
  requirePermission('roles.review'),
  validate({ params: roleRequestParams, body: roleDecisionBody }),
  controller.decideRoleRequest
);

// Photos of ID and certificates sent by service providers (private files).
router.get('/users/:userPublicId/provider-documents', requirePermission('roles.review'), validate({ params: uploadValidators.providerParams }), uploads.listForAdmin);
router.post('/provider-documents/:documentId/link', requirePermission('roles.review'), validate({ params: uploadValidators.documentParams }), uploads.linkForAdmin);
router.post(
  '/provider-documents/:documentId/decision',
  requirePermission('roles.review'),
  validate({ params: uploadValidators.documentParams, body: uploadValidators.documentDecisionBody }),
  uploads.decide
);

// Files chosen in the admin panel. The answer's url is then saved with the service or notice.
router.post('/uploads/service-image', requirePermission('services.approve'), uploads.readAdminFile, uploads.saveServiceImage);
router.post('/uploads/notice-file', requirePermission('jobs.manage'), uploads.readAdminFile, uploads.saveNoticeFile);

router.get('/audit-logs', requirePermission('audit_logs.view'), validate({ query: auditLogQuery }), controller.listAuditLogs);

router.get('/rbac/permissions', requireSuperAdmin, controller.getRbacCatalog);

// Service Category management (categoryType = SERVICE in `categories`)
router.get('/service-categories', requirePermission('services.approve'), validate({ query: categoryListQuery }), serviceController.listCategories);
router.post('/service-categories', requirePermission('services.approve'), validate({ body: createCategoryBody }), serviceController.createCategory);
router.get('/service-categories/:id', requirePermission('services.approve'), validate({ params: categoryIdParams }), serviceController.getCategory);
router.patch(
  '/service-categories/:id',
  requirePermission('services.approve'),
  validate({ params: categoryIdParams, body: updateCategoryBody }),
  serviceController.updateCategory
);
router.patch(
  '/service-categories/:id/status',
  requirePermission('services.approve'),
  validate({ params: categoryIdParams, body: categoryStatusBody }),
  serviceController.setCategoryStatus
);
router.delete(
  '/service-categories/:id',
  requirePermission('services.approve'),
  validate({ params: categoryIdParams }),
  serviceController.deleteCategory
);

// Admin-managed Service Catalog (`service_catalog`)
router.get('/services', requirePermission('services.approve'), validate({ query: serviceListQuery }), serviceController.listServices);
router.post('/services', requirePermission('services.approve'), validate({ body: createServiceBody }), serviceController.createService);
router.get('/services/:publicId', requirePermission('services.approve'), validate({ params: servicePublicIdParams }), serviceController.getService);
router.patch(
  '/services/:publicId',
  requirePermission('services.approve'),
  validate({ params: servicePublicIdParams, body: updateServiceBody }),
  serviceController.updateService
);
router.patch(
  '/services/:publicId/status',
  requirePermission('services.approve'),
  validate({ params: servicePublicIdParams, body: serviceStatusBody }),
  serviceController.setServiceStatus
);
router.patch(
  '/services/:publicId/publish',
  requirePermission('services.approve'),
  validate({ params: servicePublicIdParams, body: servicePublishBody }),
  serviceController.setServicePublish
);

// Provider listings across all catalog services, plus detail & approval decision.
router.get(
  '/service-listings',
  requirePermission('services.approve'),
  validate({ query: allServiceListingsQuery }),
  serviceController.listAllServiceListings
);
router.get(
  '/service-listings/:id',
  requirePermission('services.approve'),
  validate({ params: listingIdParams }),
  serviceController.getServiceListing
);
router.get(
  '/services/:publicId/listings',
  requirePermission('services.approve'),
  validate({ params: servicePublicIdParams, query: serviceListingsQuery }),
  serviceController.listServiceListings
);
router.post(
  '/service-listings/:id/decision',
  requirePermission('services.approve'),
  validate({ params: listingIdParams, body: listingDecisionBody }),
  serviceController.decideServiceListing
);

// Customer discovery settings (Phase 6.4): read with services.approve, save as Super Admin.
router.get(
  '/settings/discovery',
  requirePermission('services.approve'),
  validate({ query: emptyQuery }),
  settingsController.getDiscoverySettings
);
router.put('/settings/discovery', requireSuperAdmin, validate({ body: discoverySettingsSchema }), settingsController.updateDiscoverySettings);

// Privacy policy shown in the app: any signed-in admin can read it, Super Admin saves.
router.get('/settings/privacy-policy', validate({ query: emptyQuery }), privacyPolicyController.getForAdmin);
router.put('/settings/privacy-policy', requireSuperAdmin, validate({ body: privacyPolicyBody }), privacyPolicyController.update);

// Popular services, Trust page and Help page of the app's Local Services section.
router.get('/settings/local-services-app', requirePermission('services.approve'), validate({ query: emptyQuery }), localServicesAppController.getForAdmin);
router.put('/settings/local-services-app', requireSuperAdmin, validate({ body: localServicesAppBody }), localServicesAppController.update);

// Service bookings (Phase 6.8A) with support actions (cancel, complete, correct the amount).
// Same access model as the rest of Service Management: services.approve to read and act,
// Super Admin to change the booking cancellation setting.
router.get(
  '/service-bookings',
  requirePermission('services.approve'),
  validate({ query: adminBookingListQuery }),
  bookingController.listBookings
);
router.get(
  '/service-bookings/:bookingId',
  requirePermission('services.approve'),
  validate({ params: adminBookingParams, query: emptyQuery }),
  bookingController.getBooking
);
router.post(
  '/service-bookings/:bookingId/cancel',
  requirePermission('services.approve'),
  validate({ params: adminBookingParams, body: adminCancelBookingBody }),
  bookingController.cancelBooking
);
router.post(
  '/service-bookings/:bookingId/complete',
  requirePermission('services.approve'),
  validate({ params: adminBookingParams, body: adminBookingAmountBody }),
  bookingController.completeBooking
);
router.patch(
  '/service-bookings/:bookingId/final-amount',
  requirePermission('services.approve'),
  validate({ params: adminBookingParams, body: adminBookingAmountBody }),
  bookingController.correctBookingAmount
);
router.post(
  '/service-bookings/:bookingId/resolve-dispute',
  requirePermission('services.approve'),
  validate({ params: adminBookingParams, body: adminBookingAmountBody }),
  bookingController.resolveBookingDispute
);
router.delete(
  '/service-bookings/:bookingId/review',
  requirePermission('services.approve'),
  validate({ params: adminBookingParams, body: adminCancelBookingBody }),
  bookingController.removeBookingReview
);
router.get(
  '/settings/service-booking',
  requirePermission('services.approve'),
  validate({ query: emptyQuery }),
  bookingController.getBookingSettings
);
router.put('/settings/service-booking', requireSuperAdmin, validate({ body: bookingSettingsBody }), bookingController.updateBookingSettings);
// Service providers with their booking record (same access as the dashboard's provider count).
router.get(
  '/service-providers',
  requireAnyPermission('providers.manage', 'roles.review'),
  validate({ query: providerListQuery }),
  providerController.listProviders
);
// Platform commission on Local Service bookings (percentage of the cash received).
router.get('/settings/commission', requirePermission('commissions.manage'), validate({ query: emptyQuery }), commissionController.getCommission);
router.put('/settings/commission', requirePermission('commissions.manage'), validate({ body: commissionBody }), commissionController.updateCommission);

// Provider coverage settings (Phase 6.9), part of the Service Provider Search
// Configuration but a separate settings row from customer discovery:
// services.approve to read, Super Admin to save.
router.get(
  '/settings/provider-coverage',
  requirePermission('services.approve'),
  validate({ query: emptyQuery }),
  coverageController.getSettings
);
router.put('/settings/provider-coverage', requireSuperAdmin, validate({ body: coverageSettingsBody }), coverageController.updateSettings);
// Correct a provider's saved coverage radius (needed before approving one that is above
// the maximum). roles.review: the admins who approve providers. Audit-logged.
router.patch(
  '/provider-coverage/:userPublicId/services/:servicePublicId',
  requirePermission('roles.review'),
  validate({ params: adminCoverageParams, body: adminCoverageRadiusBody }),
  coverageController.correctServiceRadius
);
// One provider's complete coverage (Phase 6.11): READ-ONLY. roles.review, the same
// admins who see the provider's Base Location in the role request and correct radii.
router.get(
  '/providers/:userPublicId/coverage',
  requirePermission('roles.review'),
  validate({ params: adminProviderParams, query: adminProviderCoverageQuery }),
  coverageController.getProviderCoverage
);

// Local Jobs: job categories (categoryType = JOB in `categories`) and jobs (`jobs`). jobs.manage.
const jobsManage = requirePermission('jobs.manage');
router.get('/job-categories', jobsManage, validate({ query: jobCategoryListQuery }), jobController.listCategories);
router.post('/job-categories', jobsManage, validate({ body: createJobCategoryBody }), jobController.createCategory);
router.post('/job-categories/defaults', jobsManage, jobController.createDefaultCategories);
router.get('/job-categories/:id', jobsManage, validate({ params: jobCategoryIdParams }), jobController.getCategory);
router.patch('/job-categories/:id', jobsManage, validate({ params: jobCategoryIdParams, body: updateJobCategoryBody }), jobController.updateCategory);
router.patch(
  '/job-categories/:id/status',
  jobsManage,
  validate({ params: jobCategoryIdParams, body: jobCategoryStatusBody }),
  jobController.setCategoryStatus
);
router.delete('/job-categories/:id', jobsManage, validate({ params: jobCategoryIdParams }), jobController.deleteCategory);

router.get('/jobs', jobsManage, validate({ query: jobListQuery }), jobController.listJobs);
router.post('/jobs', jobsManage, validate({ body: createJobBody }), jobController.createJob);
router.get('/jobs/:publicId', jobsManage, validate({ params: jobPublicIdParams }), jobController.getJob);
router.patch('/jobs/:publicId', jobsManage, validate({ params: jobPublicIdParams, body: updateJobBody }), jobController.updateJob);
router.patch('/jobs/:publicId/status', jobsManage, validate({ params: jobPublicIdParams, body: jobStatusBody }), jobController.setJobStatus);
router.delete('/jobs/:publicId', jobsManage, validate({ params: jobPublicIdParams }), jobController.deleteJob);
router.get(
  '/jobs/:publicId/applications',
  jobsManage,
  validate({ params: jobPublicIdParams, query: postedApplicationsQuery }),
  jobController.listJobApplications
);

// Every application across all jobs (who applied, for which job, when).
router.get('/job-applications', jobsManage, validate({ query: allApplicationsQuery }), jobController.listAllApplications);

// Government Jobs & Exams notices (app: Local Jobs -> Government Jobs & Exams). jobs.manage.
const gv = govtNoticeValidators;
router.get('/govt-notices', jobsManage, validate({ query: gv.adminNoticeListQuery }), jobController.listNotices);
router.post('/govt-notices', jobsManage, validate({ body: gv.createNoticeBody }), jobController.createNotice);
router.get('/govt-notices/:publicId', jobsManage, validate({ params: gv.noticeParams }), jobController.getNotice);
router.patch('/govt-notices/:publicId', jobsManage, validate({ params: gv.noticeParams, body: gv.updateNoticeBody }), jobController.updateNotice);
router.patch(
  '/govt-notices/:publicId/status',
  jobsManage,
  validate({ params: gv.noticeParams, body: gv.noticeStatusBody }),
  jobController.setNoticeStatus
);
router.post('/govt-notices/:publicId/notify', jobsManage, validate({ params: gv.noticeParams, body: emptyBody }), jobController.notifyNotice);
router.delete('/govt-notices/:publicId', jobsManage, validate({ params: gv.noticeParams }), jobController.deleteNotice);

// Legal Services: advocate review, practice areas, settings (docs/legal-services).
router.use('/legal', require('./adminLegal.routes'));

module.exports = router;
