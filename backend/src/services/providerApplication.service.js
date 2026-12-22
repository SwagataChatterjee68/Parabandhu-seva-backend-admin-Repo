// Service provider application: the Service Category and Service Catalog
// services chosen in the app's "Become Service Provider" form.
//
// The client's choice is never trusted: the category must be an ACTIVE category
// of type SERVICE, and every service must be discoverable in the public catalog
// (status ACTIVE, published - same rule as catalog.service) AND belong to that
// category. Runs on the caller's transaction connection (mysql2).
const crypto = require('crypto');
const ApiError = require('../utils/ApiError');
const { isNullIsland } = require('../validators/geo');
const { isAboveMax } = require('./providerCoverage/settings');

const SERVICE_PROVIDER = 'SERVICE_PROVIDER';

const invalid = (field, message) =>
  new ApiError(400, 'Validation failed', [{ field: `profile.${field}`, message }], 'VALIDATION_ERROR');

const placeholders = (n) => Array.from({ length: n }, () => '?').join(', ');

/**
 * Checks the chosen category / services and returns the catalog row ids to store.
 * Returns null when the application does not include a service selection at all
 * (older clients), so nothing is changed for them.
 *
 * @param conn  mysql2 connection (inside the role-request transaction)
 * @param profile  validated profile ({ serviceCategoryId?, servicePublicIds? })
 */
const resolveServiceSelection = async (conn, profile) => {
  const categoryId = profile.serviceCategoryId;
  const publicIds = profile.servicePublicIds;
  if (categoryId === undefined && publicIds === undefined) return null;

  if (categoryId === undefined) {
    throw invalid('serviceCategoryId', 'Choose a service category for the selected services');
  }
  const [categories] = await conn.execute(
    "SELECT id FROM categories WHERE id = ? AND category_type = 'SERVICE' AND is_active = 1",
    [categoryId]
  );
  if (!categories.length) {
    throw invalid('serviceCategoryId', 'This service category is not available');
  }

  if (!publicIds || !publicIds.length) return { categoryId, catalogIds: [] };

  const [rows] = await conn.execute(
    `SELECT id, public_id, category_id FROM service_catalog
      WHERE public_id IN (${placeholders(publicIds.length)}) AND status = 'ACTIVE' AND is_published = 1`,
    publicIds
  );
  const byPublicId = new Map(rows.map((r) => [String(r.public_id).toLowerCase(), r]));
  const unavailable = publicIds.filter((id) => !byPublicId.has(id));
  if (unavailable.length) {
    throw invalid('servicePublicIds', `These services are not available: ${unavailable.join(', ')}`);
  }
  const otherCategory = rows.filter((r) => String(r.category_id) !== String(categoryId));
  if (otherCategory.length) {
    throw invalid('servicePublicIds', 'Every selected service must belong to the selected category');
  }
  return { categoryId, catalogIds: publicIds.map((id) => byPublicId.get(id).id) };
};

/**
 * Phase 6.9 coverage fields of the application (Base Location + a radius per
 * selected service), checked before anything is written:
 *   * baseLatitude and baseLongitude are given together (and not 0,0);
 *   * every serviceCoverage entry names one of the selected servicePublicIds;
 *   * no radius is above the Admin maximum (provider_coverage settings).
 * Returns { radiusByCatalogId: Map, baseLocationProvided }.
 *
 * @param profile    validated profile
 * @param selection  result of resolveServiceSelection (null = no service selection sent)
 * @param settings   provider coverage settings ({ maxRadiusKm, ... })
 */
