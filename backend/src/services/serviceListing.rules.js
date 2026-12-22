// Shared rules for provider listings (`service_listings`) that offer an
// Admin-managed catalog entry (`service_catalog`). Used by the provider API
// (/api/provider/...) and the admin API (/api/admin/...).
//
// Pricing rule: a listing's pricing (pricing_model, base_price) is ALWAYS the
// provider's own. The catalog's pricing is only a reference ("default pricing")
// and is never copied into, or used to overwrite, a listing.
const crypto = require('crypto');
const ApiError = require('../utils/ApiError');
const { validatePricingRules } = require('./admin/serviceCatalog.service');

const SERVICE_CATEGORY_TYPE = 'SERVICE';
const MAX_RADIUS_KM = 200;

const CATALOG_SELECT = {
  id: true,
  publicId: true,
  name: true,
  slug: true,
  description: true,
  imageUrl: true,
  pricingType: true,
  price: true,
  currency: true,
  status: true,
  isPublished: true,
  category: { select: { id: true, name: true, slug: true, isActive: true, categoryType: true } },
};

const formatMoney = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object' && typeof value.toFixed === 'function') return value.toFixed(2);
  const num = Number(value);
  return Number.isNaN(num) ? null : num.toFixed(2);
};

const formatDecimal = (value, digits) => {
  if (value === null || value === undefined) return null;
  const num = Number(typeof value === 'object' && typeof value.toString === 'function' ? value.toString() : value);
  return Number.isNaN(num) ? null : Number(num.toFixed(digits));
};

// Why a catalog entry can (not) take provider listings right now.
const catalogEligibility = (catalog) => {
  const reasons = [];
  if (!catalog) return { eligible: false, reasons: ['CATALOG_NOT_FOUND'] };
  if (catalog.status !== 'ACTIVE') reasons.push('CATALOG_INACTIVE');
  if (!catalog.isPublished) reasons.push('CATALOG_UNPUBLISHED');
  if (!catalog.category || !catalog.category.isActive) reasons.push('CATEGORY_INACTIVE');
  if (catalog.category && catalog.category.categoryType && catalog.category.categoryType !== SERVICE_CATEGORY_TYPE) {
    reasons.push('CATEGORY_NOT_SERVICE');
  }
  return { eligible: reasons.length === 0, reasons };
};

const assertCatalogEligible = (catalog) => {
  const { eligible, reasons } = catalogEligibility(catalog);
  if (!eligible) {
    throw new ApiError(
      409,
      'This service is not available for provider listings (it must be active, published and in an active SERVICE category)',
      { reasons },
      'SERVICE_CATALOG_UNAVAILABLE'
    );
  }
};

// Provider pricing: same rules as the catalog (FREE has no price, FIXED/HOURLY
// need one, QUOTE is optional, never negative), reported on `basePrice`.
const validateListingPricing = (pricingModel, basePrice) => {
  try {
    validatePricingRules(pricingModel, basePrice);
  } catch (err) {
    if (err instanceof ApiError && Array.isArray(err.details)) {
      err.details = err.details.map((d) => ({ ...d, field: 'basePrice', message: d.message.replace(/\bprice\b/, 'basePrice').replace('pricingType', 'pricingModel') }));
    }
    throw err;
  }
};

// Latitude and longitude are given together or not at all; radius is (0, 200] km.
const validateLocation = ({ latitude, longitude, serviceRadiusKm }) => {
  const hasLat = latitude !== null && latitude !== undefined;
  const hasLng = longitude !== null && longitude !== undefined;
  if (hasLat !== hasLng) {
    throw new ApiError(
      400,
      'Provide both latitude and longitude, or neither',
      [{ field: hasLat ? 'longitude' : 'latitude', message: 'latitude and longitude go together' }],
      'VALIDATION_ERROR'
    );
  }
  if (serviceRadiusKm !== undefined && serviceRadiusKm !== null) {
    const r = Number(serviceRadiusKm);
    if (!(r > 0 && r <= MAX_RADIUS_KM)) {
      throw new ApiError(400, `Service radius must be more than 0 and at most ${MAX_RADIUS_KM} km`, [{ field: 'serviceRadiusKm', message: 'Out of range' }], 'VALIDATION_ERROR');
    }
  }
};

