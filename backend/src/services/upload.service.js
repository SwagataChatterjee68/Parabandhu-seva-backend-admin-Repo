// Files uploaded by app users (profile photo, a service provider's documents) and by admins
// (service pictures, the PDF or picture of a government job notice).
//
//   * The request body is the image itself (JPEG, PNG or WebP, at most 5 MB). It is checked
//     by its content, turned upright, made smaller and saved again as JPEG, which also
//     removes hidden data such as the place where the photo was taken.
//   * Profile photo: users.avatar_url is an address of this API (GET /api/files/avatars/...),
//     which reads the file from the private bucket. Anyone with the address can see it.
//   * Provider documents (provider_documents): PRIVATE. The table holds the storage key,
//     never an address. Only an admin with roles.review can open one, through a link that
//     works for one minute; every opening is audited.
//   * One document per type. Replacing one deletes the old file and starts a new review, so
//     a decision (made on the document's id) never applies to a file the admin did not see.
//   * Service pictures and notice files are public: anyone with the address can open them.
//     The admin panel uploads on "Save" and then stores the address with the service/notice.
//   * Documents do not change the provider's approval; the admin decides that separately.
const crypto = require('crypto');
const sharp = require('sharp');
const ApiError = require('../utils/ApiError');
const { getPrisma } = require('../config/prisma');
const { getStorage } = require('../config/storage');
const { putFile, openFile, removeFiles } = require('./fileStore.service');
const audit = require('./audit.service');
const push = require('./push.service');
const { NOTIFICATION_TYPES, notify } = require('./notification.service');
const { getProviderProfile } = require('./providerListing.service');

const DOCUMENT_TYPES = ['ID_FRONT', 'ID_BACK', 'SELFIE', 'CERTIFICATE'];
const LINK_SECONDS = 60;
const MAX_PIXELS = 50 * 1000 * 1000;

sharp.cache(false);
sharp.concurrency(1); // photos are large; keep memory use low

const isImage = (b) =>
  (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
  b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
  (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP');

const toJpeg = async (body, { size, square = false }) => {
  if (!Buffer.isBuffer(body) || body.length < 12) throw new ApiError(400, 'Send the photo as the request body', undefined, 'IMAGE_REQUIRED');
  const refuse = () => new ApiError(400, 'The photo must be a valid JPEG, PNG or WebP image', undefined, 'INVALID_IMAGE');
  if (!isImage(body)) throw refuse();
  try {
    return await sharp(body, { limitInputPixels: MAX_PIXELS })
      .rotate()
      .resize({ width: size, height: size, fit: square ? 'cover' : 'inside', withoutEnlargement: !square })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 82 })
      .toBuffer();
  } catch {
    throw refuse();
  }
};

// ---- Profile photo ------------------------------------------------------------------
// Only files in the user's own folder: avatar_url can also be any address the user typed.
const ownAvatarKey = (storage, { publicId, avatarUrl }) => {
  const key = storage.keyOf(avatarUrl);
  return key && key.startsWith(`avatars/${publicId}/`) && !key.includes('..') ? key : null;
};

const loadUser = (prisma, userId) => prisma.user.findUnique({ where: { id: BigInt(userId) }, select: { publicId: true, avatarUrl: true } });

const saveAvatar = async ({ userId, body }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const storage = deps.storage || getStorage();
  storage.assertReady({ withAddress: true });
  const image = await toJpeg(body, { size: 512, square: true });
  const user = await loadUser(prisma, userId);
  const key = `avatars/${user.publicId}/${crypto.randomUUID()}.jpg`;
  await putFile(storage, { key, body: image });
  const avatarUrl = storage.publicUrl(key);
  try {
    await prisma.user.update({ where: { id: BigInt(userId) }, data: { avatarUrl } });
  } catch (err) {
    await removeFiles([key], { storage });
    throw err;
  }
  await removeFiles([ownAvatarKey(storage, user)], { storage });
  return { avatarUrl };
};

