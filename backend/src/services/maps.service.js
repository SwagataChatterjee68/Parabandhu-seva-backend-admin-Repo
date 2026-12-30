// Address search and map pin for the app, and the arrival time of a provider on the way.
// Google is called through src/config/maps.js.
//
// `address` has the same field names as POST /api/customer/addresses, so the app can fill
// its form with it. Everything stays editable: Google does not know every house, and fields
// it does not know are null.
const mapsConfig = require('../config/maps');

const cut = (text, max) => (text ? String(text).slice(0, max) : null);
const round = (n, decimals) => Number(Number(n).toFixed(decimals));

// Both Google formats: Places (longText/shortText) and Geocoding (long_name/short_name).
const toAddress = ({ components = [], formatted = '', latitude, longitude }) => {
  const get = (type, short = false) => {
    const c = components.find((x) => (x.types || []).includes(type));
    if (!c) return null;
    return (short ? c.shortText ?? c.short_name : c.longText ?? c.long_name) || null;
  };
  const join = (...parts) => [...new Set(parts.filter(Boolean))].join(', ') || null;
  const street = [get('street_number'), get('route')].filter(Boolean).join(' ') || null;
  const area = join(get('neighborhood'), get('sublocality_level_2'), get('sublocality_level_1') || get('sublocality'));
  const line1 = join(get('subpremise'), get('premise'), street);
  // In India level 3 is the district; level 2 is the division above it.
  const district = get('administrative_area_level_3') || get('administrative_area_level_2');
  return {
    formattedAddress: formatted || null,
    addressLine1: cut(line1 || area || formatted.split(',')[0].trim(), 255),
    addressLine2: cut(line1 ? area : null, 255),
    city: cut(get('locality') || get('postal_town') || district, 100),
    district: cut(district, 100),
    state: cut(get('administrative_area_level_1'), 100),
    postalCode: cut(get('postal_code'), 12),
    countryCode: get('country', true),
    latitude: round(latitude, 7),
    longitude: round(longitude, 7),
  };
};

const search = async ({ q, sessionToken, lat, lng, language }, deps = {}) => {
  const near = lat === undefined ? undefined : { latitude: lat, longitude: lng };
  const places = await (deps.maps || mapsConfig.getMaps()).autocomplete({ input: q, sessionToken, language, near });
  return {
    items: places.map((p) => ({
      placeId: p.placeId,
      title: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '',
      subtitle: p.structuredFormat?.secondaryText?.text ?? null,
    })),
  };
};

const getPlace = async ({ placeId, sessionToken, language }, deps = {}) => {
  const p = await (deps.maps || mapsConfig.getMaps()).place({ placeId, sessionToken, language });
  return { address: toAddress({ components: p.addressComponents, formatted: p.formattedAddress, ...p.location }) };
};

// address: null when there is no known address at the pin (sea, border): the user types it.
const reverse = async ({ lat, lng, language }, deps = {}) => {
  const results = await (deps.maps || mapsConfig.getMaps()).reverseGeocode({ latitude: lat, longitude: lng, language });
  // "PLUS CODE, City" results are no use as an address line.
  const real = results.filter((r) => !(r.types || []).includes('plus_code'));
  if (!real.length) return { address: null };
  // The pin itself, not the middle of the building or road Google found.
  const all = real.map((r) => toAddress({ components: r.address_components, formatted: r.formatted_address, latitude: lat, longitude: lng }));
  const address = all[0];
  // The most exact result sometimes has no PIN code or district; a wider one has.
  for (const field of ['city', 'district', 'state', 'postalCode', 'countryCode']) address[field] ??= all.find((a) => a[field])?.[field] ?? null;
  return { address };
};

// ---- Arrival time -------------------------------------------------------------------
// The customer's phone asks for the position every 15 seconds; Google is asked at most
// once in 2 minutes per booking (also after a failure). Kept in memory: a second API
// instance only means one more request.
const ETA_TTL_MS = 2 * 60 * 1000;
const etas = new Map(); // booking id -> { at, trip: Promise<route | null> }

const arrival = async ({ bookingId, from, to, now }, deps = {}) => {
  const maps = deps.maps || mapsConfig.getMaps();
  if (!maps.ready) return null;
  const id = String(bookingId);
  const time = now.getTime();
  let entry = etas.get(id);
  if (!entry || time - entry.at >= ETA_TTL_MS || time < entry.at) {
    for (const [key, e] of etas) if (time - e.at >= ETA_TTL_MS) etas.delete(key);
    // Best effort: the position is shown without an arrival time when Google fails.
    entry = { at: time, trip: maps.route({ from, to }).catch(() => null) };
    etas.set(id, entry);
  }
  const trip = await entry.trip;
  if (!trip) return null;
  const arrivesAt = new Date(entry.at + trip.seconds * 1000);
  return {
    minutes: Math.max(1, Math.ceil((arrivesAt.getTime() - time) / 60000)),
    arrivesAt: arrivesAt.toISOString(),
    roadDistanceKm: round(trip.distanceMeters / 1000, 1),
    calculatedAt: new Date(entry.at).toISOString(),
  };
};

module.exports = { search, getPlace, reverse, arrival, toAddress, forgetArrivals: () => etas.clear() };
