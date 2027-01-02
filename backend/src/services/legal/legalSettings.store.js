// Legal Services settings: the platform_settings row with setting_key = 'legal_services'
// (design sections 3.8, 9.8 and 15.4).
//
// * No row, or an invalid stored value -> the defaults below: everything is OFF.
// * Directory and booking need TWO locks: LEGAL_PUBLIC_ACCESS_ALLOWED=true on the server AND
//   the switch here, which needs a complete, positive written legal opinion.
// * Uploads need a working scanner, file storage, a recorded encryption key and the Super
//   Admin's confirmations.
// * The conditions are checked when saving AND every time a feature is used (`gates`), so a
//   changed row or server setting can never open a feature by itself.
// * Never cached: switching a feature off works at once.
// * Saving needs `expectedVersion`, as in the other settings pages (409 SETTINGS_CHANGED).
const crypto = require('crypto');
const { z } = require('zod');
const config = require('../../config/env');
const { getPrisma } = require('../../config/prisma');
const { getStorage } = require('../../config/storage');
const ApiError = require('../../utils/ApiError');
const legalCrypto = require('./legalCrypto');
const { getScanner } = require('./malwareScan');
const { auditIn } = require('./legalAudit');
const { DOCUMENT_TYPES, REQUIREMENTS, DEFAULT_REQUIREMENTS } = require('./onboarding.rules');

const SETTING_KEY = 'legal_services';
const DRAFT_VERSION = 'draft';
const REQUIRED_TOPICS = ['C1', 'C2', 'C3', 'C5'];
const FEATURES = { directory: 'DIRECTORY', booking: 'BOOKING' };

const DEFAULTS = Object.freeze({
  directoryEnabled: false,
  bookingEnabled: false,
  uploadsEnabled: false,
  legalOpinion: null,
  showConsultationFee: false,
  minLeadMinutes: 120,
  maxAdvanceDays: 30,
  maxPendingAppointments: 3,
  closedCaseRetentionDays: null,
  disclaimerText:
    'DRAFT, not yet approved by a lawyer. This app does not give legal advice and is not a law firm. Any advice comes only from the advocate you consult.',
  consentVersion: DRAFT_VERSION,
  documentRequirements: DEFAULT_REQUIREMENTS,
  documentKeyFingerprints: [],
  uploadConfirmations: { keyBackupsChecked: false, fileBackupWorking: false, retentionAndNoticeApproved: false },
});

const text = (min, max) => z.string().trim().min(min).max(max);
const unique = (items) => new Set(items).size === items.length;

const legalOpinionSchema = z.strictObject({
  lawyerName: text(2, 150),
  lawyerEnrolmentNo: text(2, 120),
  opinionDate: z.iso.date('opinionDate must be a date like 2027-01-31'),
  documentReference: text(2, 255),
  outcome: z.enum(['ALLOWED', 'ALLOWED_WITH_CONDITIONS', 'NOT_ALLOWED', 'UNCLEAR']),
  features: z.array(z.enum(Object.values(FEATURES))).max(2).refine(unique, 'Each feature can appear only once'),
  topics: z.array(z.string().regex(/^C([1-9]|1\d|20)$/, 'Topics are C1 to C20')).max(20).refine(unique, 'Each topic can appear only once'),
  conditions: text(2, 2000), // "None" when there are none
  approvedBy: text(2, 150),
});

const settingsShape = {
  directoryEnabled: z.boolean(),
  bookingEnabled: z.boolean(),
  uploadsEnabled: z.boolean(),
  legalOpinion: legalOpinionSchema.nullable(),
  showConsultationFee: z.boolean(),
  minLeadMinutes: z.number().int().min(30).max(7 * 24 * 60),
  maxAdvanceDays: z.number().int().min(1).max(90),
  maxPendingAppointments: z.number().int().min(1).max(10),
  closedCaseRetentionDays: z.number().int().min(30).max(3650).nullable(),
  disclaimerText: text(20, 5000),
  consentVersion: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/, 'Use 1-20 letters, digits, dots, hyphens or underscores'),
  // Which verification documents an advocate needs before approval.
  documentRequirements: z
    .strictObject(Object.fromEntries(DOCUMENT_TYPES.map((t) => [t, z.enum(REQUIREMENTS)])))
    .refine((r) => r.BAR_COUNCIL_ID === 'REQUIRED', { path: ['BAR_COUNCIL_ID'], message: 'The Bar Council document is always required' }),
  documentKeyFingerprints: z
    .array(z.strictObject({ version: z.number().int().min(1).max(65535), fingerprint: z.string().trim().toLowerCase().regex(/^[0-9a-f]{16}$/, 'A fingerprint has 16 characters (0-9, a-f)') }))
    .max(50)
    .refine((items) => unique(items.map((i) => i.version)), 'Each key version can appear only once'),
  uploadConfirmations: z.strictObject({ keyBackupsChecked: z.boolean(), fileBackupWorking: z.boolean(), retentionAndNoticeApproved: z.boolean() }),
};
const settingsSchema = z.strictObject(settingsShape);
const settingsBody = z.strictObject({ ...settingsShape, expectedVersion: z.string().trim().min(1).max(40) });

