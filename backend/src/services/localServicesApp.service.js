// What the app's Local Services screens show besides the catalog itself:
//   popular services   GET /api/services/popular
//   Trust page         GET /api/services/trust
//   Help page          GET /api/services/help
// All three are edited on one Admin page and kept in one platform_settings row
// (setting_key = 'local_services_app').
//
//   * Popular: the services the admin chose, in that order. Nothing chosen (or none of
//     them visible any more) -> the most booked services, then the others by name.
//   * Trust / Help: nothing saved -> 404 ..._NOT_PUBLISHED, the app keeps its "available
//     soon" text. The backend never invents text or contact details.
//   * Concurrency: a save sends back the `version` it loaded and gets 409
//     SETTINGS_CHANGED if someone else saved in between.
const { getPrisma } = require('../config/prisma');
const ApiError = require('../utils/ApiError');
const { tryWriteAuditLog } = require('./audit.service');
const { versionOf } = require('./serviceBookingSettings.store');
const { toSections } = require('./privacyPolicy.service');
const { DISCOVERABLE_SERVICE_WHERE, PUBLIC_SERVICE_SELECT, toPublicServiceDto } = require('./catalog.service');

const SETTING_KEY = 'local_services_app';
const PARTS = ['popularServiceIds', 'trust', 'help'];
const EMPTY = Object.freeze({ popularServiceIds: [], trust: null, help: null });

const ROW_SELECT = {
  settingValue: true,
  updatedAt: true,
  updatedByAdminId: true,
  updatedByAdmin: { select: { user: { select: { fullName: true } } } },
};

const findRow = (client) => client.platformSetting.findUnique({ where: { settingKey: SETTING_KEY }, select: ROW_SELECT });

const parseStored = (row) => {
  if (!row) return { ...EMPTY };
  try {
    const value = JSON.parse(row.settingValue);
    return {
      popularServiceIds: Array.isArray(value.popularServiceIds) ? value.popularServiceIds.filter((id) => typeof id === 'string') : [],
      trust: value.trust?.title && value.trust?.content ? { title: value.trust.title, content: value.trust.content } : null,
      help: value.help
        ? {
            phone: value.help.phone ?? null,
            whatsapp: value.help.whatsapp ?? null,
            email: value.help.email ?? null,
            hours: value.help.hours ?? null,
            faqs: Array.isArray(value.help.faqs) ? value.help.faqs : [],
          }
        : null,
    };
  } catch {
    return { ...EMPTY };
  }
};

