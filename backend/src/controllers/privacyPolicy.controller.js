// Privacy policy: public read for the app, Admin panel read and save.
const service = require('../services/privacyPolicy.service');

const getPublic = async (req, res) => {
  res.json({ success: true, message: 'Privacy policy', data: await service.getPublic() });
};

const getForAdmin = async (req, res) => {
  res.json({ success: true, message: 'Privacy policy', data: await service.getAdminView({ admin: req.admin }) });
};

const update = async (req, res) => {
  const data = await service.update({ admin: req.admin, data: req.validated.body, req });
  res.json({ success: true, message: data.changed.length ? 'Privacy policy saved' : 'Privacy policy saved (nothing changed)', data });
};

module.exports = { getPublic, getForAdmin, update };
