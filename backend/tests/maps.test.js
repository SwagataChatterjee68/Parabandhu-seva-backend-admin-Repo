// Address search, map pin (/api/maps) and the Google client. NO NETWORK, NO DATABASE:
// Google is a fake fetch, the login a header stub.
//
//   node --test tests/maps.test.js      (part of `npm run test:safe`)
const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');

const auth = require('../src/middleware/auth');
const realUser = auth.authenticateUser;
auth.authenticateUser = async (req, res, next) => {
  if (!req.get('X-Test-User')) return realUser(req, res, next);
  req.auth = { userId: 7, userPublicId: 'u-7', sessionId: 1 };
  return next();
};
const mapsConfig = require('../src/config/maps');
let current;
mapsConfig.getMaps = () => current;
const { createMaps } = mapsConfig;
const service = require('../src/services/maps.service');
const { createAddressBody } = require('../src/validators/customerAddress.validators');
const errorHandler = require('../src/middleware/errorHandler');

const KEY = 'test-server-key';
const c = (long, ...types) => ({ longText: long, shortText: long === 'India' ? 'IN' : long, types });
const COMPONENTS = [
  c('12', 'street_number'),
  c('Lake Road', 'route'),
  c('Kalighat', 'sublocality', 'sublocality_level_1'),
  c('Kolkata', 'locality'),
  c('Kolkata District', 'administrative_area_level_3'),
  c('Presidency Division', 'administrative_area_level_2'),
  c('West Bengal', 'administrative_area_level_1'),
  c('India', 'country'),
  c('700029', 'postal_code'),
];
const old = (list) => list.map((x) => ({ long_name: x.longText, short_name: x.shortText, types: x.types }));

// answers: [status, body] or an Error, one per request.
const google = (...answers) => {
  const calls = [];
  const logs = [];
  const maps = createMaps({
    key: KEY,
    log: (m) => logs.push(m),
    fetch: async (url, options) => {
      calls.push({ url, ...options, body: options.body && JSON.parse(options.body) });
      const a = answers.shift();
      if (a instanceof Error) throw a;
      return { status: a[0], json: async () => a[1] };
    },
  });
  return { maps, calls, logs };
};
const rejectsWith = (promise, status, code) => assert.rejects(promise, (e) => (assert.deepEqual([e.statusCode, e.errorCode], [status, code], e.stack), true));

