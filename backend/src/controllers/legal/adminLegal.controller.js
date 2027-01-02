// /api/admin/legal: advocate review, practice areas, appointment monitoring and settings. Permissions are on the routes.
const settings = require('../../services/legal/legalSettings.store');
const practiceAreas = require('../../services/legal/practiceArea.service');
const profiles = require('../../services/legal/advocateProfile.service');
const documents = require('../../services/legal/advocateDocument.service');
const appointments = require('../../services/legal/adminAppointment.service');

const ok = (res, message, data) => res.json({ success: true, message, data });
const by = (req) => ({ admin: req.admin, req });

const getAdvocate = async (req, res) => ok(res, 'Advocate application', await profiles.getForReview({ userPublicId: req.validated.params.publicId }));
const correctRegistration = async (req, res) =>
  ok(res, 'Registration details saved', await profiles.correctRegistration({ userPublicId: req.validated.params.publicId, data: req.validated.body, ...by(req) }));

// Always a download, never shown inside a page.
const openDocument = async (req, res) => {
  const { body, mimeType, fileName } = await documents.open({ ...req.validated.params, ...by(req) });
  res.set({
    'Content-Type': mimeType,
    'Content-Length': String(body.length),
    'Content-Disposition': `attachment; filename="${fileName}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
};
const decideDocument = async (req, res) => ok(res, 'Decision saved', await documents.decide({ ...req.validated.params, ...req.validated.body, ...by(req) }));

const listPracticeAreas = async (req, res) => ok(res, 'Practice areas', await practiceAreas.listForAdmin());
const createPracticeArea = async (req, res) => {
  res.status(201).json({ success: true, message: 'Practice area added', data: await practiceAreas.create({ data: req.validated.body, ...by(req) }) });
};
const updatePracticeArea = async (req, res) => ok(res, 'Practice area saved', await practiceAreas.update({ ...req.validated.params, data: req.validated.body, ...by(req) }));

const getOverview = async (req, res) => ok(res, 'Legal Services overview', await appointments.overview());
const listAppointments = async (req, res) => ok(res, 'Appointments', await appointments.list(req.validated.query));
const getAppointment = async (req, res) => ok(res, 'Appointment', await appointments.get(req.validated.params));
const cancelAppointment = async (req, res) => ok(res, 'Appointment cancelled', await appointments.cancel({ ...req.validated.params, ...req.validated.body, ...by(req) }));

const getSettings = async (req, res) => ok(res, 'Legal Services settings', await settings.getAdminView({ admin: req.admin }));
const updateSettings = async (req, res) => {
  const data = await settings.update({ data: req.validated.body, ...by(req) });
  ok(res, data.changed.length ? 'Legal Services settings saved' : 'Legal Services settings saved (no values changed)', data);
};

module.exports = {
  getAdvocate,
  correctRegistration,
  openDocument,
  decideDocument,
  listPracticeAreas,
  createPracticeArea,
  updatePracticeArea,
  getOverview,
  listAppointments,
  getAppointment,
  cancelAppointment,
  getSettings,
  updateSettings,
};