const removeAvatar = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const storage = deps.storage || getStorage();
  const user = await loadUser(prisma, userId);
  await prisma.user.update({ where: { id: BigInt(userId) }, data: { avatarUrl: null } });
  await removeFiles([ownAvatarKey(storage, user)], { storage });
  return { avatarUrl: null };
};

// For GET /api/files/avatars/:userPublicId/:file. The key is built from two checked uuids
// (validators), so this can only ever read the avatars folder, never a provider document.
const openAvatar = ({ userPublicId, fileId }, deps = {}) => openFile(`avatars/${userPublicId}/${fileId}.jpg`, deps);

// ---- Files uploaded in the admin panel --------------------------------------------------
const isPdf = (b) => Buffer.isBuffer(b) && b.subarray(0, 1024).includes('%PDF-') && b.subarray(-2048).includes('%%EOF');

const savePublic = async (storage, folder, file, extension) => {
  const key = `${folder}/${crypto.randomUUID()}.${extension}`;
  await putFile(storage, { key, ...file });
  return { url: storage.publicUrl(key) };
};

const saveServiceImage = async ({ body }, deps = {}) => {
  const storage = deps.storage || getStorage();
  storage.assertReady({ withAddress: true });
  return savePublic(storage, 'service-images', { body: await toJpeg(body, { size: 1200 }) }, 'jpg');
};

const saveNoticeFile = async ({ body }, deps = {}) => {
  const storage = deps.storage || getStorage();
  storage.assertReady({ withAddress: true });
  if (isPdf(body)) return savePublic(storage, 'notice-files', { body, contentType: 'application/pdf' }, 'pdf');
  if (!Buffer.isBuffer(body) || !isImage(body)) throw new ApiError(400, 'Choose a valid PDF, JPEG, PNG or WebP file', undefined, 'INVALID_FILE');
  return savePublic(storage, 'notice-files', { body: await toJpeg(body, { size: 2400 }) }, 'jpg');
};

// fileId is a checked uuid (validators); folder and extension come from the route.
const openPublicFile = ({ folder, fileId, extension }, deps = {}) => openFile(`${folder}/${fileId}.${extension}`, deps);

// ---- Provider documents ---------------------------------------------------------------
const documentView = (d) => ({
  id: Number(d.id),
  documentType: d.documentType,
  status: d.status,
  uploadedAt: new Date(d.createdAt).toISOString(),
  reviewedAt: d.reviewedAt ? new Date(d.reviewedAt).toISOString() : null,
});
const loadDocuments = async (prisma, providerId) =>
  (await prisma.providerDocument.findMany({ where: { providerId }, orderBy: { id: 'asc' } })).map(documentView);

