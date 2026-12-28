const service = require('../services/commission.service');

const getCommission = async (req, res) => {
  res.json({ success: true, message: 'Service commission', data: await service.getAdminView() });
};

const updateCommission = async (req, res) => {
  const data = await service.updateCommission({ admin: req.admin, data: req.validated.body, req });
  res.json({ success: true, message: data.changed ? 'Service commission saved' : 'Service commission saved (no change)', data });
};

module.exports = { getCommission, updateCommission };
