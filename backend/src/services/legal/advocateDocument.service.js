// Advocate verification documents (design sections 9.2 to 9.5).
//
// Upload order: switch and access -> checks, scan, encryption and storage (legalFile.js) ->
// database row. If the row cannot be saved, the stored file is removed again.
//
//   * The file is kept byte for byte and encrypted; it is never stored unencrypted.
//   * One document per type. Replacing one gives a new publicId, so an admin's decision can
//     never apply to a file they did not see. An approved document cannot be replaced.
//   * Only an admin with roles.review can open one, as a download through this API. Without
//     an audit entry the file is not sent.
const crypto = require('crypto');
const ApiError = require('../../utils/ApiError');
const { getPrisma } = require('../../config/prisma');
const { getStorage } = require('../../config/storage');
const { removeFiles } = require('../fileStore.service');
const files = require('./legalFile');
const settingsStore = require('./legalSettings.store');
const { auditIn } = require('./legalAudit');
const notification = require('./legalNotification.service');
const profiles = require('./advocateProfile.service');

// ---- The applicant (L-13) -------------------------------------------------------------------
const assertAccepted = (settings, documentType) => {
  if (settings.documentRequirements[documentType] === 'OFF') throw new ApiError(409, 'This document is not needed', undefined, 'DOCUMENT_NOT_ACCEPTED');
};
const assertReplaceable = (profile, documentType) => {
  if (profile.documents.some((d) => d.documentType === documentType && d.status === 'APPROVED')) {
    throw new ApiError(409, 'This document is already approved. Please contact support to change it.', undefined, 'DOCUMENT_ALREADY_APPROVED');
  }
};

const save = async ({ userId, documentType, body }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const storage = deps.storage || getStorage();
  const settings = await settingsStore.assertUploadsOpen(deps);
  assertAccepted(settings, documentType);
  const profile = await profiles.loadOwn(prisma, userId);
  profiles.assertEditable(profile);
  assertReplaceable(profile, documentType);

  const file = await files.storeFile(body, { folder: 'legal/advocates', settings }, deps);

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      // The application may have changed while the file was being checked.
      const current = await profiles.lockOwn(tx, userId);
      assertReplaceable(current, documentType);
      const old = current.documents.filter((d) => d.documentType === documentType);
      await tx.advocateDocument.deleteMany({ where: { id: { in: old.map((d) => d.id) } } });
      await tx.advocateDocument.create({
        data: {
          publicId: crypto.randomUUID(),
          advocateId: current.id,
          documentType,
          ...file,
        },
      });
      return { old, view: profiles.onboardingView(await profiles.loadOwn(tx, userId), settings) };
    });
  } catch (err) {
    await removeFiles([file.storageKey], { storage });
    throw err;
  }
  await removeFiles(result.old.map((d) => d.storageKey), { storage });
  return result.view;
};

// ---- Admin review (L-38, L-39) ----------------------------------------------------------------
const documentNotFound = () => new ApiError(404, 'Document not found. The advocate may have replaced it.', undefined, 'DOCUMENT_NOT_FOUND');
const load = async (client, publicId) => {
  const row = await client.advocateDocument.findUnique({
    where: { publicId },
    include: { advocate: { select: { id: true, userId: true, verificationStatus: true } } },
  });
  if (!row) throw documentNotFound();
  return row;
};
const metadataOf = (row) => ({ documentPublicId: row.publicId, documentType: row.documentType });

const open = async ({ publicId, admin, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await load(prisma, publicId);
  const { settings } = await settingsStore.load(deps);
  const body = await files.readFile(row, settings, deps);
  await auditIn(prisma, { admin, req, action: 'ADVOCATE_DOCUMENT_VIEWED', targetId: row.advocate.userId, metadata: metadataOf(row) });
  return { body, mimeType: row.mimeType, fileName: `${row.documentType.toLowerCase().replaceAll('_', '-')}.${files.EXTENSIONS[row.mimeType]}` };
};

const decide = async ({ publicId, decision, note = null, admin, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  const { advocateId } = await load(prisma, publicId);
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM advocate_profiles WHERE id = ${advocateId} FOR UPDATE`;
    const row = await load(tx, publicId);
    if (row.status === status) return { row, changed: false };
    // The approval of the advocate was based on this document: suspend the advocate instead.
    if (row.status === 'APPROVED' && row.advocate.verificationStatus === 'APPROVED') {
      throw new ApiError(409, 'This advocate is approved. Suspend the advocate before rejecting a document.', undefined, 'INVALID_TRANSITION');
    }
    const updated = await tx.advocateDocument.update({
      where: { publicId },
      data: { status, reviewNote: note, reviewedByAdminId: BigInt(admin.adminUserId), reviewedAt: deps.now ? deps.now() : new Date() },
    });
    await auditIn(tx, { admin, req, action: `ADVOCATE_DOCUMENT_${status}`, targetId: row.advocate.userId, metadata: { ...metadataOf(row), from: row.status, note } });
    return { row: { ...row, ...updated }, changed: true };
  });
  if (result.changed) await notification.send('LEGAL_DOCUMENT_REVIEWED', { userId: result.row.advocate.userId }, deps);
  return { document: profiles.adminDocumentView(result.row) };
};

module.exports = { MAX_BYTES: files.MAX_BYTES, detectType: files.detectType, save, open, decide };
