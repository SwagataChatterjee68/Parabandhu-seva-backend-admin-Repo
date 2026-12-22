// Mobile app Local Jobs (/api/jobs).
const publicJobs = require('../services/jobs/publicJobs.service');
const applications = require('../services/jobs/jobApplications.service');
const postedJobs = require('../services/jobs/postedJobs.service');
const alerts = require('../services/jobs/jobAlerts.service');
const govtNotices = require('../services/govtNotices.service');

const ok = (res, message, data, status = 200) => res.status(status).json({ success: true, message, data });
const userId = (req) => req.auth.userId;

// --- Public browsing ---

const listCategories = async (req, res) => ok(res, 'Job categories', await publicJobs.listCategories(req.validated.query));

const listJobs = async (req, res) => {
  const data = await publicJobs.listJobs(req.validated.query);
  ok(res, data.items.length ? 'Jobs' : 'No jobs found. Try another search or category.', data);
};

const getJob = async (req, res) => ok(res, 'Job', { job: await publicJobs.getJob(req.validated.params.publicId) });

const listGovtNotices = async (req, res) => {
  const data = await govtNotices.publicList(req.validated.query);
  ok(res, data.items.length ? 'Government job notices' : 'No notices right now. They will appear here once published.', data);
};

const getGovtNotice = async (req, res) => ok(res, 'Notice', { notice: await govtNotices.publicGet(req.validated.params.publicId) });

// --- Job seeker ---

const getMyStatus = async (req, res) =>
  ok(res, 'Your status for this job', await applications.getMyStatus({ userId: userId(req), publicId: req.validated.params.publicId }));

const apply = async (req, res) => {
  const { application, reapplied } = await applications.apply({ userId: userId(req), publicId: req.validated.params.publicId, data: req.validated.body });
  ok(res, reapplied ? 'Application sent again' : 'Application sent', { application }, 201);
};

const listMyApplications = async (req, res) =>
  ok(res, 'My applications', await applications.listMine({ userId: userId(req), ...req.validated.query }));

const getMyApplication = async (req, res) =>
  ok(res, 'Application', { application: await applications.getMine({ userId: userId(req), applicationId: req.validated.params.applicationId }) });

const withdrawApplication = async (req, res) =>
  ok(res, 'Application withdrawn', { application: await applications.withdraw({ userId: userId(req), applicationId: req.validated.params.applicationId }) });

const saveJob = async (req, res) => {
  const data = await applications.save({ userId: userId(req), publicId: req.validated.params.publicId });
  ok(res, data.alreadySaved ? 'Job already saved' : 'Job saved', data, data.alreadySaved ? 200 : 201);
};

const unsaveJob = async (req, res) =>
  ok(res, 'Job removed from saved jobs', await applications.unsave({ userId: userId(req), publicId: req.validated.params.publicId }));

const listSavedJobs = async (req, res) => ok(res, 'Saved jobs', await applications.listSaved({ userId: userId(req), ...req.validated.query }));

// --- Job alerts ---

const listAlerts = async (req, res) => ok(res, 'Job alerts', await alerts.list({ userId: userId(req) }));

const createAlert = async (req, res) =>
  ok(res, 'Job alert created', { alert: await alerts.create({ userId: userId(req), data: req.validated.body }) }, 201);

const updateAlert = async (req, res) =>
  ok(res, 'Job alert updated', { alert: await alerts.update({ userId: userId(req), publicId: req.validated.params.alertId, data: req.validated.body }) });

const deleteAlert = async (req, res) =>
  ok(res, 'Job alert deleted', await alerts.remove({ userId: userId(req), publicId: req.validated.params.alertId }));

// --- Post a job ---

const postJob = async (req, res) =>
  ok(res, 'Job submitted. It will be visible after admin approval.', { job: await postedJobs.create({ userId: userId(req), data: req.validated.body }) }, 201);

const listPostedJobs = async (req, res) => ok(res, 'My posted jobs', await postedJobs.listMine({ userId: userId(req), ...req.validated.query }));

const getPostedJob = async (req, res) =>
  ok(res, 'Posted job', { job: await postedJobs.getMine({ userId: userId(req), publicId: req.validated.params.publicId }) });

const updatePostedJob = async (req, res) => {
  const { job, sentForReview } = await postedJobs.update({ userId: userId(req), publicId: req.validated.params.publicId, data: req.validated.body });
  ok(res, sentForReview ? 'Job updated and sent for admin approval again' : 'Job updated', { job, sentForReview });
};

const closePostedJob = async (req, res) =>
  ok(res, 'Job closed', { job: await postedJobs.close({ userId: userId(req), publicId: req.validated.params.publicId }) });

const listPostedJobApplications = async (req, res) =>
  ok(res, 'Applications', await postedJobs.listApplications({ userId: userId(req), publicId: req.validated.params.publicId, ...req.validated.query }));

const setPostedJobApplicationStatus = async (req, res) => {
  const application = await postedJobs.setApplicationStatus({
    userId: userId(req),
    publicId: req.validated.params.publicId,
    applicationId: req.validated.params.applicationId,
    status: req.validated.body.status,
  });
  ok(res, 'Application status updated', { application });
};

module.exports = {
  listCategories,
  listJobs,
  getJob,
  listGovtNotices,
  getGovtNotice,
  getMyStatus,
  apply,
  listMyApplications,
  getMyApplication,
  withdrawApplication,
  saveJob,
  unsaveJob,
  listSavedJobs,
  listAlerts,
  createAlert,
  updateAlert,
  deleteAlert,
  postJob,
  listPostedJobs,
  getPostedJob,
  updatePostedJob,
  closePostedJob,
  listPostedJobApplications,
  setPostedJobApplicationStatus,
};