// Also for an applicant who is not approved yet (the profile exists from the application on).
const listOwnDocuments = async ({ userId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const profile = await getProviderProfile(prisma, userId);
  return { documentTypes: DOCUMENT_TYPES, items: await loadDocuments(prisma, profile.id) };
};

const saveDocument = async ({ userId, documentType, body }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const storage = deps.storage || getStorage();
  const profile = await getProviderProfile(prisma, userId);
  storage.assertReady();
  const image = await toJpeg(body, { size: 2000 });
  const key = `provider-documents/${crypto.randomUUID()}.jpg`;
  await putFile(storage, { key, body: image });
  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM provider_profiles WHERE id = ${profile.id} FOR UPDATE`;
      const old = await tx.providerDocument.findMany({ where: { providerId: profile.id, documentType } });
      await tx.providerDocument.deleteMany({ where: { id: { in: old.map((d) => d.id) } } });
      return { old, row: await tx.providerDocument.create({ data: { providerId: profile.id, documentType, documentUrl: key, status: 'PENDING' } }) };
    });
  } catch (err) {
    await removeFiles([key], { storage });
    throw err;
  }
  await removeFiles(result.old.map((d) => d.documentUrl), { storage });
  return { document: documentView(result.row) };
};

// ---- Admin (roles.review) -------------------------------------------------------------
const documentNotFound = () => new ApiError(404, 'Document not found. The provider may have replaced it.', undefined, 'DOCUMENT_NOT_FOUND');

const loadForAdmin = async (prisma, documentId) => {
  const row = await prisma.providerDocument.findUnique({ where: { id: BigInt(documentId) }, include: { provider: { select: { userId: true } } } });
  if (!row) throw documentNotFound();
  return row;
};
const auditEntry = ({ admin, req }, row, action, metadata = {}) => ({
  adminUserId: admin.adminUserId,
  action,
  targetType: 'user',
  targetId: Number(row.provider.userId),
  req,
  metadata: { documentId: Number(row.id), documentType: row.documentType, ...metadata },
});

const listForAdmin = async ({ userPublicId }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const user = await prisma.user.findUnique({ where: { publicId: userPublicId }, select: { providerProfile: { select: { id: true } } } });
  if (!user?.providerProfile) throw new ApiError(404, 'Service provider not found', undefined, 'PROVIDER_NOT_FOUND');
  return { items: await loadDocuments(prisma, user.providerProfile.id) };
};

const linkForAdmin = async ({ documentId, admin, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await loadForAdmin(prisma, documentId);
  const url = await (deps.storage || getStorage()).signedUrl(row.documentUrl, LINK_SECONDS);
  await (deps.audit || audit.writeAuditLog)(auditEntry({ admin, req }, row, 'PROVIDER_DOCUMENT_VIEWED')); // no link without an audit entry
  return { url, expiresInSeconds: LINK_SECONDS };
};

const DOCUMENT_NAMES = { ID_FRONT: 'ID (front)', ID_BACK: 'ID (back)', SELFIE: 'photo', CERTIFICATE: 'certificate' };

// reviewerUserId: users.id of the signed-in admin.
const decide = async ({ documentId, decision, note = null, reviewerUserId, admin, req }, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await loadForAdmin(prisma, documentId);
  const status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  const updated = await prisma.providerDocument.updateMany({
    where: { id: row.id, status: { not: status } },
    data: { status, reviewedBy: BigInt(reviewerUserId), reviewedAt: deps.now ? deps.now() : new Date() },
  });
  const current = await prisma.providerDocument.findUnique({ where: { id: row.id } });
  if (!current) throw documentNotFound();
  if (updated.count) {
    await (deps.audit || audit.tryWriteAuditLog)(auditEntry({ admin, req }, row, `PROVIDER_DOCUMENT_${status}`, { from: row.status, note }));
    const name = DOCUMENT_NAMES[row.documentType] || 'document';
    const message = {
      userId: row.provider.userId,
      title: status === 'APPROVED' ? 'Document approved' : 'Document not accepted',
      body: status === 'APPROVED' ? `Your ${name} was approved.` : `Your ${name} was not accepted. Please upload it again.${note ? ` Reason: ${note}` : ''}`,
      data: { documentType: row.documentType, status },
    };
    const type = NOTIFICATION_TYPES[`PROVIDER_DOCUMENT_${status}`];
    await notify(prisma, { ...message, type });
    // Not awaited; sendToUser never rejects.
    (deps.pushToUser || push.sendToUser)({ ...message, data: { type, ...message.data }, channelId: 'bookings' }, { prisma });
  }
  return { document: documentView(current) };
};

module.exports = {
  DOCUMENT_TYPES,
  toJpeg,
  openAvatar,
  saveServiceImage,
  saveNoticeFile,
  openPublicFile,
  removeFiles,
  ownAvatarKey,
  saveAvatar,
  removeAvatar,
  listOwnDocuments,
  saveDocument,
  listForAdmin,
  linkForAdmin,
  decide,
};