describe('Google client', () => {
  test('search: India only, session token, bias, cheap fields', async () => {
    const { maps, calls } = google([200, { suggestions: [{ placePrediction: { placeId: 'p1', text: { text: 'Lake Road, Kolkata' }, structuredFormat: { mainText: { text: 'Lake Road' }, secondaryText: { text: 'Kolkata' } } } }, {}] }], [200, {}]);
    const out = await service.search({ q: 'lake', sessionToken: 'session-1', lat: 22.5, lng: 88.3, language: 'bn' }, { maps });
    assert.deepEqual(out.items, [{ placeId: 'p1', title: 'Lake Road', subtitle: 'Kolkata' }]);
    assert.deepEqual([calls[0].method, calls[0].url], ['POST', 'https://places.googleapis.com/v1/places:autocomplete']);
    assert.deepEqual(calls[0].body, { input: 'lake', languageCode: 'bn', includedRegionCodes: ['in'], sessionToken: 'session-1', locationBias: { circle: { center: { latitude: 22.5, longitude: 88.3 }, radius: 30000 } } });
    assert.equal(calls[0].headers['X-Goog-Api-Key'], KEY);
    assert.deepEqual((await service.search({ q: 'zzz', language: 'en' }, { maps })).items, []);
    assert.equal('locationBias' in calls[1].body, false);
  });

  test('place: address fields that the address form accepts', async () => {
    const { maps, calls } = google([200, { formattedAddress: '12 Lake Road, Kolkata', location: { latitude: 22.51512345678, longitude: 88.3535 }, addressComponents: COMPONENTS }]);
    const { address } = await service.getPlace({ placeId: 'ChIJ_1', sessionToken: 'session-1', language: 'en' }, { maps });
    assert.deepEqual(address, {
      formattedAddress: '12 Lake Road, Kolkata', addressLine1: '12 Lake Road', addressLine2: 'Kalighat', city: 'Kolkata', district: 'Kolkata District',
      state: 'West Bengal', postalCode: '700029', countryCode: 'IN', latitude: 22.5151235, longitude: 88.3535,
    });
    const { formattedAddress, ...form } = address;
    assert.equal(createAddressBody.safeParse({ label: 'HOME', ...form }).success, true);
    assert.equal(calls[0].headers['X-Goog-FieldMask'], 'formattedAddress,location,addressComponents');
    assert.ok(calls[0].url.endsWith('/places/ChIJ_1?languageCode=en&sessionToken=session-1'));
  });

  test('pin: keeps the pin, skips plus codes, fills gaps from wider results', async () => {
    const results = [
      { types: ['plus_code'], formatted_address: 'G9F3+22 Kolkata', address_components: [] },
      { types: ['route'], formatted_address: 'Lake Road, Kolkata', address_components: old(COMPONENTS.slice(1, 4)) },
      { types: ['postal_code'], formatted_address: '700029', address_components: old(COMPONENTS) },
    ];
    const { maps, calls } = google([200, { status: 'OK', results }], [200, { status: 'ZERO_RESULTS' }], [200, { status: 'OK', results: results.slice(0, 1) }]);
    const at = { lat: 22.6, lng: 88.4, language: 'en' };
    const { address } = await service.reverse(at, { maps });
    assert.deepEqual([address.addressLine1, address.latitude, address.longitude, address.postalCode, address.state, address.countryCode], ['Lake Road', 22.6, 88.4, '700029', 'West Bengal', 'IN']);
    assert.ok(calls[0].url.includes('latlng=22.6%2C88.4'));
    assert.deepEqual(await service.reverse(at, { maps }), { address: null });
    assert.deepEqual(await service.reverse(at, { maps }), { address: null });
  });

  test('route: without traffic (cheaper); null when there is no road', async () => {
    const { maps, calls } = google([200, { routes: [{ distanceMeters: 1200, duration: '301s' }] }], [200, {}]);
    const trip = { from: { latitude: 1, longitude: 2 }, to: { latitude: 3, longitude: 4, city: 'x' } };
    assert.deepEqual(await maps.route(trip), { distanceMeters: 1200, seconds: 301 });
    assert.equal(calls[0].body.routingPreference, 'TRAFFIC_UNAWARE');
    assert.deepEqual(calls[0].body.destination, { location: { latLng: { latitude: 3, longitude: 4 } } });
    assert.equal(await maps.route(trip), null);
  });

  test('failures: no key, refused key, timeout, unknown place; the key is never logged or shown', async () => {
    await rejectsWith(createMaps({ key: '' }).autocomplete({ input: 'abc' }), 503, 'MAPS_NOT_CONFIGURED');
    assert.equal(require('../src/config/env').maps.serverKey, '', 'tests can never reach Google');
    const { maps, logs } = google(
      [403, { error: { status: 'PERMISSION_DENIED', message: KEY } }],
      [200, { status: 'REQUEST_DENIED', error_message: KEY }],
      Object.assign(new Error(`https://x?key=${KEY}`), { name: 'TimeoutError' }),
      [400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid' } }],
      [404, { error: { status: 'NOT_FOUND' } }]
    );
    await rejectsWith(maps.autocomplete({ input: 'abc' }), 502, 'MAPS_UNAVAILABLE');
    await rejectsWith(maps.reverseGeocode({ latitude: 1, longitude: 1, language: 'en' }), 502, 'MAPS_UNAVAILABLE');
    await rejectsWith(maps.route({ from: {}, to: {} }), 502, 'MAPS_UNAVAILABLE');
    await rejectsWith(maps.place({ placeId: 'x', language: 'en' }), 502, 'MAPS_UNAVAILABLE');
    await rejectsWith(maps.place({ placeId: 'x', language: 'en' }), 404, 'PLACE_NOT_FOUND');
    assert.equal(logs.length, 4);
    assert.equal(logs.join().includes(KEY), false);
  });
});

describe('HTTP', () => {
  let server;
  before(async () => {
    const app = express();
    app.use('/api', require('../src/routes'));
    app.use(errorHandler);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  after(() => new Promise((resolve) => server.close(resolve)));
  const get = (path, headers = { 'X-Test-User': '7' }) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port: server.address().port, path: `/api/maps${path}`, headers, agent: false }, (res) => {
          let text = '';
          res.on('data', (d) => (text += d));
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
        })
        .on('error', reject);
    });

  test('login needed; bad input never reaches Google; answers', async () => {
    const g = google([200, { suggestions: [] }], [200, { status: 'ZERO_RESULTS' }]);
    current = g.maps;
    for (const path of ['/search?q=lake', '/reverse?lat=22&lng=88', '/places/ChIJabcdefgh']) assert.equal((await get(path, {})).status, 401, path);
    for (const path of ['/search?q=la', '/search', '/search?q=lake&lat=22', '/search?q=lake&language=xx', '/search?q=lake&key=1', '/reverse?lat=0&lng=0', '/reverse?lat=22', '/reverse?lat=99&lng=88', '/places/a%2Fb']) {
      assert.equal((await get(path)).status, 400, path);
    }
    assert.equal(g.calls.length, 0);
    const found = await get('/search?q=lake&lat=22.5&lng=88.3');
    assert.deepEqual([found.status, found.body.data], [200, { items: [] }]);
    const pin = await get('/reverse?lat=22.5&lng=88.3');
    assert.deepEqual([pin.status, pin.body.data], [200, { address: null }]);
    current = createMaps({ key: '' });
    assert.deepEqual([(await get('/search?q=lake')).body.code], ['MAPS_NOT_CONFIGURED']);
  });
});