const ROW_SELECT = {
  settingValue: true,
  updatedAt: true,
  updatedByAdminId: true,
  updatedByAdmin: { select: { user: { select: { fullName: true } } } },
};
const findRow = (client) => client.platformSetting.findUnique({ where: { settingKey: SETTING_KEY }, select: ROW_SELECT });

const readText = (value) => {
  if (value === null || value === undefined) return { settings: DEFAULTS, valid: true };
  try {
    const stored = JSON.parse(value);
    // A document type added to the code later gets its default.
    const documentRequirements = { ...DEFAULT_REQUIREMENTS, ...stored.documentRequirements };
    const result = settingsSchema.safeParse({ ...DEFAULTS, ...stored, documentRequirements });
    if (result.success) return { settings: result.data, valid: true };
  } catch {
    // not JSON: treated as invalid below
  }
  return { settings: DEFAULTS, valid: false };
};
const readRow = (row) => readText(row?.settingValue);
// Only the values, without the state of the features. client: Prisma or a transaction.
const read = async (client) => readRow(await findRow(client)).settings;

const versionOf = (row) =>
  row
    ? crypto
        .createHash('sha256')
        .update(`${row.settingValue}|${new Date(row.updatedAt).toISOString()}|${row.updatedByAdminId ?? ''}`)
        .digest('hex')
        .slice(0, 16)
    : 'default';

// ---- Conditions ------------------------------------------------------------------------
const todayInIndia = (deps) => new Date((deps.now ? deps.now() : new Date()).getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);

// What is missing before the directory or booking may open, apart from its own switch.
const accessMissing = (settings, feature, deps = {}) => {
  const missing = [];
  const opinion = settings.legalOpinion;
  if ((deps.publicAccessAllowed ?? config.legal.publicAccessAllowed) !== true) missing.push('SERVER_LOCK');
  if (!opinion) missing.push('LEGAL_OPINION');
  else {
    if (!['ALLOWED', 'ALLOWED_WITH_CONDITIONS'].includes(opinion.outcome)) missing.push('OPINION_OUTCOME');
    if (!opinion.features.includes(FEATURES[feature])) missing.push('OPINION_FEATURE');
    if (!REQUIRED_TOPICS.every((t) => opinion.topics.includes(t))) missing.push('OPINION_TOPICS');
    if (opinion.opinionDate > todayInIndia(deps)) missing.push('OPINION_DATE');
  }
  if (settings.consentVersion.toLowerCase() === DRAFT_VERSION) missing.push('APPROVED_TERMS');
  return missing;
};

const works = (check) => {
  try {
    check();
    return true;
  } catch {
    return false;
  }
};

// The scanner itself is tested when uploads are switched on, and again for every file.
const uploadMissing = (settings, deps = {}) => {
  const missing = [];
  if (!(deps.scanner || getScanner()).configured) missing.push('SCANNER');
  if (!works(() => (deps.storage || getStorage()).assertReady())) missing.push('FILE_STORAGE');
  if (!legalCrypto.activeVersion(deps)) missing.push('ENCRYPTION_KEY');
  else if (!works(() => legalCrypto.assertReady(settings.documentKeyFingerprints, deps))) missing.push('KEY_FINGERPRINT');
  const c = settings.uploadConfirmations;
  if (!c.keyBackupsChecked) missing.push('KEY_BACKUPS_CHECKED');
  if (!c.fileBackupWorking) missing.push('FILE_BACKUP_WORKING');
  if (!c.retentionAndNoticeApproved) missing.push('RETENTION_AND_NOTICE_APPROVED');
  return missing;
};

const gatesOf = (settings, deps) => {
  const gate = (enabled, missing) => ({ enabled, open: enabled && missing.length === 0, missing });
  return {
    directory: gate(settings.directoryEnabled, accessMissing(settings, 'directory', deps)),
    booking: gate(settings.bookingEnabled, accessMissing(settings, 'booking', deps)),
    uploads: gate(settings.uploadsEnabled, uploadMissing(settings, deps)),
  };
};

// ---- Reading ---------------------------------------------------------------------------
const load = async (deps = {}) => {
  const settings = await read(deps.prisma || getPrisma());
  return { settings, gates: gatesOf(settings, deps) };
};

// For the directory (`directory`) and slots/booking (`booking`) routes of the later phases.
const assertFeatureOpen = async (feature, deps = {}) => {
  const { settings, gates } = await load(deps);
  if (!gates[feature].open) throw new ApiError(404, 'This service is not available', undefined, 'LEGAL_SERVICES_DISABLED');
  return settings;
};

