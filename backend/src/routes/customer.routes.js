// /api/customer - the signed-in customer's own data (Phase 6.7: saved addresses).
// Every route needs an app login (admin tokens are refused by audience) AND the
// CUSTOMER role, which every account receives on registration. An app acting as
// another role (X-Active-Role: SERVICE_PROVIDER, ...) gets 403 ACTIVE_ROLE_MISMATCH.
// Ownership is enforced in the service: only the caller's own addresses are visible.
// Counted by the general /api rate limit (app.js), like other app routes.
const express = require('express');
const controller = require('../controllers/customerAddress.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser, requireRole } = require('../middleware/auth');
const { createAddressBody, updateAddressBody, addressParams, emptyQuery, emptyBody } = require('../validators/customerAddress.validators');
const bookingController = require('../controllers/serviceBooking.controller');
const bookingValidators = require('../validators/serviceBooking.validators');

const router = express.Router();

router.use(authenticateUser, requireRole('CUSTOMER'));

router.get('/addresses', validate({ query: emptyQuery }), controller.listAddresses);
router.post('/addresses', validate({ body: createAddressBody }), controller.createAddress);
router.get('/addresses/:addressId', validate({ params: addressParams, query: emptyQuery }), controller.getAddress);
router.patch('/addresses/:addressId', validate({ params: addressParams, body: updateAddressBody }), controller.updateAddress);
router.patch('/addresses/:addressId/default', validate({ params: addressParams, body: emptyBody }), controller.setDefaultAddress);
router.delete('/addresses/:addressId', validate({ params: addressParams }), controller.deleteAddress);

// Phase 6.8: the customer's own service bookings (create: POST /api/services/:publicId/bookings).
router.get('/bookings', validate({ query: bookingValidators.customerBookingListQuery }), bookingController.listCustomerBookings);
router.get(
  '/bookings/:bookingId',
  validate({ params: bookingValidators.bookingParams, query: bookingValidators.emptyQuery }),
  bookingController.getCustomerBooking
);
router.post(
  '/bookings/:bookingId/cancel',
  validate({ params: bookingValidators.bookingParams, body: bookingValidators.cancelBookingBody }),
  bookingController.cancelBooking
);
// Ratings & Reviews tab: what the customer wrote (still to rate: /bookings?needsReview=true).
router.get('/reviews', validate({ query: bookingValidators.providerReviewsQuery }), bookingController.listOwnReviews);
const bookingId = { params: bookingValidators.bookingParams };
router.post('/bookings/:bookingId/reschedule', validate({ ...bookingId, body: bookingValidators.rescheduleBookingBody }), bookingController.rescheduleBooking);
router.post('/bookings/:bookingId/quote-decision', validate({ ...bookingId, body: bookingValidators.quoteDecisionBody }), bookingController.decideQuote);
router.post('/bookings/:bookingId/review', validate({ ...bookingId, body: bookingValidators.reviewBookingBody }), bookingController.reviewBooking);
router.post('/bookings/:bookingId/dispute', validate({ ...bookingId, body: bookingValidators.disputeBookingBody }), bookingController.disputeBooking);
// Provider on the way. Own per-user limit (30/min; rateLimiters.js).
router.get('/bookings/:bookingId/provider-location', validate({ ...bookingId, query: bookingValidators.emptyQuery }), bookingController.getProviderLocation);
// Chat of a booking. Own per-user limits (read 60/min, send 20/min; rateLimiters.js).
router.get('/bookings/:bookingId/messages', validate({ ...bookingId, query: bookingValidators.messageListQuery }), bookingController.customerChat.list);
router.post('/bookings/:bookingId/messages', validate({ ...bookingId, body: bookingValidators.sendMessageBody }), bookingController.customerChat.send);
router.post('/bookings/:bookingId/messages/read', validate({ ...bookingId, body: bookingValidators.readMessagesBody }), bookingController.customerChat.read);

module.exports = router;
