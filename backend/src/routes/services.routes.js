// /api/services - public customer service catalog (no login needed; the general
// /api rate limit applies). Provider discovery
// (GET /api/services/:publicId/providers, Phase 6.4) requires an app login and is
// counted by its own per-user limit (60 / minute) INSTEAD of the general one;
// that limiter runs in app.js (apiRateLimiter) before this router is reached.
const express = require('express');
const controller = require('../controllers/catalog.controller');
const { validate } = require('../middleware/validate');
const { authenticateUser, requireRole } = require('../middleware/auth');
const { catalogCategoriesQuery, catalogListQuery, catalogServiceParams, discoveryQuery } = require('../validators/catalog.validators');
const bookingController = require('../controllers/serviceBooking.controller');
const { createBookingBody } = require('../validators/serviceBooking.validators');

const localServicesApp = require('../controllers/localServicesApp.controller');
const { popularQuery } = require('../validators/localServicesApp.validators');

const router = express.Router();

// Literal paths first, so "categories" is never read as a :publicId.
router.get('/categories', validate({ query: catalogCategoriesQuery }), controller.listCategories);
router.get('/popular', validate({ query: popularQuery }), localServicesApp.getPopular);
router.get('/trust', localServicesApp.getTrust);
router.get('/help', localServicesApp.getHelp);
router.get('/', validate({ query: catalogListQuery }), controller.listServices);
router.get('/:publicId', validate({ params: catalogServiceParams }), controller.getService);
router.get(
  '/:publicId/providers',
  authenticateUser,
  validate({ params: catalogServiceParams, query: discoveryQuery }),
  controller.listProviders
);
// Phase 6.8: book a provider for this catalog service. App login + CUSTOMER role
// (general /api rate limit). Price, customer and listing come from the server only.
router.post(
  '/:publicId/bookings',
  authenticateUser,
  requireRole('CUSTOMER'),
  validate({ params: catalogServiceParams, body: createBookingBody }),
  bookingController.createBooking
);

module.exports = router;
