// Geographic helpers for discovery (pure).
//
// The database computes exact distances with MariaDB ST_Distance_Sphere
// (verified on 10.4.32). These helpers build the bounding-box prefilter, give a
// JavaScript haversine for tests / checks, and round distances for privacy.
const EARTH_RADIUS_KM = 6371.0088; // mean Earth radius (IUGG)
const KM_PER_DEGREE_LAT = 111.045;

const toRad = (deg) => (deg * Math.PI) / 180;

const haversineKm = (lat1, lng1, lat2, lng2) => {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
};

// Box that contains every point within radiusKm of (lat, lng). Slightly
// generous on purpose; the exact distance check runs afterwards.
// Near the poles (or when the box would wrap the antimeridian) longitude is
// left unbounded rather than risk excluding a valid point.
const boundingBox = (lat, lng, radiusKm) => {
  const dLat = radiusKm / KM_PER_DEGREE_LAT;
  const minLat = Math.max(-90, lat - dLat);
  const maxLat = Math.min(90, lat + dLat);
  const cosLat = Math.cos(toRad(Math.max(Math.abs(minLat), Math.abs(maxLat))));
  if (cosLat < 1e-6) return { minLat, maxLat, minLng: -180, maxLng: 180 };
  const dLng = radiusKm / (KM_PER_DEGREE_LAT * cosLat);
  const minLng = lng - dLng;
  const maxLng = lng + dLng;
  if (minLng < -180 || maxLng > 180) return { minLat, maxLat, minLng: -180, maxLng: 180 };
  return { minLat, maxLat, minLng, maxLng };
};

// Distance shown to customers: rounded to the nearest `precisionKm` (privacy:
// exact distances from several points could reveal a provider's location).
// Never shown as 0: anything closer than one step is reported as one step.
const roundDistanceKm = (distanceKm, precisionKm) => {
  const steps = Math.max(1, Math.round(distanceKm / precisionKm));
  return Math.round(steps * precisionKm * 100) / 100;
};

module.exports = { EARTH_RADIUS_KM, KM_PER_DEGREE_LAT, haversineKm, boundingBox, roundDistanceKm };
