const service = require('../services/admin/serviceProviders.service');
const { hasPermissions } = require('../services/admin/adminAccess.service');

// Amounts need payments.view, as on the dashboard.
const listProviders = async (req, res) => {
  const showMoney = hasPermissions(req.admin, ['payments.view']);
  res.json({ success: true, message: 'Service providers', data: await service.list({ ...req.validated.query, showMoney }) });
};

module.exports = { listProviders };