const resolveCoverageInput = (profile, selection, settings) => {
  const hasLat = profile.baseLatitude !== undefined && profile.baseLatitude !== null;
  const hasLng = profile.baseLongitude !== undefined && profile.baseLongitude !== null;
  if (hasLat !== hasLng) {
    throw invalid(hasLat ? 'baseLongitude' : 'baseLatitude', 'baseLatitude and baseLongitude go together');
  }
  if (hasLat && isNullIsland(profile.baseLatitude, profile.baseLongitude)) {
    throw invalid('baseLatitude', 'Latitude 0 and longitude 0 is not a valid location');
  }

  const radiusByCatalogId = new Map();
  const coverage = profile.serviceCoverage;
  if (coverage && coverage.length) {
    if (!selection || !profile.servicePublicIds || !profile.servicePublicIds.length) {
      throw invalid('serviceCoverage', 'Choose the services (servicePublicIds) before giving their coverage radius');
    }
    const catalogIdByPublicId = new Map(profile.servicePublicIds.map((id, i) => [id, selection.catalogIds[i]]));
    const above = [];
    for (const item of coverage) {
      if (!catalogIdByPublicId.has(item.servicePublicId)) {
        throw invalid('serviceCoverage', `Service ${item.servicePublicId} is not one of the selected services`);
      }
      if (isAboveMax(item.coverageRadiusKm, settings.maxRadiusKm)) above.push(item);
      radiusByCatalogId.set(String(catalogIdByPublicId.get(item.servicePublicId)), item.coverageRadiusKm);
    }
    if (above.length) {
      throw new ApiError(
        400,
        `Coverage radius can be at most ${settings.maxRadiusKm} km`,
        above.map((i) => ({ field: 'profile.serviceCoverage', message: `${i.servicePublicId}: ${i.coverageRadiusKm} km is above the maximum of ${settings.maxRadiusKm} km` })),
        'COVERAGE_RADIUS_ABOVE_MAXIMUM'
      );
    }
  }
  return { radiusByCatalogId, baseLocationProvided: hasLat };
};

/**
 * Replaces the stored service selection of one provider profile.
 * radiusByCatalogId: optional Map(String(catalogId) -> coverage radius km); a
 * service without an entry stores NULL (= the Admin default radius applies).
 */
const replaceRequestedServices = async (conn, providerProfileId, catalogIds, radiusByCatalogId = new Map()) => {
  await conn.execute('DELETE FROM provider_requested_services WHERE provider_profile_id = ?', [providerProfileId]);
  if (!catalogIds.length) return;
  await conn.execute(
    `INSERT INTO provider_requested_services (provider_profile_id, service_catalog_id, coverage_radius_km)
     VALUES ${catalogIds.map(() => '(?, ?, ?)').join(', ')}`,
    catalogIds.flatMap((id) => [providerProfileId, id, radiusByCatalogId.has(String(id)) ? radiusByCatalogId.get(String(id)) : null])
  );
};

const toKm = (v) => (v === null || v === undefined ? null : Number(v));

/**
 * Requested services of a provider profile, for the applicant and for admins:
 * [{ publicId, name, coverageRadiusKm }]. Includes services unpublished since the
 * application. coverageRadiusKm null = no radius chosen (the Admin default applies).
 */
const listRequestedServices = async (executor, providerProfileId) => {
  const [rows] = await executor.execute(
    `SELECT sc.public_id, sc.name, prs.coverage_radius_km
       FROM provider_requested_services prs
       JOIN service_catalog sc ON sc.id = prs.service_catalog_id
      WHERE prs.provider_profile_id = ?
      ORDER BY sc.name, sc.id`,
    [providerProfileId]
  );
  return rows.map((r) => ({ publicId: r.public_id, name: r.name, coverageRadiusKm: toKm(r.coverage_radius_km) }));
};

/**
 * Saved coverage radii of one provider that are above maxRadiusKm: the radius saved
 * for each requested service, and the radius of every listing that is not ARCHIVED.
 * Nothing is changed. [{ servicePublicId, serviceName, savedRadiusKm, source }]
 */
const findRadiusViolations = async (executor, providerProfileId, maxRadiusKm) => {
  const [requested] = await executor.execute(
    `SELECT sc.public_id, sc.name, prs.coverage_radius_km AS radius_km
       FROM provider_requested_services prs
       JOIN service_catalog sc ON sc.id = prs.service_catalog_id
      WHERE prs.provider_profile_id = ? AND prs.coverage_radius_km IS NOT NULL
      ORDER BY sc.name, sc.id`,
    [providerProfileId]
  );
  const [listings] = await executor.execute(
    `SELECT sc.public_id, sc.name, l.service_radius_km AS radius_km
       FROM service_listings l
       JOIN service_catalog sc ON sc.id = l.service_catalog_id
      WHERE l.provider_id = ? AND l.status <> 'ARCHIVED'
      ORDER BY sc.name, sc.id`,
    [providerProfileId]
  );
  const out = [];
  for (const [rows, source] of [[requested, 'REQUESTED_SERVICE'], [listings, 'SERVICE_LISTING']]) {
    for (const r of rows) {
      if (isAboveMax(r.radius_km, maxRadiusKm)) {
        out.push({ servicePublicId: r.public_id, serviceName: r.name, savedRadiusKm: toKm(r.radius_km), source });
      }
    }
  }
  return out;
};

