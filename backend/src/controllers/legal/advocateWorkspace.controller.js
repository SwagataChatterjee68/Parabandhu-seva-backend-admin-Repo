// /api/advocate (approved advocates): own profile, weekly hours and leave.
const profiles = require('../../services/legal/advocateProfile.service');
const availability = require('../../services/legal/advocateAvailability.service');

const ok = (res, message, data) => res.json({ success: true, message, data });
const own = (req) => ({ userId: req.auth.userId });

const getProfile = async (req, res) => ok(res, 'Your advocate profile', await profiles.getWorkspaceProfile(own(req)));
const saveProfile = async (req, res) => ok(res, 'Profile saved', await profiles.saveWorkspaceProfile({ ...own(req), data: req.validated.body }));
const getWeek = async (req, res) => ok(res, 'Weekly hours', await availability.getWeek(own(req)));
const saveWeek = async (req, res) => ok(res, 'Weekly hours saved', await availability.saveWeek({ ...own(req), ...req.validated.body }));
const listTimeOff = async (req, res) => ok(res, 'Leave', await availability.listTimeOff(own(req)));
const addTimeOff = async (req, res) => {
  res.status(201).json({ success: true, message: 'Leave added', data: await availability.addTimeOff({ ...own(req), ...req.validated.body }) });
};
const removeTimeOff = async (req, res) => ok(res, 'Leave removed', await availability.removeTimeOff({ ...own(req), ...req.validated.params }));

module.exports = { getProfile, saveProfile, getWeek, saveWeek, listTimeOff, addTimeOff, removeTimeOff };
