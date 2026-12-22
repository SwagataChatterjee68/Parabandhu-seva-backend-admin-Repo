// Provider Coverage (Phase 6.9), /api/provider/... Requires an ACTIVE SERVICE_PROVIDER role
// (enforced on the router). Ownership, the post-approval switch and limits are enforced
// in services/providerCoverage.service.js.
const service = require('../services/providerCoverage.service');

const getOverview = async (req, res) => {
  const data = await service.getOverview({ userId: req.auth.userId });
  res.json({ success: true, message: 'Your coverage', data });
};

const getBaseLocation = async (req, res) => {
  const data = await service.getBaseLocation({ userId: req.auth.userId });
  res.json({ success: true, message: 'Your base location', data });
};

const updateBaseLocation = async (req, res) => {
  const data = await service.updateBaseLocation({ userId: req.auth.userId, data: req.validated.body });
  res.json({ success: true, message: 'Base location saved', data });
};

const getListingCoverage = async (req, res) => {
  const data = await service.getListingCoverage({ userId: req.auth.userId, listingId: req.validated.params.serviceId });
  res.json({ success: true, message: 'Listing coverage', data });
};

const updateListingCoverage = async (req, res) => {
  const data = await service.updateListingRadius({ userId: req.auth.userId, listingId: req.validated.params.serviceId, data: req.validated.body });
  res.json({ success: true, message: 'Coverage radius saved', data });
};

const listListingAreas = async (req, res) => {
  const data = await service.listListingAreas({ userId: req.auth.userId, listingId: req.validated.params.serviceId });
  res.json({ success: true, message: 'Additional service areas', data });
};

const createListingArea = async (req, res) => {
  const area = await service.createListingArea({ userId: req.auth.userId, listingId: req.validated.params.serviceId, data: req.validated.body });
  res.status(201).json({ success: true, message: 'Additional service area created', data: { area } });
};

const updateListingArea = async (req, res) => {
  const { serviceId, areaId } = req.validated.params;
  const area = await service.updateListingArea({ userId: req.auth.userId, listingId: serviceId, areaId, data: req.validated.body });
  res.json({ success: true, message: 'Additional service area updated', data: { area } });
};

const deleteListingArea = async (req, res) => {
  const { serviceId, areaId } = req.validated.params;
  const data = await service.deleteListingArea({ userId: req.auth.userId, listingId: serviceId, areaId });
  res.json({ success: true, message: 'Additional service area deleted', data });
};

module.exports = {
  getOverview,
  getBaseLocation,
  updateBaseLocation,
  getListingCoverage,
  updateListingCoverage,
  listListingAreas,
  createListingArea,
  updateListingArea,
  deleteListingArea,
};