const radiusAboveMaximumError = (violations, maxRadiusKm) =>
  new ApiError(
    409,
    `Approval refused: ${violations.length === 1 ? 'a saved coverage radius is' : `${violations.length} saved coverage radii are`} above the current maximum of ${maxRadiusKm} km. ` +
      'Correct the radius first (PATCH /api/admin/provider-coverage/{userPublicId}/services/{servicePublicId}); it is never reduced automatically.',
    {
      maxRadiusKm,
      services: violations.map((v) => ({ ...v, maxRadiusKm })),
    },
    'COVERAGE_RADIUS_ABOVE_MAXIMUM'
  );

/** Throws 409 COVERAGE_RADIUS_ABOVE_MAXIMUM when any saved radius is above the maximum. */
const assertRadiiWithinMaximum = async (executor, providerProfileId, settings) => {
  const violations = await findRadiusViolations(executor, providerProfileId, settings.maxRadiusKm);
  if (violations.length) throw radiusAboveMaximumError(violations, settings.maxRadiusKm);
};

const listingSlug = (title) => {
  const base =
    String(title || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 180) || 'service';
  return `${base}-${crypto.randomBytes(4).toString('hex')}`;
};

/**
 * Computes initial ServiceListing column values from an approved provider
 * profile and an eligible ServiceCatalog row. Preserves visitCharge as FIXED
 * pricing (or FREE when 0) and falls back to the catalog pricing when absent.
 */
const buildInitialListingValues = (provider, catalog) => {
  let pricingModel = catalog.pricing_type || 'QUOTE';
  let basePrice = pricingModel === 'FIXED' || pricingModel === 'HOURLY' ? (catalog.price ?? null) : null;

  if (provider.visit_charge !== null && provider.visit_charge !== undefined && provider.visit_charge !== '') {
    const charge = Number(provider.visit_charge);
    if (!Number.isNaN(charge) && charge > 0) {
      pricingModel = 'FIXED';
      basePrice = charge.toFixed(2);
    } else if (!Number.isNaN(charge) && charge === 0) {
      pricingModel = 'FREE';
      basePrice = null;
    }
  }

  const title = String(catalog.name || 'Service').slice(0, 180);
  const description = String(provider.bio || provider.headline || catalog.description || title);

  return {
    categoryId: catalog.category_id,
    serviceCatalogId: catalog.service_catalog_id ?? catalog.id,
    serviceType: 'LOCAL',
    title,
    slug: listingSlug(title),
    description,
    pricingModel,
    basePrice,
    currency: catalog.currency || 'INR',
    status: 'PENDING_APPROVAL',
  };
};

const requireCoverageSettings = (opts) => {
  const s = opts && opts.coverageSettings;
  if (!s || s.defaultRadiusKm === undefined || s.maxRadiusKm === undefined) {
    throw new Error('coverageSettings ({ defaultRadiusKm, maxRadiusKm }) are required to create listings');
  }
  return s;
};

/**
 * Idempotently creates PENDING_APPROVAL service_listings for an approved
 * SERVICE_PROVIDER's requested catalog services. Never duplicates existing
 * (provider_id, service_catalog_id) pairs and never auto-publishes.
 *
 * Coverage radius (Phase 6.9) of each NEW listing: the radius the provider chose for
 * that service (provider_requested_services.coverage_radius_km), else the Admin
 * default (opts.coverageSettings.defaultRadiusKm). A radius above the current maximum
 * refuses the whole call with 409 COVERAGE_RADIUS_ABOVE_MAXIMUM before anything is
 * inserted - it is never capped. An EXISTING listing is never changed, so a repeated
 * approval or a reconciliation never overwrites a saved radius with the default.
 *
 * @param opts.coverageSettings  provider coverage settings (required)
 */
