// Admin Provider Coverage (Phase 6.9). Permissions are enforced on the routes:
//   settings read: services.approve   settings save: Super Admin
//   radius correction: roles.review (the admins who approve providers)
//   provider coverage overview (Phase 6.11, read-only): roles.review
const settingsStore = require('../services/providerCoverage/settingsStore');
const coverageService = require('../services/admin/providerCoverage.service');

const getSettings = async (req, res) => {
  const data = await settingsStore.getAdminView({ admin: req.admin });
  res.json({ success: true, message: 'Provider coverage settings', data });
};

const updateSettings = async (req, res) => {
  const data = await settingsStore.updateProviderCoverageSettings({ admin: req.admin, data: req.validated.body, req });
  res.json({
    success: true,
    message: data.changed.length ? 'Provider coverage settings saved' : 'Provider coverage settings saved (no values changed)',
    data,
  });
};

const correctServiceRadius = async (req, res) => {
  const { userPublicId, servicePublicId } = req.validated.params;
  const data = await coverageService.correctServiceRadius({ admin: req.admin, userPublicId, servicePublicId, data: req.validated.body, req });
  res.json({ success: true, message: 'Coverage radius corrected', data });
};

const getProviderCoverage = async (req, res) => {
  const data = await coverageService.getProviderCoverage({ userPublicId: req.validated.params.userPublicId, query: req.validated.query });
  res.json({ success: true, message: 'Provider coverage', data });
};

module.exports = { getSettings, updateSettings, correctServiceRadius, getProviderCoverage };
