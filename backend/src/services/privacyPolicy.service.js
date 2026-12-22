// The app's privacy policy: the platform_settings row with setting_key = 'privacy_policy'.
//
//   * Written by a Super Admin in the Admin panel; a save is live in the app immediately.
//   * No row -> nothing published: the app gets 404 PRIVACY_POLICY_NOT_PUBLISHED.
//     The backend never invents policy text.
//   * `content` is plain text. A line starting with "## " is a section heading; the app
//     also gets the text already split into `sections`.
//   * Concurrency: as for the booking settings, a save sends back the `version` it
//     loaded and gets 409 SETTINGS_CHANGED if someone else saved in between.
const { getPrisma } = require('../config/prisma');
const ApiError = require('../utils/ApiError');
const { tryWriteAuditLog } = require('./audit.service');
const { versionOf } = require('./serviceBookingSettings.store');

const SETTING_KEY = 'privacy_policy';
const FIELDS = ['title', 'content', 'effectiveDate'];

const ROW_SELECT = {
  settingValue: true,
  updatedAt: true,
  updatedByAdminId: true,
  updatedByAdmin: { select: { user: { select: { fullName: true } } } },
};

// { title, content, effectiveDate } or null when nothing usable is stored.
const parseStored = (row) => {
  if (!row) return null;
  try {
    const value = JSON.parse(row.settingValue);
    if (!FIELDS.every((f) => typeof value[f] === 'string' && value[f])) return null;
    return Object.fromEntries(FIELDS.map((f) => [f, value[f]]));
  } catch {
    return null;
  }
};

// Text before the first heading becomes a section with heading null.
const toSections = (content) => {
  const sections = [{ heading: null, lines: [] }];
  for (const line of content.split('\n')) {
    const heading = /^##\s+(.*\S)\s*$/.exec(line);
    if (heading) sections.push({ heading: heading[1], lines: [] });
    else sections.at(-1).lines.push(line);
  }
  return sections
    .map(({ heading, lines }) => ({ heading, body: lines.join('\n').trim() }))
    .filter((s) => s.heading || s.body);
};

const findRow = (client) => client.platformSetting.findUnique({ where: { settingKey: SETTING_KEY }, select: ROW_SELECT });

const getPublic = async (deps = {}) => {
  const row = await findRow(deps.prisma || getPrisma());
  const policy = parseStored(row);
  if (!policy) throw new ApiError(404, 'The privacy policy has not been published yet.', undefined, 'PRIVACY_POLICY_NOT_PUBLISHED');
  return { ...policy, sections: toSections(policy.content), updatedAt: row.updatedAt };
};

const getAdminView = async ({ admin } = {}, deps = {}) => {
  const row = await findRow(deps.prisma || getPrisma());
  return {
    policy: parseStored(row),
    version: versionOf(row),
    updatedAt: row ? row.updatedAt : null,
    updatedBy: row?.updatedByAdmin?.user ? { fullName: row.updatedByAdmin.user.fullName } : null,
    canEdit: Boolean(admin && admin.isSuperAdmin),
  };
};

const settingsChanged = () =>
  new ApiError(
    409,
    'The privacy policy was changed by someone else after you opened it. Reload to see the current text, then save again.',
    undefined,
    'SETTINGS_CHANGED'
  );

const update = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const { expectedVersion, ...next } = data;
  const updatedByAdminId = admin?.adminUserId ? BigInt(admin.adminUserId) : null;

  let outcome;
  try {
    outcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM platform_settings WHERE setting_key = ${SETTING_KEY} FOR UPDATE`;
      const row = await findRow(tx);
      if (versionOf(row) !== expectedVersion) throw settingsChanged();
      const before = parseStored(row);
      const changed = FIELDS.filter((f) => before?.[f] !== next[f]);
      if (changed.length) {
        const settingValue = JSON.stringify(next);
        if (row) await tx.platformSetting.update({ where: { settingKey: SETTING_KEY }, data: { settingValue, updatedByAdminId } });
        else await tx.platformSetting.create({ data: { settingKey: SETTING_KEY, settingValue, updatedByAdminId } });
      }
      return { changed, before };
    });
  } catch (err) {
    // P2002: another first save won; P2034: write conflict / deadlock.
    if (err && (err.code === 'P2002' || err.code === 'P2034')) throw settingsChanged();
    throw err;
  }

  if (outcome.changed.length) {
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'PRIVACY_POLICY_UPDATED',
      targetType: 'platform_settings',
      targetId: null,
      req,
      metadata: {
        changed: outcome.changed,
        effectiveDate: { from: outcome.before?.effectiveDate ?? null, to: next.effectiveDate },
        contentLength: { from: outcome.before?.content.length ?? 0, to: next.content.length },
      },
    });
  }
  return { ...(await getAdminView({ admin }, { prisma })), changed: outcome.changed };
};

module.exports = { SETTING_KEY, toSections, getPublic, getAdminView, update };
