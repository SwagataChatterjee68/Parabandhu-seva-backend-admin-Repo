// Discovery settings persistence: platform_settings row with setting_key = 'discovery'.
//
// * No row -> the validated code defaults (DEFAULT_DISCOVERY_SETTINGS) apply.
//   Nothing is inserted until a Super Admin saves.
// * A stored value that is not valid JSON or fails validation is never used:
//   the defaults apply and the Admin view reports why.
// * Runtime reads are cached in memory for 60 seconds. A save on this API
//   instance clears the cache immediately; other instances (if the API is ever
//   scaled out) pick the change up within 60 seconds.
const { getPrisma } = require('../../config/prisma');
const { tryWriteAuditLog } = require('../audit.service');
const {
  DEFAULT_DISCOVERY_SETTINGS,
  SYSTEM_RADIUS_LIMIT_KM,
  MAX_RADIUS_STEPS,
  parseDiscoverySettings,
  resolveDiscoverySettings,
} = require('./settings');
const { allowedRadii } = require('./radius');

const SETTING_KEY = 'discovery';
const CACHE_TTL_MS = 60 * 1000;

let cache = null; // { value: {settings, source, invalid?}, expiresAt }

const clearDiscoverySettingsCache = () => {
  cache = null;
};

const parseStored = (text) => {
  if (text === null || text === undefined) return null;
  try {
    return JSON.parse(text);
  } catch {
    return '__invalid_json__';
  }
};

const resolveRow = (row) => {
  if (!row) return { settings: { ...DEFAULT_DISCOVERY_SETTINGS }, source: 'default' };
  const parsed = parseStored(row.settingValue);
  if (parsed === '__invalid_json__') {
    return {
      settings: { ...DEFAULT_DISCOVERY_SETTINGS },
      source: 'default',
      invalid: [{ field: '(root)', message: 'Stored value is not valid JSON' }],
    };
  }
  return resolveDiscoverySettings(parsed);
};

// Settings used by discovery and availability (cached).
const getDiscoverySettings = async (deps = {}) => {
  const now = deps.now ? deps.now() : Date.now();
  if (!deps.noCache && cache && cache.expiresAt > now) return cache.value;
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.platformSetting.findUnique({ where: { settingKey: SETTING_KEY }, select: { settingValue: true } });
  const value = resolveRow(row);
  if (value.invalid) {
    console.error(`[discovery-settings] stored value is invalid; using defaults (${value.invalid.length} issue(s))`);
  }
  if (!deps.noCache) cache = { value, expiresAt: now + CACHE_TTL_MS };
  return value;
};

// Admin view: always fresh from the database (never cached).
const getAdminView = async ({ admin } = {}, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.platformSetting.findUnique({
    where: { settingKey: SETTING_KEY },
    select: {
      settingValue: true,
      updatedAt: true,
      updatedByAdmin: { select: { user: { select: { fullName: true } } } },
    },
  });
  const resolved = resolveRow(row);
  return {
    settings: resolved.settings,
    source: resolved.source, // 'stored' | 'default'
    invalidStoredValue: resolved.invalid || null,
    defaults: { ...DEFAULT_DISCOVERY_SETTINGS },
    allowedRadiiKm: allowedRadii(resolved.settings),
    limits: { systemRadiusLimitKm: SYSTEM_RADIUS_LIMIT_KM, maxRadiusSteps: MAX_RADIUS_STEPS },
    updatedAt: row ? row.updatedAt : null,
    updatedBy: row && row.updatedByAdmin && row.updatedByAdmin.user ? { fullName: row.updatedByAdmin.user.fullName } : null,
    canEdit: Boolean(admin && admin.isSuperAdmin),
  };
};

const changedKeys = (before, after) => Object.keys(after).filter((k) => before[k] !== after[k]);

// Super Admin save: a complete, valid settings object.
const updateDiscoverySettings = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const next = parseDiscoverySettings(data);

  const existing = await prisma.platformSetting.findUnique({ where: { settingKey: SETTING_KEY }, select: { settingValue: true } });
  const before = resolveRow(existing).settings;
  const adminUserId = admin && admin.adminUserId ? BigInt(admin.adminUserId) : null;

  await prisma.platformSetting.upsert({
    where: { settingKey: SETTING_KEY },
    create: { settingKey: SETTING_KEY, settingValue: JSON.stringify(next), updatedByAdminId: adminUserId },
    update: { settingValue: JSON.stringify(next), updatedByAdminId: adminUserId },
  });
  clearDiscoverySettingsCache();

  const changed = changedKeys(before, next);
  await audit({
    adminUserId: admin?.adminUserId ?? null,
    action: 'DISCOVERY_SETTINGS_UPDATED',
    targetType: 'platform_settings',
    targetId: null,
    req,
    metadata: {
      settingKey: SETTING_KEY,
      changed,
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, next[k]])),
    },
  });
  return { ...(await getAdminView({ admin }, { prisma })), changed };
};

module.exports = {
  SETTING_KEY,
  CACHE_TTL_MS,
  getDiscoverySettings,
  getAdminView,
  updateDiscoverySettings,
  clearDiscoverySettingsCache,
};
