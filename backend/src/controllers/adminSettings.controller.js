// Admin discovery settings (/api/admin/settings/discovery).
// Read: services.approve. Save: Super Admin only (enforced on the route).
const store = require('../services/discovery/settingsStore');

const getDiscoverySettings = async (req, res) => {
  const data = await store.getAdminView({ admin: req.admin });
  res.json({ success: true, message: 'Discovery settings', data });
};

const updateDiscoverySettings = async (req, res) => {
  const data = await store.updateDiscoverySettings({ admin: req.admin, data: req.validated.body, req });
  res.json({
    success: true,
    message: data.changed.length ? 'Discovery settings saved' : 'Discovery settings saved (no values changed)',
    data,
  });
};

module.exports = { getDiscoverySettings, updateDiscoverySettings };