const syncApprovedProviderListings = async (conn, providerProfileId, opts) => {
  const coverage = requireCoverageSettings(opts);
  const [providers] = await conn.execute(
    'SELECT id, service_category_id, headline, bio, visit_charge FROM provider_profiles WHERE id = ?',
    [providerProfileId]
  );
  const provider = providers[0];
  if (!provider) return { createdCount: 0, skippedCount: 0, created: [] };

  const [requested] = await conn.execute(
    `SELECT sc.id AS service_catalog_id,
            sc.public_id,
            sc.category_id,
            sc.name,
            sc.description,
            sc.pricing_type,
            sc.price,
            sc.currency,
            sc.status AS catalog_status,
            sc.is_published,
            c.category_type,
            c.is_active AS category_is_active,
            prs.coverage_radius_km
       FROM provider_requested_services prs
       JOIN service_catalog sc ON sc.id = prs.service_catalog_id
       JOIN categories c ON c.id = sc.category_id
      WHERE prs.provider_profile_id = ?
      ORDER BY prs.id ASC`,
    [providerProfileId]
  );

  let skippedCount = 0;
  const toCreate = [];
  for (const catalog of requested) {
    const eligible =
      catalog.catalog_status === 'ACTIVE' &&
      Boolean(catalog.is_published) &&
      catalog.category_type === 'SERVICE' &&
      Boolean(catalog.category_is_active) &&
      (provider.service_category_id == null || String(catalog.category_id) === String(provider.service_category_id));

    if (!eligible) {
      skippedCount += 1;
      continue;
    }

    const [existing] = await conn.execute(
      'SELECT id FROM service_listings WHERE provider_id = ? AND service_catalog_id = ? LIMIT 1',
      [providerProfileId, catalog.service_catalog_id]
    );
    if (existing.length) {
      skippedCount += 1; // existing listing (and its radius) is left exactly as it is
      continue;
    }
    const selected = toKm(catalog.coverage_radius_km);
    toCreate.push({ catalog, radiusKm: selected !== null ? selected : coverage.defaultRadiusKm, radiusSource: selected !== null ? 'SELECTED' : 'DEFAULT' });
  }

  // Every new radius is checked before the first insert (never capped).
  const above = toCreate.filter((c) => isAboveMax(c.radiusKm, coverage.maxRadiusKm));
  if (above.length) {
    throw radiusAboveMaximumError(
      above.map((c) => ({ servicePublicId: c.catalog.public_id, serviceName: c.catalog.name, savedRadiusKm: c.radiusKm, source: 'REQUESTED_SERVICE' })),
      coverage.maxRadiusKm
    );
  }

  let createdCount = 0;
  const created = [];
  for (const { catalog, radiusKm, radiusSource } of toCreate) {
    const values = buildInitialListingValues(provider, catalog);
    const [res] = await conn.execute(
      `INSERT IGNORE INTO service_listings
        (provider_id, category_id, service_catalog_id, service_type, title, slug, description, pricing_model, base_price, currency, status, service_radius_km)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        providerProfileId,
        values.categoryId,
        values.serviceCatalogId,
        values.serviceType,
        values.title,
        values.slug,
        values.description,
        values.pricingModel,
        values.basePrice,
        values.currency,
        values.status,
        radiusKm,
      ]
    );
    if (res.affectedRows > 0) {
      createdCount += 1;
      created.push({ servicePublicId: catalog.public_id, serviceRadiusKm: radiusKm, radiusSource });
    } else {
      skippedCount += 1;
    }
  }

  return { createdCount, skippedCount, created };
};

/**
 * Reconciles all APPROVED provider profiles whose requested catalog services do
 * not yet have a corresponding service_listings record. Safe and idempotent.
 * A provider whose saved radius is above the current maximum is reported in
 * `blocked` and gets no new listing (nothing is capped or overwritten).
 *
 * @param opts.coverageSettings  provider coverage settings (required)
 */
const reconcileApprovedProviderListings = async (executor, opts) => {
  requireCoverageSettings(opts);
  const [profiles] = await executor.execute(
    `SELECT DISTINCT p.id
       FROM provider_profiles p
       JOIN provider_requested_services prs ON prs.provider_profile_id = p.id
       LEFT JOIN service_listings l
         ON l.provider_id = p.id AND l.service_catalog_id = prs.service_catalog_id
      WHERE p.verification_status = 'APPROVED'
        AND l.id IS NULL
      ORDER BY p.id ASC`
  );

  let totalCreated = 0;
  let totalSkipped = 0;
  const blocked = [];
  for (const p of profiles) {
    try {
      const { createdCount, skippedCount } = await syncApprovedProviderListings(executor, p.id, opts);
      totalCreated += createdCount;
      totalSkipped += skippedCount;
    } catch (err) {
      if (!(err instanceof ApiError) || err.errorCode !== 'COVERAGE_RADIUS_ABOVE_MAXIMUM') throw err;
      blocked.push({ providerProfileId: Number(p.id), services: err.details.services });
    }
  }
  return { profilesProcessed: profiles.length, createdCount: totalCreated, skippedCount: totalSkipped, blocked };
};

module.exports = {
  SERVICE_PROVIDER,
  resolveServiceSelection,
  resolveCoverageInput,
  replaceRequestedServices,
  listRequestedServices,
  findRadiusViolations,
  assertRadiiWithinMaximum,
  radiusAboveMaximumError,
  buildInitialListingValues,
  syncApprovedProviderListings,
  reconcileApprovedProviderListings,
};
