// Google Maps Platform (web services), called only from the server.
//
// Configuration: GOOGLE_MAPS_SERVER_KEY (backend/.env or the hosting platform). Restrict the
// key to Places API (New), Geocoding API and Routes API. It is NOT the app's own map key and
// is never sent to a client or logged. Without it address search answers 503
// MAPS_NOT_CONFIGURED and the arrival time is left out; nothing else changes.
//
// Only the cheapest ("Essentials") fields and options are requested: a wider field mask or
// a traffic-aware route is billed at a higher rate.
const config = require('./env');
const ApiError = require('../utils/ApiError');

const PLACES = 'https://places.googleapis.com/v1';
const TIMEOUT_MS = 5000;

const latLng = (p) => ({ latitude: p.latitude, longitude: p.longitude });

const createMaps = ({ key = config.maps.serverKey, fetch: send = (...args) => fetch(...args), log = console.error } = {}) => {
  const unavailable = (what, reason) => {
    // Never the address of the request: the Geocoding key is part of it.
    log(`[maps] ${what} failed: ${reason}`);
    return new ApiError(502, 'The map service is not answering. Please try again.', undefined, 'MAPS_UNAVAILABLE');
  };

  const call = async (what, url, { fields, body } = {}) => {
    if (!key) throw new ApiError(503, 'Address search is not available yet', undefined, 'MAPS_NOT_CONFIGURED');
    let status;
    let data;
    try {
      const res = await send(url, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(fields ? { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': fields } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
      data = await res.json();
    } catch (err) {
      throw unavailable(what, err.name || 'network error');
    }
    if (status >= 400) {
      if (what === 'place' && (status === 404 || status === 400) && data?.error?.status !== 'FAILED_PRECONDITION' && !/api key/i.test(data?.error?.message || '')) {
        throw new ApiError(404, 'This address was not found. Search again.', undefined, 'PLACE_NOT_FOUND');
      }
      throw unavailable(what, `${status} ${data?.error?.status || ''}`.trim());
    }
    return data;
  };

  return {
    ready: Boolean(key),

    // near: optional { latitude, longitude } - nearer places come first.
    autocomplete: async ({ input, sessionToken, language, near }) => {
      const data = await call('autocomplete', `${PLACES}/places:autocomplete`, {
        fields: 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat',
        body: {
          input,
          languageCode: language,
          includedRegionCodes: ['in'],
          ...(sessionToken ? { sessionToken } : {}),
          ...(near ? { locationBias: { circle: { center: latLng(near), radius: 30000 } } } : {}),
        },
      });
      return (data.suggestions || []).map((s) => s.placePrediction).filter(Boolean);
    },

    // -> { formattedAddress, location: { latitude, longitude }, addressComponents }
    place: ({ placeId, sessionToken, language }) => {
      const query = new URLSearchParams({ languageCode: language, ...(sessionToken ? { sessionToken } : {}) });
      return call('place', `${PLACES}/places/${encodeURIComponent(placeId)}?${query}`, { fields: 'formattedAddress,location,addressComponents' });
    },

    // -> results, most exact first ([] when there is no address at this point)
    reverseGeocode: async ({ latitude, longitude, language }) => {
      const query = new URLSearchParams({ latlng: `${latitude},${longitude}`, language, key: key || '' });
      const data = await call('geocode', `https://maps.googleapis.com/maps/api/geocode/json?${query}`);
      // This API answers 200 with its own status, also when the key is refused.
      if (data.status === 'ZERO_RESULTS') return [];
      if (data.status !== 'OK') throw unavailable('geocode', data.status || 'no status');
      return data.results || [];
    },

    // Road distance and usual driving time -> { distanceMeters, seconds } or null (no road).
    route: async ({ from, to }) => {
      const data = await call('route', 'https://routes.googleapis.com/directions/v2:computeRoutes', {
        fields: 'routes.duration,routes.distanceMeters',
        body: {
          origin: { location: { latLng: latLng(from) } },
          destination: { location: { latLng: latLng(to) } },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_UNAWARE',
        },
      });
      const r = data.routes?.[0];
      const seconds = parseFloat(r?.duration);
      return r && Number.isFinite(seconds) ? { distanceMeters: r.distanceMeters ?? 0, seconds } : null;
    },
  };
};

let shared = null;
module.exports = { createMaps, getMaps: () => (shared ??= createMaps()) };