const assertUploadsOpen = async (deps = {}) => {
  const { settings, gates } = await load(deps);
  if (!gates.uploads.enabled) throw new ApiError(503, 'Document upload is not available yet', undefined, 'UPLOADS_DISABLED');
  const { missing } = gates.uploads;
  if (missing.some((m) => ['FILE_STORAGE', 'ENCRYPTION_KEY', 'KEY_FINGERPRINT'].includes(m))) {
    throw new ApiError(503, 'Document storage is not available yet', undefined, 'UPLOADS_NOT_CONFIGURED');
  }
  if (missing.includes('SCANNER')) throw new ApiError(503, 'The file could not be checked right now. Please try again later.', undefined, 'SCAN_UNAVAILABLE');
  if (missing.length) throw new ApiError(503, 'Document upload is not available yet', undefined, 'UPLOADS_DISABLED');
  return settings;
};

// What the app needs (L-01). Never says why something is closed.
const publicConfig = async (deps = {}) => {
  const { settings, gates } = await load(deps);
  return {
    directoryEnabled: gates.directory.open,
    bookingEnabled: gates.booking.open,
    uploadsEnabled: gates.uploads.open,
    consentVersion: settings.consentVersion,
    disclaimerText: settings.disclaimerText,
    timeZone: 'Asia/Kolkata',
    limits: {
      minLeadMinutes: settings.minLeadMinutes,
      maxAdvanceDays: settings.maxAdvanceDays,
      maxPendingAppointments: settings.maxPendingAppointments,
    },
  };
};

const toView = (row, admin, deps) => {
  const { settings, valid } = readRow(row);
  return {
    settings,
    source: row && valid ? 'stored' : 'default',
    invalidStoredValue: !valid,
    defaults: DEFAULTS,
    gates: gatesOf(settings, deps),
    loadedKeys: legalCrypto.describeKeys(deps),
    version: versionOf(row),
    updatedAt: row ? row.updatedAt : null,
    updatedBy: row?.updatedByAdmin?.user ? { fullName: row.updatedByAdmin.user.fullName } : null,
    canEdit: Boolean(admin?.isSuperAdmin),
  };
};

const getAdminView = async ({ admin } = {}, deps = {}) => toView(await findRow(deps.prisma || getPrisma()), admin, deps);

// ---- Saving (Super Admin) ---------------------------------------------------------------
const settingsChanged = () =>
  new ApiError(
    409,
    'These settings were changed by someone else after you opened them. Reload to see the current values, then save again.',
    undefined,
    'SETTINGS_CHANGED'
  );

const assertSwitchesAllowed = (next, deps) => {
  const gates = gatesOf(next, deps);
  for (const feature of ['directory', 'booking']) {
    if (gates[feature].enabled && !gates[feature].open) {
      throw new ApiError(
        409,
        `The ${feature} cannot be opened before the written legal opinion and the server lock are in place.`,
        { feature, missing: gates[feature].missing },
        'LEGAL_OPINION_REQUIRED'
      );
    }
  }
  if (gates.uploads.enabled && !gates.uploads.open) {
    throw new ApiError(409, 'Uploads cannot be opened yet', { missing: gates.uploads.missing }, 'UPLOAD_REQUIREMENTS_NOT_MET');
  }
};

const update = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { expectedVersion, ...next } = data;
  assertSwitchesAllowed(next, deps);

  const opened = await findRow(prisma);
  if (versionOf(opened) !== expectedVersion) throw settingsChanged();
  if (next.uploadsEnabled && !readRow(opened).settings.uploadsEnabled) {
    // Slow, so outside the transaction; the version is checked again below.
    try {
      await (deps.scanner || getScanner()).selfTest();
    } catch {
      throw new ApiError(409, 'Uploads cannot be opened yet: the malware scanner did not pass its test.', { missing: ['SCANNER_TEST'] }, 'UPLOAD_REQUIREMENTS_NOT_MET');
    }
  }

  let changed;
  try {
    changed = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM platform_settings WHERE setting_key = ${SETTING_KEY} FOR UPDATE`;
      const row = await findRow(tx);
      if (versionOf(row) !== expectedVersion) throw settingsChanged();
      const { settings: before, valid } = readRow(row);
      const keys = Object.keys(next).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(next[k]));
      if (!keys.length && valid) return [];

      const value = { settingValue: JSON.stringify(next), updatedByAdminId: BigInt(admin.adminUserId) };
      if (row) await tx.platformSetting.update({ where: { settingKey: SETTING_KEY }, data: value });
      else await tx.platformSetting.create({ data: { settingKey: SETTING_KEY, ...value } });
      const pick = (from) => Object.fromEntries(keys.map((k) => [k, from[k]]));
      await auditIn(tx, { admin, req, action: 'LEGAL_SETTINGS_UPDATED', targetType: 'platform_settings', metadata: { changed: keys, before: pick(before), after: pick(next) } });
      return keys;
    });
  } catch (err) {
    // P2002: another first save won; P2034: write conflict / deadlock.
    if (err.code === 'P2002' || err.code === 'P2034') throw settingsChanged();
    throw err;
  }
  return { ...(await getAdminView({ admin }, deps)), changed };
};

module.exports = { SETTING_KEY, DEFAULTS, settingsBody, readText, read, load, assertFeatureOpen, assertUploadsOpen, publicConfig, getAdminView, update };