const listingSlug = (title) => {
  const base = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180) || 'service';
  return `${base}-${crypto.randomBytes(4).toString('hex')}`;
};

// Status a listing moves to when its provider edits it: an approved, paused or
// rejected listing must be reviewed again before it is shown.
const NEEDS_REVIEW_AFTER_EDIT = new Set(['PUBLISHED', 'PAUSED', 'REJECTED']);

// Provider actions: from which statuses, to which status.
const PROVIDER_ACTIONS = {
  PAUSE: { from: ['PUBLISHED'], to: 'PAUSED' },
  RESUME: { from: ['PAUSED'], to: 'PUBLISHED' },
  SUBMIT: { from: ['DRAFT', 'REJECTED', 'ARCHIVED'], to: 'PENDING_APPROVAL' },
  ARCHIVE: { from: ['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'REJECTED', 'PAUSED'], to: 'ARCHIVED' },
};

// Admin decisions. REJECT on a PUBLISHED or PAUSED listing is the admin's
// "deactivate": it takes the listing off the marketplace until the provider
// changes it and it is approved again.
const ADMIN_DECISIONS = {
  APPROVE: { from: ['PENDING_APPROVAL'], to: 'PUBLISHED' },
  REJECT: { from: ['PENDING_APPROVAL', 'PUBLISHED', 'PAUSED'], to: 'REJECTED' },
};

const assertTransition = (table, action, currentStatus) => {
  const rule = table[action];
  if (!rule || !rule.from.includes(currentStatus)) {
    throw new ApiError(
      409,
      `A ${currentStatus} listing cannot be changed with ${action}`,
      { status: currentStatus, action, allowedFrom: rule ? rule.from : [] },
      'INVALID_LISTING_TRANSITION'
    );
  }
  return rule.to;
};

const catalogSummaryDto = (catalog) => {
  if (!catalog) return null;
  const { eligible, reasons } = catalogEligibility(catalog);
  return {
    publicId: catalog.publicId,
    name: catalog.name,
    slug: catalog.slug,
    status: catalog.status,
    isPublished: Boolean(catalog.isPublished),
    category: catalog.category
      ? { id: Number(catalog.category.id), name: catalog.category.name, isActive: Boolean(catalog.category.isActive) }
      : null,
    // Admin default / reference pricing. NOT the provider's price.
    defaultPricing: {
      pricingType: catalog.pricingType,
      price: formatMoney(catalog.price),
      currency: catalog.currency,
    },
    eligibleForListings: eligible,
    unavailableReasons: reasons,
  };
};

// Listing DTO. `pricing` is the provider's own; `catalog.defaultPricing` is the
// Admin catalog reference and is kept separate on purpose.
const toListingDto = (row, { includeProvider = false } = {}) => {
  const dto = {
    id: Number(row.id),
    title: row.title,
    slug: row.slug,
    description: row.description,
    serviceType: row.serviceType,
    status: row.status,
    pricing: {
      pricingModel: row.pricingModel,
      basePrice: formatMoney(row.basePrice),
      currency: row.currency,
    },
    location: {
      latitude: formatDecimal(row.latitude, 7),
      longitude: formatDecimal(row.longitude, 7),
      serviceRadiusKm: formatDecimal(row.serviceRadiusKm, 2),
    },
    approval: {
      note: row.approvalNote ?? null,
      approvedAt: row.approvedAt ?? null,
      everApproved: Boolean(row.approvedAt),
    },
    catalog: catalogSummaryDto(row.serviceCatalog),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (includeProvider && row.provider) {
    dto.provider = {
      providerId: Number(row.provider.id),
      userPublicId: row.provider.user ? row.provider.user.publicId : null,
      fullName: row.provider.user ? row.provider.user.fullName : null,
      verificationStatus: row.provider.verificationStatus,
    };
  }
  return dto;
};

module.exports = {
  CATALOG_SELECT,
  MAX_RADIUS_KM,
  NEEDS_REVIEW_AFTER_EDIT,
  PROVIDER_ACTIONS,
  ADMIN_DECISIONS,
  catalogEligibility,
  assertCatalogEligible,
  validateListingPricing,
  validateLocation,
  listingSlug,
  assertTransition,
  catalogSummaryDto,
  toListingDto,
  formatMoney,
};
