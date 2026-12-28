// /api/provider - service provider workspace. Every route needs an app login AND
// the SERVICE_PROVIDER role in ACTIVE state (approved provider). Listings are
// always scoped to the signed-in provider (ownership is checked in the service).
const express = require('express');
const controller = require('../controllers/provider.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser, requireRole } = require('../middleware/auth');
const {
  catalogLookupQuery,
  listingListQuery,
  listingParams,
  createListingBody,
  updateListingBody,
  listingStatusBody,
  serviceAreaParams,
  createServiceAreaBody,
  updateServiceAreaBody,
  emptyQuery,
  emptyBody,
  availabilityBody,
} = require('../validators/provider.validators');
const bookingController = require('../controllers/serviceBooking.controller');
const coverageController = require('../controllers/providerCoverage.controller');
const coverage = require('../validators/providerCoverage.validators');
const bookingValidators = require('../validators/serviceBooking.validators');

const router = express.Router();

router.use(authenticateUser, requireRole('SERVICE_PROVIDER'));

// Catalog lookup: only Admin-approved (active + published) services can be listed.
router.get('/service-catalog', validate({ query: catalogLookupQuery }), controller.listServiceCatalog);

router.get('/services', validate({ query: listingListQuery }), controller.listListings);
router.post('/services', validate({ body: createListingBody }), controller.createListing);
router.get('/services/:serviceId', validate({ params: listingParams }), controller.getListing);
router.patch('/services/:serviceId', validate({ params: listingParams, body: updateListingBody }), controller.updateListing);
router.post('/services/:serviceId/status', validate({ params: listingParams, body: listingStatusBody }), controller.changeListingStatus);

// Service areas: provider-owned coverage circles (Phase 6.4).
router.get('/service-areas', validate({ query: emptyQuery }), controller.listServiceAreas);
router.post('/service-areas', validate({ body: createServiceAreaBody }), controller.createServiceArea);
router.patch('/service-areas/:areaId', validate({ params: serviceAreaParams, body: updateServiceAreaBody }), controller.updateServiceArea);
router.delete('/service-areas/:areaId', validate({ params: serviceAreaParams }), controller.deleteServiceArea);

// Provider Coverage (Phase 6.9): Base Location (provider-level), coverage radius and
// Additional Service Areas (per listing). Changes need the Admin setting
// allowProviderCoverageUpdatesAfterApproval and never change approval status.
router.get('/coverage', validate({ query: emptyQuery }), coverageController.getOverview);
router.get('/coverage/base-location', validate({ query: emptyQuery }), coverageController.getBaseLocation);
router.put('/coverage/base-location', validate({ body: coverage.baseLocationBody }), coverageController.updateBaseLocation);
router.get('/services/:serviceId/coverage', validate({ params: coverage.listingCoverageParams, query: emptyQuery }), coverageController.getListingCoverage);
router.patch(
  '/services/:serviceId/coverage',
  validate({ params: coverage.listingCoverageParams, body: coverage.listingCoverageBody }),
  coverageController.updateListingCoverage
);
router.get('/services/:serviceId/service-areas', validate({ params: coverage.listingCoverageParams, query: emptyQuery }), coverageController.listListingAreas);
router.post(
  '/services/:serviceId/service-areas',
  validate({ params: coverage.listingCoverageParams, body: coverage.createListingAreaBody }),
  coverageController.createListingArea
);
router.patch(
  '/services/:serviceId/service-areas/:areaId',
  validate({ params: coverage.listingAreaParams, body: coverage.updateListingAreaBody }),
  coverageController.updateListingArea
);
router.delete('/services/:serviceId/service-areas/:areaId', validate({ params: coverage.listingAreaParams }), coverageController.deleteListingArea);

// Availability: Online/Offline + Available/Busy, kept alive by the heartbeat (Phase 6.4).
// These three are counted by their own per-user limits (read 30/min, change
// 10/min, heartbeat 6/min) instead of the general one - applied in app.js
// (apiRateLimiter, src/middleware/rateLimiters.js) before this router runs.
router.get('/availability', validate({ query: emptyQuery }), controller.getAvailability);
router.patch('/availability', validate({ body: availabilityBody }), controller.updateAvailability);
router.post('/availability/heartbeat', validate({ body: emptyBody }), controller.availabilityHeartbeat);

// Bookings assigned to this provider (Phase 6.8). General /api rate limit.
const bookingId = { params: bookingValidators.bookingParams };
router.get('/bookings', validate({ query: bookingValidators.bookingListQuery }), bookingController.listProviderBookings);
router.get('/bookings/:bookingId', validate({ ...bookingId, query: bookingValidators.emptyQuery }), bookingController.getProviderBooking);
router.post('/bookings/:bookingId/accept', validate({ ...bookingId, body: bookingValidators.acceptBookingBody }), bookingController.acceptBooking);
router.post('/bookings/:bookingId/reject', validate({ ...bookingId, body: bookingValidators.rejectBookingBody }), bookingController.rejectBooking);
router.post('/bookings/:bookingId/start', validate({ ...bookingId, body: bookingValidators.emptyBody }), bookingController.startBooking);
router.post('/bookings/:bookingId/progress', validate({ ...bookingId, body: bookingValidators.progressBookingBody }), bookingController.updateBookingProgress);
router.post('/bookings/:bookingId/complete', validate({ ...bookingId, body: bookingValidators.completeBookingBody }), bookingController.completeBooking);
router.post('/bookings/:bookingId/cancel', validate({ ...bookingId, body: bookingValidators.providerCancelBookingBody }), bookingController.cancelProviderBooking);
router.post('/bookings/:bookingId/quote', validate({ ...bookingId, body: bookingValidators.quoteBody }), bookingController.sendQuote);
router.post('/bookings/:bookingId/cash-received', validate({ ...bookingId, body: bookingValidators.emptyBody }), bookingController.markCashReceived);
// On the way: PUT has its own per-user limit (30/min; rateLimiters.js).
router.put('/bookings/:bookingId/location', validate({ ...bookingId, body: bookingValidators.locationBody }), bookingController.shareLocation);
router.delete('/bookings/:bookingId/location', validate(bookingId), bookingController.stopLocation);
// Chat of a booking. Own per-user limits (read 60/min, send 20/min; rateLimiters.js).
router.get('/bookings/:bookingId/messages', validate({ ...bookingId, query: bookingValidators.messageListQuery }), bookingController.providerChat.list);
router.post('/bookings/:bookingId/messages', validate({ ...bookingId, body: bookingValidators.sendMessageBody }), bookingController.providerChat.send);
router.post('/bookings/:bookingId/messages/read', validate({ ...bookingId, body: bookingValidators.readMessagesBody }), bookingController.providerChat.read);
router.get('/working-hours', validate({ query: bookingValidators.emptyQuery }), bookingController.getWorkingHours);
router.put('/working-hours', validate({ body: bookingValidators.workingHoursBody }), bookingController.saveWorkingHours);
router.get('/cash-summary', validate({ query: bookingValidators.cashSummaryQuery }), bookingController.getCashSummary);

module.exports = router;
