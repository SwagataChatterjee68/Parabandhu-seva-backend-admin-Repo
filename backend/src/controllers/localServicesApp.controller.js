// Popular services, Trust page and Help page of the app's Local Services section.
const service = require('../services/localServicesApp.service');

const getPopular = async (req, res) => {
  res.json({ success: true, message: 'Popular services', data: await service.getPopular(req.validated.query) });
};

const getTrust = async (req, res) => {
  res.json({ success: true, message: 'Trust', data: await service.getTrust() });
};

const getHelp = async (req, res) => {
  res.json({ success: true, message: 'Help', data: await service.getHelp() });
};

const getForAdmin = async (req, res) => {
  res.json({ success: true, message: 'Local Services app content', data: await service.getAdminView({ admin: req.admin }) });
};

const update = async (req, res) => {
  const data = await service.update({ admin: req.admin, data: req.validated.body, req });
  res.json({ success: true, message: data.changed.length ? 'Saved' : 'Saved (nothing changed)', data });
};

module.exports = { getPopular, getTrust, getHelp, getForAdmin, update };