// ---- App --------------------------------------------------------------------------
const inOrder = (ids, rows) => {
  const byId = new Map(rows.map((r) => [r.publicId, r]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
};

const mostBooked = async (prisma, limit) => {
  const ranked = await prisma.$queryRaw`
    SELECT c.public_id AS publicId
      FROM service_bookings b
      JOIN service_listings l ON l.id = b.service_id
      JOIN service_catalog c ON c.id = l.service_catalog_id
      JOIN categories g ON g.id = c.category_id
     WHERE c.status = 'ACTIVE' AND c.is_published = 1 AND g.is_active = 1 AND g.category_type = 'SERVICE'
     GROUP BY c.id, c.public_id
     ORDER BY COUNT(*) DESC, c.id ASC
     LIMIT ${limit}`;
  const ids = ranked.map((r) => r.publicId);
  const booked = ids.length
    ? inOrder(ids, await prisma.serviceCatalog.findMany({ where: { ...DISCOVERABLE_SERVICE_WHERE, publicId: { in: ids } }, select: PUBLIC_SERVICE_SELECT }))
    : [];
  if (booked.length >= limit) return booked;
  const others = await prisma.serviceCatalog.findMany({
    where: { ...DISCOVERABLE_SERVICE_WHERE, publicId: { notIn: ids } },
    select: PUBLIC_SERVICE_SELECT,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: limit - booked.length,
  });
  return [...booked, ...others];
};

const getPopular = async ({ limit = 8 } = {}, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { popularServiceIds } = parseStored(await findRow(prisma));
  if (popularServiceIds.length) {
    const rows = await prisma.serviceCatalog.findMany({
      where: { ...DISCOVERABLE_SERVICE_WHERE, publicId: { in: popularServiceIds } },
      select: PUBLIC_SERVICE_SELECT,
    });
    if (rows.length) return { source: 'SELECTED', items: inOrder(popularServiceIds, rows).slice(0, limit).map(toPublicServiceDto) };
  }
  return { source: 'AUTOMATIC', items: (await mostBooked(prisma, limit)).map(toPublicServiceDto) };
};

const getTrust = async (deps = {}) => {
  const row = await findRow(deps.prisma || getPrisma());
  const { trust } = parseStored(row);
  if (!trust) throw new ApiError(404, 'This information will be available soon.', undefined, 'TRUST_NOT_PUBLISHED');
  return { ...trust, sections: toSections(trust.content), updatedAt: row.updatedAt };
};

const getHelp = async (deps = {}) => {
  const row = await findRow(deps.prisma || getPrisma());
  const { help } = parseStored(row);
  if (!help) throw new ApiError(404, 'This information will be available soon.', undefined, 'HELP_NOT_PUBLISHED');
  return { ...help, whatsappUrl: help.whatsapp ? `https://wa.me/${help.whatsapp.replace(/\D/g, '')}` : null, updatedAt: row.updatedAt };
};

// ---- Admin ------------------------------------------------------------------------
const getAdminView = async ({ admin } = {}, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await findRow(prisma);
  const { popularServiceIds, trust, help } = parseStored(row);
  const services = popularServiceIds.length
    ? await prisma.serviceCatalog.findMany({
        where: { publicId: { in: popularServiceIds } },
        select: { publicId: true, name: true, status: true, isPublished: true, category: { select: { name: true, isActive: true } } },
      })
    : [];
  return {
    // A service that no longer exists is left out; `visible` false: hidden from the app.
    popularServices: inOrder(popularServiceIds, services).map((s) => ({
      publicId: s.publicId,
      name: s.name,
      categoryName: s.category?.name ?? null,
      visible: s.status === 'ACTIVE' && Boolean(s.isPublished) && Boolean(s.category?.isActive),
    })),
    trust,
    help,
    version: versionOf(row),
    updatedAt: row ? row.updatedAt : null,
    updatedBy: row?.updatedByAdmin?.user ? { fullName: row.updatedByAdmin.user.fullName } : null,
    canEdit: Boolean(admin && admin.isSuperAdmin),
  };
};

const settingsChanged = () =>
  new ApiError(409, 'This page was changed by someone else after you opened it. Reload to see the current version, then save again.', undefined, 'SETTINGS_CHANGED');

const update = async ({ admin, data, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const audit = deps.audit || tryWriteAuditLog;
  const { expectedVersion, ...next } = data;
  const updatedByAdminId = admin?.adminUserId ? BigInt(admin.adminUserId) : null;

  if (next.popularServiceIds.length) {
    const known = await prisma.serviceCatalog.findMany({ where: { publicId: { in: next.popularServiceIds } }, select: { publicId: true } });
    if (known.length !== next.popularServiceIds.length) {
      throw new ApiError(400, 'One of the popular services no longer exists. Reload the page and choose again.', undefined, 'SERVICE_NOT_FOUND');
    }
  }

  let changed;
  try {
    changed = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM platform_settings WHERE setting_key = ${SETTING_KEY} FOR UPDATE`;
      const row = await findRow(tx);
      if (versionOf(row) !== expectedVersion) throw settingsChanged();
      const before = parseStored(row);
      const parts = PARTS.filter((p) => JSON.stringify(before[p]) !== JSON.stringify(next[p]));
      if (parts.length) {
        const settingValue = JSON.stringify(next);
        if (row) await tx.platformSetting.update({ where: { settingKey: SETTING_KEY }, data: { settingValue, updatedByAdminId } });
        else await tx.platformSetting.create({ data: { settingKey: SETTING_KEY, settingValue, updatedByAdminId } });
      }
      return parts;
    });
  } catch (err) {
    // P2002: another first save won; P2034: write conflict / deadlock.
    if (err && (err.code === 'P2002' || err.code === 'P2034')) throw settingsChanged();
    throw err;
  }

  if (changed.length) {
    await audit({
      adminUserId: admin?.adminUserId ?? null,
      action: 'LOCAL_SERVICES_APP_UPDATED',
      targetType: 'platform_settings',
      targetId: null,
      req,
      metadata: { changed, popularServices: next.popularServiceIds.length, trust: Boolean(next.trust), help: Boolean(next.help) },
    });
  }
  return { ...(await getAdminView({ admin }, { prisma })), changed };
};

module.exports = { SETTING_KEY, getPopular, getTrust, getHelp, getAdminView, update };
