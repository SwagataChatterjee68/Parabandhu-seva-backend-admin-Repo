// Advocate search and public profile (design sections 10.2 and 15).
//
// CLOSED by default: every call first needs the directory to be open (legalSettings.store.js:
// server lock + switch + written legal opinion); otherwise 404 LEGAL_SERVICES_DISABLED.
//   * Facts only, in a neutral order (by name). No ratings, ranking, promotion or "top" list,
//     and nothing here may ever sort by payment, fee or popularity.
//   * Never returns the phone, email, office address, full registration number or documents.
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const settingsStore = require('./legalSettings.store');
const { parseLanguages } = require('./advocateProfile.service');

const MODE_FIELDS = { IN_PERSON: 'offersInPerson', ONLINE: 'offersOnline', PHONE: 'offersPhone' };
const modesOf = (p) => Object.keys(MODE_FIELDS).filter((m) => p[MODE_FIELDS[m]]);

// Approved, with the role, on an active account. Suspension removes the advocate at once.
const LISTED = { verificationStatus: 'APPROVED', user: { status: 'ACTIVE', deletedAt: null, userRoles: { some: { role: { roleKey: 'ADVOCATE' } } } } };
const INCLUDE = {
  user: { select: { publicId: true, fullName: true, avatarUrl: true } },
  practiceAreas: { where: { practiceArea: { isActive: true } }, include: { practiceArea: true } },
};

const assertOffers = (p, mode) => {
  if (!p[MODE_FIELDS[mode]]) {
    throw new ApiError(409, 'This advocate does not offer this type of consultation', { offered: modesOf(p) }, 'CONSULTATION_TYPE_UNAVAILABLE');
  }
};

const literal = (text) => text.replace(/[\\%_]/g, (c) => `\\${c}`); // LIKE wildcards match themselves

const cardView = (p, settings) => ({
  publicId: p.user.publicId,
  fullName: p.user.fullName,
  avatarUrl: p.user.avatarUrl,
  practiceAreas: p.practiceAreas.map(({ practiceArea: a }) => ({ id: Number(a.id), name: a.name })).sort((a, b) => a.name.localeCompare(b.name)),
  languages: parseLanguages(p.languages),
  city: p.city,
  district: p.district,
  courtName: p.courtName,
  consultationTypes: modesOf(p),
  consultationFee: settings.showConsultationFee ? Number(p.consultationFee).toFixed(2) : null,
});

// "WB/1234/2015" -> "WB/****/2015"; another format shows only its last two characters.
const maskRegistration = (text) => {
  const parts = text.split('/');
  return parts.length === 3 && parts.every(Boolean) ? `${parts[0]}/****/${parts[2]}` : `****${text.length > 4 ? text.slice(-2) : ''}`;
};

const search = async ({ q, practiceAreaId, city, district, mode, language, page, pageSize }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const settings = await settingsStore.assertFeatureOpen('directory', { ...deps, prisma });
  const where = {
    ...LISTED,
    acceptingAppointments: true,
    ...(q ? { user: { ...LISTED.user, fullName: { contains: literal(q) } } } : {}),
    ...(practiceAreaId ? { practiceAreas: { some: { practiceAreaId: BigInt(practiceAreaId), practiceArea: { isActive: true } } } } : {}),
    ...(city ? { city } : {}),
    ...(district ? { district } : {}),
    ...(mode ? { [MODE_FIELDS[mode]]: true } : {}),
    ...(language ? { languages: { contains: `"${language}"` } } : {}), // a checked code inside the JSON list
  };
  const [rows, total] = await Promise.all([
    prisma.advocateProfile.findMany({ where, include: INCLUDE, orderBy: [{ user: { fullName: 'asc' } }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
    prisma.advocateProfile.count({ where }),
  ]);
  return { items: rows.map((p) => cardView(p, settings)), pagination: { page, pageSize, total } };
};

// Also used for slots and booking. The same 404 for "unknown" and "not listed".
const findListed = async (prisma, publicId) => {
  const row = await prisma.advocateProfile.findFirst({ where: { ...LISTED, user: { ...LISTED.user, publicId } }, include: INCLUDE });
  if (!row) throw new ApiError(404, 'Advocate not found', undefined, 'ADVOCATE_NOT_FOUND');
  return row;
};

const getPublicProfile = async ({ publicId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const settings = await settingsStore.assertFeatureOpen('directory', { ...deps, prisma });
  const p = await findListed(prisma, publicId);
  return {
    ...cardView(p, settings),
    qualification: p.qualification,
    stateBarCouncil: p.stateBarCouncil,
    enrolledYear: p.enrolledOn ? new Date(p.enrolledOn).getUTCFullYear() : null,
    registrationNoMasked: maskRegistration(p.barRegistrationNo),
    verifiedAt: p.verifiedAt ? new Date(p.verifiedAt).toISOString() : null,
    acceptingAppointments: p.acceptingAppointments,
  };
};

module.exports = { MODE_FIELDS, assertOffers, maskRegistration, search, findListed, getPublicProfile };
