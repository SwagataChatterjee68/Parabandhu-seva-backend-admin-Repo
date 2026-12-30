// /api/maps - address search and map pin for signed-in app users (every call can cost
// money at Google, so never without a login). Own per-user limit (60/min; rateLimiters.js).
const express = require('express');
const maps = require('../services/maps.service');
const { validate } = require('../middleware/validate');
const { authenticateUser } = require('../middleware/auth');
const { searchQuery, placeParams, placeQuery, reverseQuery } = require('../validators/maps.validators');

const router = express.Router();
router.use(authenticateUser);

router.get('/search', validate({ query: searchQuery }), async (req, res) => {
  res.json({ success: true, message: 'Addresses', data: await maps.search(req.validated.query) });
});

router.get('/places/:placeId', validate({ params: placeParams, query: placeQuery }), async (req, res) => {
  res.json({ success: true, message: 'Address', data: await maps.getPlace({ ...req.validated.params, ...req.validated.query }) });
});

router.get('/reverse', validate({ query: reverseQuery }), async (req, res) => {
  const data = await maps.reverse(req.validated.query);
  res.json({ success: true, message: data.address ? 'Address' : 'No address found here', data });
});

module.exports = router;
