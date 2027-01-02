// An advocate's application details (design section 4). The application itself is made and
// decided through the existing role request APIs; this adds the details they need.
//
// Every change first locks the advocate_profiles row. The approval (advocateApproval.service.js)
// takes the same lock.
//
//   PENDING, REJECTED  everything here can be changed
//   APPROVED           registration details are locked, and a change may not remove
//                      something that is required
//   SUSPENDED          read only
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { auditIn } = require('./legalAudit');
const notification = require('./legalNotification.service');
const settingsStore = require('./legalSettings.store');
const { missingItems, documentList } = require('./onboarding.rules');

const REGISTRATION_FIELDS = ['stateBarCouncil', 'enrolledOn'];
const INCLUDE = {
  user: { select: { publicId: true, fullName: true, email: true, phone: true, status: true } },
  practiceAreas: { include: { practiceArea: true } },
  documents: { orderBy: { id: 'asc' } },
};

const isoDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const iso = (d) => (d ? new Date(d).toISOString() : null);
const parseLanguages = (text) => {
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

const missingFor = (p, settings, options) =>
  missingItems(
    {
      profile: { ...p, fullName: p.user.fullName },
      practiceAreaCount: p.practiceAreas.filter((x) => x.practiceArea.isActive).length,
      documents: p.documents,
      requirements: settings.documentRequirements,
    },
    options
  );

const profileView = (p) => ({
  barRegistrationNo: p.barRegistrationNo,
  stateBarCouncil: p.stateBarCouncil,
  enrolledOn: isoDate(p.enrolledOn),
  qualification: p.qualification,
  courtName: p.courtName,
  consultationFee: Number(p.consultationFee).toFixed(2),
  languages: p.languages ? parseLanguages(p.languages) : [],
  officeAddress: p.officeAddress,
  city: p.city,
  district: p.district,
  state: p.state,
  postalCode: p.postalCode,
  offersInPerson: p.offersInPerson,
  offersOnline: p.offersOnline,
  offersPhone: p.offersPhone,
});
const areasView = (p) =>
  p.practiceAreas
    .map(({ practiceArea: a }) => ({ id: Number(a.id), name: a.name, isActive: a.isActive }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);

// Never the storage key, hash or encryption details.
const ownDocumentView = (d) => ({ documentType: d.documentType, status: d.status, uploadedAt: iso(d.createdAt), reviewNote: d.reviewNote });

const onboardingView = (p, settings) => {
  const missing = missingFor(p, settings);
  return {
    status: p.verificationStatus,
    readyForReview: missing.length === 0,
    missing,
    profile: profileView(p),
    practiceAreas: areasView(p),
    documentTypes: documentList(settings.documentRequirements),
    documents: p.documents.map(ownDocumentView),
  };
};

const applicationRequired = () => new ApiError(404, 'Please apply for the advocate role first', undefined, 'ADVOCATE_APPLICATION_NOT_FOUND');
const loadOwn = async (client, userId) => {
  const profile = await client.advocateProfile.findUnique({ where: { userId: BigInt(userId) }, include: INCLUDE });
  if (!profile) throw applicationRequired();
  return profile;
};
const assertEditable = (profile) => {
  if (profile.verificationStatus === 'SUSPENDED') throw new ApiError(403, 'This role is suspended. Please contact support.', undefined, 'ROLE_SUSPENDED');
};
// Locks first, so the profile read after it is the current one.
const lockOwn = async (tx, userId) => {
  await tx.$queryRaw`SELECT id FROM advocate_profiles WHERE user_id = ${BigInt(userId)} FOR UPDATE`;
  const profile = await loadOwn(tx, userId);
  assertEditable(profile);
  return profile;
};

// ---- The applicant (L-10 to L-12) ---------------------------------------------------------
const getOnboarding = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  return onboardingView(await loadOwn(prisma, userId), await settingsStore.read(prisma));
};

const toColumns = ({ languages, enrolledOn, ...data }) => ({
  ...data,
  ...(languages === undefined ? {} : { languages: languages && languages.length ? JSON.stringify(languages) : null }),
  ...(enrolledOn === undefined ? {} : { enrolledOn: enrolledOn ? new Date(`${enrolledOn}T00:00:00.000Z`) : null }),
});

// An approved advocate may not remove something the approval was based on.
const assertStillComplete = (before, after, settings) => {
  if (before.verificationStatus !== 'APPROVED') return;
  const had = missingFor(before, settings);
  const missing = missingFor(after, settings).filter((m) => !had.includes(m));
  if (missing.length) throw new ApiError(409, 'An approved profile must stay complete', { missing }, 'PROFILE_INCOMPLETE');
};

const saveProfile = async ({ userId, data }, deps = {}) =>
  (deps.prisma || getPrisma()).$transaction(async (tx) => {
    const before = await lockOwn(tx, userId);
    const settings = await settingsStore.read(tx);
    const shown = profileView(before);
    const registrationChanged = REGISTRATION_FIELDS.some((f) => data[f] !== undefined && data[f] !== shown[f]);
    if (registrationChanged && before.verificationStatus === 'APPROVED') {
      throw new ApiError(409, 'Registration details can only be changed by support after approval', undefined, 'REGISTRATION_LOCKED');
    }
    const columns = toColumns(data);
    assertStillComplete(before, { ...before, ...columns }, settings);
    await tx.advocateProfile.update({ where: { id: before.id }, data: columns });
    if (registrationChanged) {
      // The Bar Council ID was checked against the old details: it needs a new review.
      await tx.advocateDocument.updateMany({
        where: { advocateId: before.id, documentType: 'BAR_COUNCIL_ID', status: 'APPROVED' },
        data: { status: 'PENDING', reviewedAt: null, reviewedByAdminId: null },
      });
    }
    return onboardingView(await loadOwn(tx, userId), settings);
  });

// The caller holds the profile lock.
const replaceAreas = async (tx, advocateId, practiceAreaIds) => {
  const ids = practiceAreaIds.map(BigInt);
  const areas = await tx.legalPracticeArea.findMany({ where: { id: { in: ids }, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  if (areas.length !== ids.length) {
    throw new ApiError(400, 'One or more practice areas are not available', [{ field: 'practiceAreaIds', message: 'Choose from the current list' }], 'PRACTICE_AREA_UNAVAILABLE');
  }
  await tx.advocatePracticeArea.deleteMany({ where: { advocateId } });
  await tx.advocatePracticeArea.createMany({ data: ids.map((practiceAreaId) => ({ advocateId, practiceAreaId })) });
  // The older text column is still required by the role request; keep it in step.
  await tx.advocateProfile.update({ where: { id: advocateId }, data: { practiceArea: areas.map((a) => a.name).join(', ').slice(0, 180) } });
};

const savePracticeAreas = async ({ userId, practiceAreaIds }, deps = {}) =>
  (deps.prisma || getPrisma()).$transaction(async (tx) => {
    const profile = await lockOwn(tx, userId);
    await replaceAreas(tx, profile.id, practiceAreaIds);
    return onboardingView(await loadOwn(tx, userId), await settingsStore.read(tx));
  });

// ---- The approved advocate's own profile (L-14) ---------------------------------------------
const workspaceView = (p) => ({
  publicId: p.user.publicId,
  fullName: p.user.fullName,
  status: p.verificationStatus,
  verifiedAt: iso(p.verifiedAt),
  acceptingAppointments: p.acceptingAppointments,
  profile: profileView(p),
  practiceAreas: areasView(p),
});

const getWorkspaceProfile = async ({ userId }, deps = {}) => workspaceView(await loadOwn(deps.prisma || getPrisma(), userId));

// Registration details are not accepted here (validators). A new fee never changes an
// existing appointment: the fee is copied when an appointment is made.
const saveWorkspaceProfile = async ({ userId, data }, deps = {}) =>
  (deps.prisma || getPrisma()).$transaction(async (tx) => {
    const before = await lockOwn(tx, userId);
    const { practiceAreaIds, ...details } = data;
    const columns = toColumns(details);
    assertStillComplete(before, { ...before, ...columns }, await settingsStore.read(tx));
    if (Object.keys(columns).length) await tx.advocateProfile.update({ where: { id: before.id }, data: columns });
    if (practiceAreaIds) await replaceAreas(tx, before.id, practiceAreaIds);
    return workspaceView(await loadOwn(tx, userId));
  });

// ---- Admin review (L-37, L-40) ------------------------------------------------------------
const loadForAdmin = async (client, userPublicId) => {
  const user = await client.user.findUnique({ where: { publicId: userPublicId }, select: { id: true } });
  const profile = user && (await client.advocateProfile.findUnique({ where: { userId: user.id }, include: INCLUDE }));
  if (!profile) throw new ApiError(404, 'Advocate not found', undefined, 'ADVOCATE_NOT_FOUND');
  return profile;
};

const adminDocumentView = (d) => ({
  publicId: d.publicId,
  documentType: d.documentType,
  status: d.status,
  mimeType: d.mimeType,
  sizeBytes: d.sizeBytes,
  scannedAt: iso(d.scannedAt),
  uploadedAt: iso(d.createdAt),
  reviewNote: d.reviewNote,
  reviewedAt: iso(d.reviewedAt),
});

const reviewView = (p, settings) => ({
  user: { publicId: p.user.publicId, fullName: p.user.fullName, email: p.user.email, phone: p.user.phone, status: p.user.status },
  status: p.verificationStatus,
  appliedAt: iso(p.createdAt),
  verifiedAt: iso(p.verifiedAt),
  // The admin's own confirmation (barCouncilChecked) is sent with the decision.
  missingForApproval: missingFor(p, settings, { forApproval: true }),
  profile: profileView(p),
  practiceAreas: areasView(p),
  documentTypes: documentList(settings.documentRequirements),
  documents: p.documents.map(adminDocumentView),
});

const getForReview = async ({ userPublicId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  return reviewView(await loadForAdmin(prisma, userPublicId), await settingsStore.read(prisma));
};

const correctRegistration = async ({ userPublicId, data, admin, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { reason, ...fields } = data;
  let result;
  try {
    const { id } = await loadForAdmin(prisma, userPublicId);
    result = await prisma.$transaction(async (tx) => {
      // The lock must be the first read of the transaction; later reads then see the current row.
      await tx.$queryRaw`SELECT id FROM advocate_profiles WHERE id = ${id} FOR UPDATE`;
      const current = await tx.advocateProfile.findUnique({ where: { id } });
      const shown = { barRegistrationNo: current.barRegistrationNo, stateBarCouncil: current.stateBarCouncil, enrolledOn: isoDate(current.enrolledOn) };
      const changed = Object.keys(fields).filter((k) => fields[k] !== shown[k]);
      if (changed.length) {
        await tx.advocateProfile.update({ where: { id }, data: toColumns(fields) });
        const pick = (from) => Object.fromEntries(changed.map((k) => [k, from[k]]));
        await auditIn(tx, { admin, req, action: 'ADVOCATE_REGISTRATION_CORRECTED', targetId: current.userId, metadata: { before: pick(shown), after: pick(fields), reason } });
      }
      return { changed, userId: current.userId, view: reviewView(await loadForAdmin(tx, userPublicId), await settingsStore.read(tx)) };
    });
  } catch (err) {
    if (err.code === 'P2002') throw new ApiError(409, 'These professional registration details are already in use', undefined, 'PROFESSIONAL_ID_IN_USE');
    throw err;
  }
  if (result.changed.length) await notification.send('LEGAL_PROFILE_DECISION', { userId: result.userId }, deps);
  return result.view;
};

module.exports = {
  parseLanguages,
  getOnboarding,
  saveProfile,
  savePracticeAreas,
  getWorkspaceProfile,
  saveWorkspaceProfile,
  getForReview,
  correctRegistration,
  loadOwn,
  lockOwn,
  assertEditable,
  onboardingView,
  adminDocumentView,
};
