// Provider Coverage settings persistence (Phase 6.9): platform_settings row with
// setting_key = 'provider_coverage' (separate from the customer Discovery row).
//
// * No row -> the validated code defaults apply. Nothing is inserted until a Super
//   Admin saves. An invalid stored value is never used (defaults apply; the Admin
//   view reports why) and a save replaces it.
// * Runtime reads are cached for 60 seconds (cleared on save on this instance).
//   Approval decisions read with { fresh: true } so a just-lowered maximum applies.
// * Concurrency (same pattern as the service booking settings): GET returns a
//   `version`; a save must send it back as expectedVersion. The row is locked
//   (SELECT ... FOR UPDATE) for the check-and-write, so a save based on an older
//   view gets 409 SETTINGS_CHANGED instead of overwriting the newer value. Two
//   first saves at the same time: the unique setting_key lets only one insert win.
const crypto = require('crypto');
const { getPrisma } = require('../../config/prisma');
const ApiError = require('../../utils/ApiError');
const { tryWriteAuditLog } = require('../audit.service');
const {
  SETTING_KEY,
  COVERAGE_RADIUS_LIMIT_KM,
  MAX_AREAS_PER_LISTING_LIMIT,
  DEFAULT_PROVIDER_COVERAGE_SETTINGS,
  parseProviderCoverageSettings,
  resolveProviderCoverageSettings,
} = require('./settings');

const CACHE_TTL_MS = 60 * 1000;
let cache = null;

const clearProviderCoverageSettingsCache = () => {
  cache = null;
};

const ROW_SELECT = {
  settingValue: true,
  updatedAt: true,
  updatedByAdminId: true,
  updatedByAdmin: { select: { user: { select: { fullName: true } } } },
};

const resolveRow = (row) => {
  if (!row) return resolveProviderCoverageSettings(null);
  let parsed;
  try {
    parsed = JSON.parse(row.settingValue);
  } catch {
    return { settings: { ...DEFAULT_PROVIDER_COVERAGE_SETTINGS }, source: 'default', invalid: [{ field: '(root)', message: 'Stored value is not valid JSON' }] };
  }
  return resolveProviderCoverageSettings(parsed);
};

// Settings used by provider coverage APIs, listing creation, approval and discovery.
// deps.coverageSettings: an explicit settings object (tests).
const getProviderCoverageSettings = async (deps = {}) => {
  if (deps.coverageSettings) return { settings: { ...deps.coverageSettings }, source: 'stored' };
  const now = Date.now();
  if (!deps.fresh && cache && cache.expiresAt > now) return cache.value;
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.platformSetting.findUnique({ where: { settingKey: SETTING_KEY }, select: { settingValue: true } });
  const value = resolveRow(row);
  if (value.invalid) {
    console.error(`[provider-coverage-settings] stored value is invalid; using defaults (${value.invalid.length} issue(s))`);
  }
  cache = { value, expiresAt: now + CACHE_TTL_MS };
  return value;
};

// Changes whenever the stored value, its editor or its timestamp changes.
const versionOf = (row) => {
  if (!row) return 'default';
  const updatedAt = row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt);
  return crypto.createHash('sha256').update(`${row.settingValue}|${updatedAt}|${row.updatedByAdminId ?? ''}`).digest('hex').slice(0, 16);
};

const toView = (row, admin) => {
  const resolved = resolveRow(row);
  return {
    settings: resolved.settings,
    source: resolved.source, // 'stored' | 'default'
    invalidStoredValue: resolved.invalid || null,
    defaults: { ...DEFAULT_PROVIDER_COVERAGE_SETTINGS },
    limits: {
      radiusKm: { min: 0.01, max: COVERAGE_RADIUS_LIMIT_KM },
      maxAreasPerListing: { min: 0, max: MAX_AREAS_PER_LISTING_LIMIT },
    },
    rules: [
      'defaultRadiusKm cannot be greater than maxRadiusKm.',
      'Lowering maxRadiusKm or maxAreasPerListing never changes saved provider radii or areas.',
      'Approval is refused while a saved radius is above maxRadiusKm.',
    ],
    version: versionOf(row),
    updatedAt: row ? row.updatedAt : null,
    updatedBy: row && row.updatedByAdmin && row.updatedByAdmin.user ? { fullName: row.updatedByAdmin.user.fullName } : null,
    canEdit: Boolean(admin && admin.isSuperAdmin),
  };
};

// Admin view: always fresh from the database (never cached).
const getAdminView = async ({ admin } = {}, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.platformSetting.findUnique({ where: { settingKey: SETTING_KEY }, select: ROW_SELECT });
  return toView(row, admin);
};

const settingsChanged = () =>
  new ApiError(
    409,
    'These settings were changed by someone else after you opened them. Reload to see the current values, then save again.',
    undefined,
    'SETTINGS_CHANGED'
  );

// P2002: the other first save inserted the row; P2034: write conflict / deadlock.
const isWriteConflict = (err) => Boolean(err && (err.code === 'P2002' || err.code === 'P2034'));

// Super Admin save of the complete settings object. Returns the new admin view plus `changed`.
const updateProviderCoverageSettings = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const { expectedVersion, ...values } = data;
  const next = parseProviderCoverageSettings(values);
  const adminUserId = admin && admin.adminUserId ? BigInt(admin.adminUserId) : null;

  let outcome;
  try {
    outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM platform_settings WHERE setting_key = ${SETTING_KEY} FOR UPDATE`;
      const row = await tx.platformSetting.findUnique({ where: { settingKey: SETTING_KEY }, select: ROW_SELECT });
      if (versionOf(row) !== expectedVersion) throw settingsChanged();

      const beforeResolved = resolveRow(row);
      const before = beforeResolved.settings;
      const changed = Object.keys(next).filter((k) => before[k] !== next[k]);
      const replacedInvalid = Boolean(row && beforeResolved.invalid);
      if (!changed.length && !replacedInvalid && row) return { changed, before, after: before, replacedInvalid };

      const text = JSON.stringify(next);
      if (row) {
        await tx.platformSetting.update({ where: { settingKey: SETTING_KEY }, data: { settingValue: text, updatedByAdminId: adminUserId } });
      } else {
        await tx.platformSetting.create({ data: { settingKey: SETTING_KEY, settingValue: text, updatedByAdminId: adminUserId } });
      }
      return { changed, before, after: next, replacedInvalid };
    });
  } catch (err) {
    if (isWriteConflict(err)) throw settingsChanged();
    throw err;
  }

  clearProviderCoverageSettingsCache();
  if (outcome.changed.length || outcome.replacedInvalid) {
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'PROVIDER_COVERAGE_SETTINGS_UPDATED',
      targetType: 'platform_settings',
      targetId: null,
      req,
      metadata: {
        settingKey: SETTING_KEY,
        changed: outcome.changed,
        before: Object.fromEntries(outcome.changed.map((k) => [k, outcome.before[k]])),
        after: Object.fromEntries(outcome.changed.map((k) => [k, outcome.after[k]])),
        ...(outcome.replacedInvalid ? { replacedInvalidStoredValue: true } : {}),
      },
    });
  }
  return { ...(await getAdminView({ admin }, { prisma })), changed: outcome.changed };
};

module.exports = {
  CACHE_TTL_MS,
  versionOf,
  getProviderCoverageSettings,
  getAdminView,
  updateProviderCoverageSettings,
  clearProviderCoverageSettingsCache,
};
