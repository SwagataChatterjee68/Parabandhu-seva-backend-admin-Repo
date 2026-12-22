// /api/jobs - mobile app Local Jobs.
//
//   Public (no login):           categories, job search, job details, Government Jobs & Exams notices
//   Job seeker (CUSTOMER or JOB_SEEKER): apply, my applications, withdraw, saved jobs, job alerts
//   Job poster (approved EMPLOYER only): post a job (admin approval), my posted jobs, applicants.
//     A customer becomes one with POST /api/users/me/role-requests { roleKey: 'EMPLOYER', profile }.
//
// Literal paths (categories, govt-notices, me/...) are registered before "/:publicId".
// The general /api rate limit applies.
const express = require('express');
const c = require('../controllers/jobs.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser, requireRole } = require('../middleware/auth');
const v = require('../validators/jobs.validators');
const gv = require('../validators/govtNotice.validators');

const router = express.Router();

const seeker = [authenticateUser, requireRole('CUSTOMER', 'JOB_SEEKER')];
const poster = [authenticateUser, requireRole('EMPLOYER')];

// --- Public ---
router.get('/categories', validate({ query: v.jobCategoriesQuery }), c.listCategories);
router.get('/govt-notices', validate({ query: gv.publicNoticeListQuery }), c.listGovtNotices);
router.get('/govt-notices/:publicId', validate({ params: gv.noticeParams, query: v.emptyQuery }), c.getGovtNotice);

// --- Job seeker: my applications, saved jobs, alerts ---
router.get('/me/applications', ...seeker, validate({ query: v.myApplicationsQuery }), c.listMyApplications);
router.get('/me/applications/:applicationId', ...seeker, validate({ params: v.applicationParams, query: v.emptyQuery }), c.getMyApplication);
router.post('/me/applications/:applicationId/withdraw', ...seeker, validate({ params: v.applicationParams, body: v.emptyBody }), c.withdrawApplication);
router.get('/me/saved', ...seeker, validate({ query: v.savedJobsQuery }), c.listSavedJobs);
router.get('/me/alerts', ...seeker, validate({ query: v.emptyQuery }), c.listAlerts);
router.post('/me/alerts', ...seeker, validate({ body: v.createAlertBody }), c.createAlert);
router.patch('/me/alerts/:alertId', ...seeker, validate({ params: v.alertParams, body: v.updateAlertBody }), c.updateAlert);
router.delete('/me/alerts/:alertId', ...seeker, validate({ params: v.alertParams }), c.deleteAlert);

// --- Job poster: post a job, my posted jobs, applicants ---
router.post('/me/posted', ...poster, validate({ body: v.postJobBody }), c.postJob);
router.get('/me/posted', ...poster, validate({ query: v.postedJobsQuery }), c.listPostedJobs);
router.get('/me/posted/:publicId', ...poster, validate({ params: v.jobParams, query: v.emptyQuery }), c.getPostedJob);
router.patch('/me/posted/:publicId', ...poster, validate({ params: v.jobParams, body: v.updatePostedJobBody }), c.updatePostedJob);
router.post('/me/posted/:publicId/close', ...poster, validate({ params: v.jobParams, body: v.emptyBody }), c.closePostedJob);
router.get(
  '/me/posted/:publicId/applications',
  ...poster,
  validate({ params: v.jobParams, query: v.postedApplicationsQuery }),
  c.listPostedJobApplications
);
router.patch(
  '/me/posted/:publicId/applications/:applicationId',
  ...poster,
  validate({ params: v.postedApplicationParams, body: v.posterApplicationStatusBody }),
  c.setPostedJobApplicationStatus
);

// --- Public job search and details ---
router.get('/', validate({ query: v.jobListQuery }), c.listJobs);
router.get('/:publicId', validate({ params: v.jobParams, query: v.emptyQuery }), c.getJob);

// --- Job seeker actions on one job ---
router.get('/:publicId/my-status', ...seeker, validate({ params: v.jobParams, query: v.emptyQuery }), c.getMyStatus);
router.post('/:publicId/apply', ...seeker, validate({ params: v.jobParams, body: v.applyBody }), c.apply);
router.post('/:publicId/save', ...seeker, validate({ params: v.jobParams, body: v.emptyBody }), c.saveJob);
router.delete('/:publicId/save', ...seeker, validate({ params: v.jobParams }), c.unsaveJob);

module.exports = router;
