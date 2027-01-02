// /api/advocates: search, public profile and free slots. Closed by default (checked in the services).
const directory = require('../../services/legal/advocateDirectory.service');
const availability = require('../../services/legal/advocateAvailability.service');

const ok = (res, message, data) => res.json({ success: true, message, data });

const search = async (req, res) => ok(res, 'Advocates', await directory.search(req.validated.query));
const getProfile = async (req, res) => ok(res, 'Advocate', { advocate: await directory.getPublicProfile(req.validated.params) });
const getDates = async (req, res) => ok(res, 'Available dates', await availability.getDates({ ...req.validated.params, ...req.validated.query }));
const getSlots = async (req, res) => ok(res, 'Available slots', await availability.getSlots({ ...req.validated.params, ...req.validated.query }));

module.exports = { search, getProfile, getDates, getSlots };
