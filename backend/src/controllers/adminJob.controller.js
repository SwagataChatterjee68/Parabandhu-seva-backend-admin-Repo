// Admin Local Jobs controller (/api/admin/job-categories, /api/admin/jobs).
const categoriesService = require('../services/admin/jobCategories.service');
const jobsService = require('../services/admin/jobs.service');
const govtNotices = require('../services/govtNotices.service');
const ApiError = require('../utils/ApiError');
const govtNoticePush = require('../services/govtNoticePush.service');

// --- Job Categories ---

const listCategories = async (req, res) => {
  const data = await categoriesService.list(req.validated.query);
  res.json({ success: true, message: 'Job categories', data });
};

const getCategory = async (req, res) => {
  const category = await categoriesService.getById(req.validated.params.id);
  res.json({ success: true, message: 'Job category', data: { category } });
};

const createCategory = async (req, res) => {
  const category = await categoriesService.create({ admin: req.admin, data: req.validated.body, req });
  res.status(201).json({ success: true, message: 'Job category created', data: { category } });
};

const createDefaultCategories = async (req, res) => {
  const data = await categoriesService.createDefaults({ admin: req.admin, req });
  res.json({
    success: true,
    message: data.added ? `${data.added} common job categories added` : 'All common job categories already exist',
    data,
  });
};

const updateCategory = async (req, res) => {
  const category = await categoriesService.update({ admin: req.admin, id: req.validated.params.id, data: req.validated.body, req });
  res.json({ success: true, message: 'Job category updated', data: { category } });
};

const setCategoryStatus = async (req, res) => {
  const category = await categoriesService.setStatus({
    admin: req.admin,
    id: req.validated.params.id,
    isActive: req.validated.body.isActive,
    req,
  });
  res.json({ success: true, message: category.isActive ? 'Job category activated' : 'Job category deactivated', data: { category } });
};

const deleteCategory = async (req, res) => {
  const data = await categoriesService.remove({ admin: req.admin, id: req.validated.params.id, req });
  res.json({ success: true, message: 'Job category deleted', data });
};

// --- Jobs ---

const STATUS_MESSAGES = {
  PUBLISHED: 'Job published',
  CLOSED: 'Job closed',
  DRAFT: 'Job moved back to draft',
  REJECTED: 'Job rejected',
};

const listJobs = async (req, res) => {
  const data = await jobsService.list(req.validated.query);
  res.json({ success: true, message: 'Jobs', data });
};

const getJob = async (req, res) => {
  const job = await jobsService.getByPublicId(req.validated.params.publicId);
  res.json({ success: true, message: 'Job', data: { job } });
};

const createJob = async (req, res) => {
  const job = await jobsService.create({ admin: req.admin, data: req.validated.body, req });
  res.status(201).json({ success: true, message: job.status === 'PUBLISHED' ? 'Job created and published' : 'Job saved as draft', data: { job } });
};

const updateJob = async (req, res) => {
  const job = await jobsService.update({ admin: req.admin, publicId: req.validated.params.publicId, data: req.validated.body, req });
  res.json({ success: true, message: 'Job updated', data: { job } });
};

const setJobStatus = async (req, res) => {
  const { status, reason } = req.validated.body;
  const job = await jobsService.setStatus({ admin: req.admin, publicId: req.validated.params.publicId, status, reason, req });
  res.json({ success: true, message: STATUS_MESSAGES[job.status] ?? 'Job status updated', data: { job } });
};

const listJobApplications = async (req, res) => {
  const data = await jobsService.listApplications({ publicId: req.validated.params.publicId, ...req.validated.query });
  res.json({ success: true, message: 'Job applications', data });
};

const listAllApplications = async (req, res) => {
  const data = await jobsService.listAllApplications(req.validated.query);
  res.json({ success: true, message: 'Job applications', data });
};

// --- Government Jobs & Exams notices ---

const NOTICE_STATUS_MESSAGES = { PUBLISHED: 'Notice published', ARCHIVED: 'Notice archived', DRAFT: 'Notice moved back to draft' };

const listNotices = async (req, res) => {
  const data = await govtNotices.adminList(req.validated.query);
  res.json({ success: true, message: 'Government job notices', data });
};

const getNotice = async (req, res) => {
  const notice = await govtNotices.adminGet(req.validated.params.publicId);
  res.json({ success: true, message: 'Notice', data: { notice } });
};

// Announces a published notice to app users. `push` tells the admin what happened; it is
// null when nothing was published. A failed push never fails the request.
const withPush = async (notice, req) => {
  if (notice.status !== 'PUBLISHED') return { notice, push: null };
  const push = await govtNoticePush.announce({ admin: req.admin, publicId: notice.publicId, req });
  return { notice: { ...notice, notifiedAt: push.notifiedAt }, push };
};

const createNotice = async (req, res) => {
  const notice = await govtNotices.create({ admin: req.admin, data: req.validated.body, req });
  res.status(201).json({ success: true, message: notice.status === 'PUBLISHED' ? 'Notice created and published' : 'Notice saved as draft', data: await withPush(notice, req) });
};

const updateNotice = async (req, res) => {
  const notice = await govtNotices.update({ admin: req.admin, publicId: req.validated.params.publicId, data: req.validated.body, req });
  res.json({ success: true, message: 'Notice updated', data: { notice } });
};

const setNoticeStatus = async (req, res) => {
  const notice = await govtNotices.setStatus({ admin: req.admin, publicId: req.validated.params.publicId, status: req.validated.body.status, req });
  res.json({ success: true, message: NOTICE_STATUS_MESSAGES[notice.status], data: await withPush(notice, req) });
};

// Retry for a published notice whose push failed. Already announced: SKIPPED, nothing is sent.
const notifyNotice = async (req, res) => {
  const notice = await govtNotices.adminGet(req.validated.params.publicId);
  if (notice.status !== 'PUBLISHED') {
    throw new ApiError(409, 'Publish the notice first', undefined, 'NOTICE_NOT_PUBLISHED');
  }
  const data = await withPush(notice, req);
  res.json({ success: true, message: data.push.message, data });
};

const deleteNotice = async (req, res) => {
  const data = await govtNotices.remove({ admin: req.admin, publicId: req.validated.params.publicId, req });
  res.json({ success: true, message: 'Notice deleted', data });
};

const deleteJob = async (req, res) => {
  const data = await jobsService.remove({ admin: req.admin, publicId: req.validated.params.publicId, req });
  res.json({ success: true, message: 'Job deleted', data });
};

module.exports = {
  listCategories,
  getCategory,
  createCategory,
  createDefaultCategories,
  updateCategory,
  setCategoryStatus,
  deleteCategory,
  listJobs,
  getJob,
  createJob,
  updateJob,
  setJobStatus,
  deleteJob,
  listJobApplications,
  listAllApplications,
  listNotices,
  getNotice,
  createNotice,
  updateNotice,
  setNoticeStatus,
  notifyNotice,
  deleteNotice,
};
