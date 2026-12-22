// Provider service listings (/api/provider/...). Requires an ACTIVE SERVICE_PROVIDER role.
const listingService = require('../services/providerListing.service');
const areaService = require('../services/providerServiceArea.service');
const availabilityService = require('../services/providerAvailability.service');

const STATUS_MESSAGES = {
  PAUSE: 'Listing paused',
  RESUME: 'Listing resumed',
  SUBMIT: 'Listing submitted for approval',
  ARCHIVE: 'Listing archived',
};

const listServiceCatalog = async (req, res) => {
  const data = await listingService.listAvailableCatalog(req.validated.query);
  res.json({ success: true, message: 'Available services', data });
};

const listListings = async (req, res) => {
  const data = await listingService.listOwn({ userId: req.auth.userId, query: req.validated.query });
  res.json({ success: true, message: 'Your service listings', data });
};

const getListing = async (req, res) => {
  const listing = await listingService.getOwn({ userId: req.auth.userId, listingId: req.validated.params.serviceId });
  res.json({ success: true, message: 'Service listing', data: { listing } });
};

const createListing = async (req, res) => {
  const listing = await listingService.create({ userId: req.auth.userId, data: req.validated.body });
  res.status(201).json({ success: true, message: 'Listing created and sent for Admin approval', data: { listing } });
};

const updateListing = async (req, res) => {
  const { listing, resubmitted } = await listingService.update({
    userId: req.auth.userId,
    listingId: req.validated.params.serviceId,
    data: req.validated.body,
  });
  res.json({
    success: true,
    message: resubmitted ? 'Listing updated and sent for Admin approval again' : 'Listing updated',
    data: { listing },
  });
};

const changeListingStatus = async (req, res) => {
  const { action } = req.validated.body;
  const listing = await listingService.changeStatus({ userId: req.auth.userId, listingId: req.validated.params.serviceId, action });
  res.json({ success: true, message: STATUS_MESSAGES[action], data: { listing } });
};

// --- Service areas (Phase 6.4) ---

const listServiceAreas = async (req, res) => {
  const data = await areaService.list({ userId: req.auth.userId });
  res.json({ success: true, message: 'Your service areas', data });
};

const createServiceArea = async (req, res) => {
  const area = await areaService.create({ userId: req.auth.userId, data: req.validated.body });
  res.status(201).json({ success: true, message: 'Service area created', data: { area } });
};

const updateServiceArea = async (req, res) => {
  const area = await areaService.update({ userId: req.auth.userId, areaId: req.validated.params.areaId, data: req.validated.body });
  res.json({ success: true, message: 'Service area updated', data: { area } });
};

const deleteServiceArea = async (req, res) => {
  const data = await areaService.remove({ userId: req.auth.userId, areaId: req.validated.params.areaId });
  res.json({ success: true, message: 'Service area deleted', data });
};

// --- Availability (Phase 6.4) ---

const getAvailability = async (req, res) => {
  const availability = await availabilityService.get({ userId: req.auth.userId });
  res.json({ success: true, message: 'Your availability', data: { availability } });
};

const updateAvailability = async (req, res) => {
  const availability = await availabilityService.update({ userId: req.auth.userId, data: req.validated.body });
  res.json({ success: true, message: 'Availability updated', data: { availability } });
};

const availabilityHeartbeat = async (req, res) => {
  const { accepted, ...availability } = await availabilityService.heartbeat({ userId: req.auth.userId });
  res.json({
    success: true,
    message: accepted ? 'Heartbeat received' : 'You are offline. Go online first; the heartbeat was not recorded.',
    data: { accepted, availability },
  });
};

module.exports = {
  getAvailability,
  updateAvailability,
  availabilityHeartbeat,
  listServiceCatalog,
  listListings,
  getListing,
  createListing,
  updateListing,
  changeListingStatus,
  listServiceAreas,
  createServiceArea,
  updateServiceArea,
  deleteServiceArea,
};
