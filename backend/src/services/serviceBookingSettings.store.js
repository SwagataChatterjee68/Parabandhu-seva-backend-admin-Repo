// Service booking settings for the Admin panel (Phase 6.8A): the platform_settings row
// with setting_key = 'service_booking' (the same row loadBookingSettings reads).
//
// * No row -> the code defaults (DEFAULT_BOOKING_SETTINGS) apply. Nothing is inserted
//   until a Super Admin saves.
// * Only cancelCutoffMinutes (how long before the start an ACCEPTED booking can still be
//   cancelled by the customer) can be changed here. A pending (REQUESTED) booking can
//   always be cancelled; that rule is fixed in code and only shown.
// * A save keeps every other key of the stored value unchanged. A stored value that is
//   invalid is not in use (the defaults apply); saving replaces it.
// * Concurrency: GET returns a `version`; a save must send it back as expectedVersion.
//   The row is locked (SELECT ... FOR UPDATE) for the check-and-write, so a save based
//   on an older view gets 409 SETTINGS_CHANGED instead of overwriting the newer value.
//   Two first saves at the same time: the unique setting_key lets only one insert win;
//   the other also gets 409.
const crypto = require('crypto');
const { getPrisma } = require('../config/prisma');
const ApiError = require('../utils/ApiError');
const { tryWriteAuditLog } = require('./audit.service');
const {
  BOOKING_SETTINGS_KEY,
  DEFAULT_BOOKING_SETTINGS,
  SETTING_LIMITS,
  resolveBookingSettings,
  clearBookingSettingsCache,
} = require('./serviceBooking.rules');

const EDITABLE_KEYS = ['cancelCutoffMinutes'];

const ROW_SELECT = {
  settingValue: true,
  updatedAt: true,
  updatedByAdminId: true,
  updatedByAdmin: { select: { user: { select: { fullName: true } } } },
};

// { parsed, valid } for the stored JSON text.
const inspectStored = (text) => {
  if (text === null || text === undefined) return { parsed: null, valid: true };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { parsed: null, valid: false };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { parsed: null, valid: false };
  for (const [key, [min, max]] of Object.entries(SETTING_LIMITS)) {
    const v = parsed[key];
    if (v !== undefined && (!Number.isInteger(v) || v < min || v > max)) return { parsed, valid: false };
  }
  return { parsed, valid: true };
};

// Changes whenever the stored value, its editor or its timestamp changes.
const versionOf = (row) => {
  if (!row) return 'default';
  const updatedAt = row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt);
  return crypto
    .createHash('sha256')
    .update(`${row.settingValue}|${updatedAt}|${row.updatedByAdminId ?? ''}`)
    .digest('hex')
    .slice(0, 16);
};

const toView = (row, admin) => {
  const { parsed, valid } = inspectStored(row ? row.settingValue : null);
  const settings = valid ? resolveBookingSettings(parsed) : { ...DEFAULT_BOOKING_SETTINGS };
  return {
    settings,
    source: row && valid ? 'stored' : 'default',
    invalidStoredValue: Boolean(row && !valid),
    defaults: { ...DEFAULT_BOOKING_SETTINGS },
    limits: { cancelCutoffMinutes: { min: SETTING_LIMITS.cancelCutoffMinutes[0], max: SETTING_LIMITS.cancelCutoffMinutes[1] } },
    editableKeys: [...EDITABLE_KEYS],
    // Fixed rule, shown for information: customers can cancel a pending booking at any time.
    pendingCancellationAllowed: true,
    version: versionOf(row),
    updatedAt: row ? row.updatedAt : null,
    updatedBy: row && row.updatedByAdmin && row.updatedByAdmin.user ? { fullName: row.updatedByAdmin.user.fullName } : null,
    canEdit: Boolean(admin && admin.isSuperAdmin),
  };
};

// Always fresh from the database (never cached).
const getAdminView = async ({ admin } = {}, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.platformSetting.findUnique({ where: { settingKey: BOOKING_SETTINGS_KEY }, select: ROW_SELECT });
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

// Super Admin save of cancelCutoffMinutes. Returns the new admin view plus `changed`.
const updateBookingSettings = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const adminUserId = admin && admin.adminUserId ? BigInt(admin.adminUserId) : null;

  let outcome;
  try {
    outcome = await prisma.$transaction(async (tx) => {
      // Lock the row (if it exists) until the transaction ends.
      await tx.$queryRaw`SELECT id FROM platform_settings WHERE setting_key = ${BOOKING_SETTINGS_KEY} FOR UPDATE`;
      const row = await tx.platformSetting.findUnique({ where: { settingKey: BOOKING_SETTINGS_KEY }, select: ROW_SELECT });
      if (versionOf(row) !== data.expectedVersion) throw settingsChanged();

      const beforeView = toView(row, admin);
      const before = beforeView.settings;
      if (before.cancelCutoffMinutes === data.cancelCutoffMinutes && !beforeView.invalidStoredValue) {
        return { changed: [], before, after: before, replacedInvalid: false };
      }

      const { parsed, valid } = inspectStored(row ? row.settingValue : null);
      // Keep every other stored key as it is; an invalid stored value is replaced.
      const nextValue = { ...(row && valid ? parsed : {}), cancelCutoffMinutes: data.cancelCutoffMinutes };
      const text = JSON.stringify(nextValue);
      if (row) {
        await tx.platformSetting.update({ where: { settingKey: BOOKING_SETTINGS_KEY }, data: { settingValue: text, updatedByAdminId: adminUserId } });
      } else {
        await tx.platformSetting.create({ data: { settingKey: BOOKING_SETTINGS_KEY, settingValue: text, updatedByAdminId: adminUserId } });
      }
      const after = resolveBookingSettings(nextValue);
      const changed = Object.keys(after).filter((k) => before[k] !== after[k]);
      return { changed, before, after, replacedInvalid: beforeView.invalidStoredValue };
    });
  } catch (err) {
    if (isWriteConflict(err)) throw settingsChanged();
    throw err;
  }

  if (outcome.changed.length || outcome.replacedInvalid) {
    clearBookingSettingsCache();
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'SERVICE_BOOKING_SETTINGS_UPDATED',
      targetType: 'platform_settings',
      targetId: null,
      req,
      metadata: {
        settingKey: BOOKING_SETTINGS_KEY,
        changed: outcome.changed,
        before: Object.fromEntries(outcome.changed.map((k) => [k, outcome.before[k]])),
        after: Object.fromEntries(outcome.changed.map((k) => [k, outcome.after[k]])),
        ...(outcome.replacedInvalid ? { replacedInvalidStoredValue: true } : {}),
      },
    });
  }
  return { ...(await getAdminView({ admin }, { prisma })), changed: outcome.changed };
};

module.exports = { EDITABLE_KEYS, inspectStored, versionOf, getAdminView, updateBookingSettings };
