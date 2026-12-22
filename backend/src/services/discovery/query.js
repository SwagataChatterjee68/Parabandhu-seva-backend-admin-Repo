// Candidate search for provider discovery: ONE parameterised SQL statement
// (Prisma.sql - every value is a bound parameter, never string-concatenated).
//
// Eligibility (hard filters):
//   * listing: this catalog service, status PUBLISHED, approved by an Admin (approved_at set)
//   * provider profile: verification_status APPROVED
//   * provider user: status ACTIVE, not deleted, has the SERVICE_PROVIDER role
//     (user_roles row + APPROVED profile = the same "ACTIVE role" rule as requireRole)
//   * not the signed-in customer's own listing
//   (the catalog service itself - ACTIVE, published, active SERVICE category - is
//    checked before this query runs)
//
// Coverage (Phase 6.9 Provider Coverage):
//   Customer Discovery Radius AND (effective listing circle OR applicable area circle)
//   * Effective centre: the listing's own pin when both listing coordinates are set
//     (not 0,0); otherwise the provider's Base Location (not 0,0); otherwise none.
//   * Effective listing circle: effective centre + the listing radius (service_radius_km).
//   * Applicable areas: the provider's service_areas for THIS catalog service
//     (Additional Service Areas) plus the legacy provider-wide areas
//     (service_catalog_id IS NULL). They always apply, also when the listing has a pin.
//   * A circle covers the customer when distance(customer, centre) <= its radius.
//   * Distance (shown rounded to customers): from the effective centre. A listing with
//     no effective centre is found only when an area covers the customer; its distance
//     is then the distance to the nearest covering area centre.
//   * Customer Discovery Radius: that distance must be <= searchRadiusKm.
//   * Neither the effective circle nor any area covers the customer -> not returned.
//   One row per listing (a provider has at most one listing per catalog service, so a
//   provider also appears at most once).
//
// Distances come from MariaDB ST_Distance_Sphere (metres). Bounding boxes let the
// (latitude, longitude) indexes skip far-away rows before the exact check: the
// effective centre must be inside the search box; an area centre inside a box of the
// largest possible area radius (COVERAGE_RADIUS_LIMIT_KM).
const { Prisma } = require('../../../generated/prisma');
const { boundingBox } = require('./geo');
const { COVERAGE_RADIUS_LIMIT_KM } = require('../providerCoverage/settings');

const MAX_CANDIDATES = 2000;

const hasPinSql = (lat, lng) => Prisma.sql`(${lat} IS NOT NULL AND ${lng} IS NOT NULL AND NOT (${lat} = 0 AND ${lng} = 0))`;

// listingId (optional, Phase 6.8 booking): check ONE listing with exactly the same
// eligibility and coverage rules. Omitted -> the discovery query.
const buildCandidatesSql = ({ serviceCatalogId, lat, lng, excludeUserId, searchRadiusKm, box, limit = MAX_CANDIDATES, listingId }) => {
  const areaBox = boundingBox(lat, lng, COVERAGE_RADIUS_LIMIT_KM);
  const listingPin = hasPinSql(Prisma.raw('l.latitude'), Prisma.raw('l.longitude'));
  const basePin = hasPinSql(Prisma.raw('p.base_latitude'), Prisma.raw('p.base_longitude'));
  return Prisma.sql`
WITH eligible AS (
  SELECT l.id AS listing_id,
         l.provider_id,
         l.service_catalog_id,
         CASE WHEN ${listingPin} THEN l.latitude WHEN ${basePin} THEN p.base_latitude END AS c_lat,
         CASE WHEN ${listingPin} THEN l.longitude WHEN ${basePin} THEN p.base_longitude END AS c_lng,
         l.service_radius_km AS c_radius_km
    FROM service_listings l
    JOIN provider_profiles p ON p.id = l.provider_id AND p.verification_status = 'APPROVED'
    JOIN users u ON u.id = p.user_id AND u.status = 'ACTIVE' AND u.deleted_at IS NULL
   WHERE l.service_catalog_id = ${serviceCatalogId}${listingId === undefined || listingId === null ? Prisma.empty : Prisma.sql`
     AND l.id = ${listingId}`}
     AND l.status = 'PUBLISHED'
     AND l.approved_at IS NOT NULL
     AND u.id <> ${excludeUserId}
     AND EXISTS (
           SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
            WHERE ur.user_id = u.id AND r.role_key = 'SERVICE_PROVIDER')
),
centred AS (
  SELECT e.listing_id, e.provider_id, e.service_catalog_id, e.c_radius_km,
         CASE WHEN e.c_lat IS NULL THEN NULL
              ELSE ST_Distance_Sphere(POINT(e.c_lng, e.c_lat), POINT(${lng}, ${lat})) END AS centre_m
    FROM eligible e
   WHERE e.c_lat IS NULL
      OR (e.c_lat BETWEEN ${box.minLat} AND ${box.maxLat}
          AND e.c_lng BETWEEN ${box.minLng} AND ${box.maxLng})
),
area_hits AS (
  SELECT h.listing_id, h.area_m, h.area_id,
         ROW_NUMBER() OVER (PARTITION BY h.listing_id ORDER BY h.area_m, h.area_id) AS rn
    FROM (
      SELECT c.listing_id,
             ST_Distance_Sphere(POINT(sa.longitude, sa.latitude), POINT(${lng}, ${lat})) AS area_m,
             sa.radius_km AS area_km,
             sa.id AS area_id
        FROM centred c
        JOIN service_areas sa
          ON sa.provider_id = c.provider_id
         AND (sa.service_catalog_id = c.service_catalog_id OR sa.service_catalog_id IS NULL)
       WHERE sa.latitude BETWEEN ${areaBox.minLat} AND ${areaBox.maxLat}
         AND sa.longitude BETWEEN ${areaBox.minLng} AND ${areaBox.maxLng}
    ) h
   WHERE h.area_m <= h.area_km * 1000
),
matched AS (
  SELECT c.listing_id,
         COALESCE(c.centre_m, a.area_m) AS distance_m,
         a.area_id
    FROM centred c
    LEFT JOIN area_hits a ON a.listing_id = c.listing_id AND a.rn = 1
   WHERE (c.centre_m IS NOT NULL AND c.centre_m <= c.c_radius_km * 1000)
      OR a.listing_id IS NOT NULL
)
SELECT listing_id, distance_m, area_id
  FROM matched
 WHERE distance_m <= ${searchRadiusKm * 1000}
 ORDER BY distance_m, listing_id
 LIMIT ${limit}`;
};

module.exports = { MAX_CANDIDATES, buildCandidatesSql };
