// Provider availability state and result ordering for discovery (pure).
//
// Availability (provider_availability, Phase 6.4 migration):
//   * no row                          -> OFFLINE
//   * is_online = 0                   -> OFFLINE
//   * last_seen_at older than the TTL -> OFFLINE (stale app / lost connection)
//   * otherwise                       -> availability_status (AVAILABLE | BUSY)
// So an offline provider can never appear as AVAILABLE.
const AVAILABILITY_RANK = { AVAILABLE: 0, BUSY: 1, OFFLINE: 2 };

const deriveAvailability = (row, now, onlineTtlSeconds) => {
  if (!row || !row.isOnline || !row.lastSeenAt) return { online: false, status: 'OFFLINE' };
  const seen = row.lastSeenAt instanceof Date ? row.lastSeenAt.getTime() : new Date(row.lastSeenAt).getTime();
  if (!Number.isFinite(seen) || now.getTime() - seen > onlineTtlSeconds * 1000) return { online: false, status: 'OFFLINE' };
  return { online: true, status: row.availabilityStatus === 'BUSY' ? 'BUSY' : 'AVAILABLE' };
};

const SORTS = ['DISTANCE', 'PRICE_LOW_TO_HIGH', 'PRICE_HIGH_TO_LOW', 'RATING', 'EXPERIENCE'];

// FREE = 0; FIXED / HOURLY = base price; QUOTE (or a missing price) = no number.
const priceKey = (pricingModel, basePrice) => {
  if (pricingModel === 'FREE') return 0;
  if (pricingModel === 'QUOTE') return null;
  const n = basePrice === null || basePrice === undefined ? NaN : Number(basePrice);
  return Number.isFinite(n) ? n : null;
};

// Stable final tie-break. Works for numbers and BigInt ids (no subtraction, so a
// BigInt never reaches Array.prototype.sort).
const byId = (a, b) => (a.listingId < b.listingId ? -1 : a.listingId > b.listingId ? 1 : 0);

// item: { listingId, distanceKm, availabilityStatus, pricingModel, basePrice,
//         ratingAverage, ratingCount, experienceYears }
// Default order. bandKm = 0: nearest first, then AVAILABLE > BUSY > OFFLINE.
// bandKm > 0: distances are grouped into bands (0-2 km, 2-4 km ...) and
// availability decides inside a band, so a slightly nearer offline provider
// does not outrank an available one.
const byDistanceThenAvailability = (bandKm) => (a, b) => {
  const availability = AVAILABILITY_RANK[a.availabilityStatus] - AVAILABILITY_RANK[b.availabilityStatus];
  if (bandKm > 0) {
    const band = Math.floor(a.distanceKm / bandKm) - Math.floor(b.distanceKm / bandKm);
    return band || availability || a.distanceKm - b.distanceKm || byId(a, b);
  }
  return a.distanceKm - b.distanceKm || availability || byId(a, b);
};

const tieBreak = (a, b) =>
  a.distanceKm - b.distanceKm || AVAILABILITY_RANK[a.availabilityStatus] - AVAILABILITY_RANK[b.availabilityStatus] || byId(a, b);

const byPrice = (direction) => (a, b) => {
  const pa = priceKey(a.pricingModel, a.basePrice);
  const pb = priceKey(b.pricingModel, b.basePrice);
  // Listings without a number (QUOTE) always come after priced ones.
  if (pa === null && pb !== null) return 1;
  if (pb === null && pa !== null) return -1;
  if (pa !== null && pb !== null && pa !== pb) return direction === 'asc' ? pa - pb : pb - pa;
  return tieBreak(a, b);
};

const byRating = (a, b) => {
  const ra = a.ratingCount > 0;
  const rb = b.ratingCount > 0;
  if (ra !== rb) return ra ? -1 : 1; // rated providers first
  if (ra && rb) {
    const diff = Number(b.ratingAverage) - Number(a.ratingAverage) || b.ratingCount - a.ratingCount;
    if (diff) return diff;
  }
  return tieBreak(a, b);
};

const byExperience = (a, b) => (b.experienceYears || 0) - (a.experienceYears || 0) || tieBreak(a, b);

const comparatorFor = (sort, { distanceBandKm = 0 } = {}) => {
  switch (sort) {
    case 'PRICE_LOW_TO_HIGH':
      return byPrice('asc');
    case 'PRICE_HIGH_TO_LOW':
      return byPrice('desc');
    case 'RATING':
      return byRating;
    case 'EXPERIENCE':
      return byExperience;
    case 'DISTANCE':
    default:
      return byDistanceThenAvailability(distanceBandKm);
  }
};

const sortResults = (items, sort, opts) => [...items].sort(comparatorFor(sort, opts));

module.exports = { AVAILABILITY_RANK, SORTS, deriveAvailability, priceKey, comparatorFor, sortResults };
