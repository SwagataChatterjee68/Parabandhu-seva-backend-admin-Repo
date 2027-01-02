// Documents of cases and appointments (design section 9; L-32 to L-34).
//
//   * Only the client and the advocate of that case or appointment can find a document. For
//     everyone else, admins included, it does not exist (404).
//   * PRIVATE documents exist only for the advocate who uploaded them: no history entry, no
//     notification, and no trace in the limits or times that the client can see.
//   * Uploads stay closed until scanner, storage and key work (legalSettings.store.js). The
//     file is scanned and encrypted before it is stored (legalFile.js).
//   * Every upload, opening and deletion is logged. Without its log entry a file is not sent.
//   * A new version is a new row in the same document_group; older versions stay readable.
//   * Deleting hides all versions at once; legalJobs.service.js removes the stored files.
const crypto = require('crypto');
const ApiError = require('../../utils/ApiError');
const { removeFiles } = require('../fileStore.service');
const { getStorage } = require('../../config/storage');
const { clientIp } = require('../../utils/requestContext');
const settingsStore = require('./legalSettings.store');
const notification = require('./legalNotification.service');
const store = require('./appointment.store');
const cases = require('./legalCase.store');
const caseRules = require('./caseStatus.rules');
const files = require('./legalFile');

const MAX_DOCUMENTS = 50; // files per case or appointment, versions included; private ones separately
const MAX_LOG = 200;
const AFTER_APPOINTMENT = 7 * 24 * 60 * 60 * 1000;

const documentNotFound = () => new ApiError(404, 'Document not found', undefined, 'DOCUMENT_NOT_FOUND');
const notLatest = () => new ApiError(409, 'There is already a newer version. Refresh and try again.', undefined, 'NOT_LATEST_VERSION');

// ---- The case or appointment a document belongs to -------------------------------------------------
const APPOINTMENT = { id: true, appointmentCode: true, status: true, completedAt: true, clientId: true, advocateId: true, advocate: { select: { userId: true, verificationStatus: true } } };
const toCase = (c) => ({ ...c, caseId: c.id });
const toAppointment = (a) => ({ ...a, appointmentId: a.id });
const findParent = async (client, { side, userId, caseCode, appointmentCode }) => {
  if (caseCode) return toCase(await cases.find(client, { side, userId, code: caseCode }));
  return toAppointment(await store.find(client, { appointmentCode, ...cases.ownedBy(side, userId) }, APPOINTMENT));
};
const scopeOf = (parent) => (parent.caseId ? { caseId: parent.caseId } : { appointmentId: parent.appointmentId });
const sideOf = (parent, userId) => (parent.clientId === BigInt(userId) ? 'CLIENT' : 'ADVOCATE');

const assertCanAdd = (parent, now) => {
  if (parent.caseId) return caseRules.assertWritable(parent.status);
  const open = parent.status === 'CONFIRMED' || (parent.status === 'COMPLETED' && now - new Date(parent.completedAt) <= AFTER_APPOINTMENT);
  if (!open) throw new ApiError(409, 'Documents can be added while the appointment is confirmed, and for 7 days after it', undefined, 'INVALID_TRANSITION');
  return undefined;
};

// ---- Reading rows with the access condition ----------------------------------------------------------
const visibleTo = (userId) => {
  const me = BigInt(userId);
  const mine = { clientId: me };
  const advocate = { advocate: { userId: me, verificationStatus: 'APPROVED' } };
  const readable = [{ visibility: 'SHARED' }, { uploadedBy: me }];
  return {
    deletedAt: null,
    OR: [
      { visibility: 'SHARED', legalCase: mine },
      { visibility: 'SHARED', appointment: mine },
      { AND: [{ legalCase: advocate }, { OR: readable }] },
      { AND: [{ appointment: advocate }, { OR: readable }] },
    ],
  };
};
const COLUMNS = { id: true, publicId: true, documentGroup: true, versionNo: true, uploadedBy: true, category: true, visibility: true, title: true, mimeType: true, sizeBytes: true, sha256: true, createdAt: true };
const SECRET = { storageKey: true, keyVersion: true, iv: true, authTag: true };
const PARENT = { legalCase: { select: cases.PARTIES }, appointment: { select: APPOINTMENT } };

const findVisible = async (client, { userId, publicId }, select = {}) => {
  const row = await client.legalDocument.findFirst({ where: { publicId, ...visibleTo(userId) }, select: { ...COLUMNS, ...PARENT, ...select } });
  if (!row) throw documentNotFound();
  return { row, parent: row.legalCase ? toCase(row.legalCase) : toAppointment(row.appointment) };
};
const assertOwn = (row, userId) => {
  if (row.uploadedBy !== BigInt(userId)) throw new ApiError(403, 'Only the person who uploaded this document can do this', undefined, 'NOT_DOCUMENT_OWNER');
};

// Never the storage key or the encryption details.
const view = (d, userId) => ({
  id: d.publicId,
  title: d.title,
  category: d.category,
  visibility: d.visibility,
  version: d.versionNo,
  mimeType: d.mimeType,
  sizeBytes: d.sizeBytes,
  sha256: d.sha256,
  uploadedByMe: d.uploadedBy === BigInt(userId),
  createdAt: cases.iso(d.createdAt),
});

const log = (client, { documentId, userId, action, req, now }) =>
  client.legalDocumentAccessLog.create({ data: { documentId, userId: BigInt(userId), action, ipAddress: clientIp(req), createdAt: now } });

// ---- Lists ---------------------------------------------------------------------------------------------
// One entry per document: the newest version and how many versions there are.
const list = async ({ side, userId, caseCode, appointmentCode }, deps = {}) => {
  const { prisma } = store.context(deps);
  const parent = await findParent(prisma, { side, userId, caseCode, appointmentCode });
  const rows = await prisma.legalDocument.findMany({ where: { ...scopeOf(parent), ...visibleTo(userId) }, select: COLUMNS, orderBy: { id: 'desc' } });
  const groups = new Map();
  for (const d of rows) {
    const known = groups.get(d.documentGroup);
    if (known) known.versionCount += 1;
    else groups.set(d.documentGroup, { ...view(d, userId), versionCount: 1 });
  }
  return { items: [...groups.values()] };
};

const versions = async ({ userId, publicId }, deps = {}) => {
  const { prisma } = store.context(deps);
  const { row } = await findVisible(prisma, { userId, publicId });
  const rows = await prisma.legalDocument.findMany({ where: { documentGroup: row.documentGroup, ...visibleTo(userId) }, select: COLUMNS, orderBy: { versionNo: 'desc' } });
  return { items: rows.map((d) => view(d, userId)) };
};

// Who uploaded, opened or deleted this version. Never the IP address of the other person.
const accessLog = async ({ userId, publicId }, deps = {}) => {
  const { prisma } = store.context(deps);
  const { row, parent } = await findVisible(prisma, { userId, publicId });
  const rows = await prisma.legalDocumentAccessLog.findMany({ where: { documentId: row.id }, select: { userId: true, action: true, createdAt: true }, orderBy: { id: 'desc' }, take: MAX_LOG });
  return { items: rows.map((l) => ({ action: l.action, by: l.userId === null ? null : sideOf(parent, l.userId), me: l.userId === BigInt(userId), at: cases.iso(l.createdAt) })) };
};

// ---- Uploading --------------------------------------------------------------------------------------------
// parent: a case or an appointment. previous: the public id of the version that is replaced.
const save = async ({ userId, side, parent, details, previous, body, req }, { prisma, now, settings }, deps) => {
  const file = await files.storeFile(body, { folder: 'legal/files', settings }, deps);
  try {
    return await store.inTransaction(prisma, async (tx) => {
      // The case may have changed while the file was being checked.
      await store.lockParties(tx, { userIds: [parent.clientId, parent.advocate.userId], advocateId: parent.advocateId });
      const current = await findParent(tx, { side, userId, ...(parent.caseId ? { caseCode: parent.caseCode } : { appointmentCode: parent.appointmentCode }) });
      cases.assertApproved(side, current.advocate);
      assertCanAdd(current, now);
      let version = { documentGroup: crypto.randomUUID(), versionNo: 1 };
      let about = details;
      if (previous) {
        const { row } = await findVisible(tx, { userId, publicId: previous });
        const [newest] = await tx.legalDocument.findMany({ where: { documentGroup: row.documentGroup }, select: { versionNo: true }, orderBy: { versionNo: 'desc' }, take: 1 });
        if (newest.versionNo !== row.versionNo) throw notLatest();
        version = { documentGroup: row.documentGroup, versionNo: row.versionNo + 1 };
        about = { title: row.title, category: row.category, visibility: row.visibility };
      }
      const isPrivate = about.visibility === 'PRIVATE';
      const used = await tx.legalDocument.count({ where: { ...scopeOf(current), deletedAt: null, visibility: about.visibility, ...(isPrivate ? { uploadedBy: BigInt(userId) } : {}) } });
      if (used >= MAX_DOCUMENTS) throw new ApiError(409, 'There are too many documents here', { max: MAX_DOCUMENTS }, 'DOCUMENT_LIMIT');
      const row = await tx.legalDocument.create({
        data: { publicId: crypto.randomUUID(), ...scopeOf(current), uploadedBy: BigInt(userId), ...about, ...version, ...file, createdAt: now },
        select: COLUMNS,
      });
      await log(tx, { documentId: row.id, userId, action: 'UPLOAD', req, now });
      if (!isPrivate && current.caseId) {
        await cases.addEvent(tx, current, { eventType: 'DOCUMENT_ADDED', side, userId, now });
        await cases.touch(tx, current, now);
      }
      return { current, document: view(row, userId), isPrivate };
    });
  } catch (err) {
    await removeFiles([file.storageKey], { storage: deps.storage });
    if (err.code === 'P2002') throw notLatest();
    throw err;
  }
};

const tellAdded = ({ current: c, isPrivate }, side, deps) => {
  if (isPrivate) return undefined;
  if (c.caseId) return cases.tellOther('LEGAL_DOCUMENT_ADDED', c, side, deps);
  const to = side === 'CLIENT' ? { userId: c.advocate.userId, side: 'ADVOCATE' } : { userId: c.clientId, side: 'CLIENT' };
  return notification.send('LEGAL_DOCUMENT_ADDED', { ...to, appointmentCode: c.appointmentCode }, deps);
};

const upload = async ({ side, userId, caseCode, appointmentCode, category, title, visibility, body, req }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const settings = await settingsStore.assertUploadsOpen({ ...deps, prisma });
  const parent = await findParent(prisma, { side, userId, caseCode, appointmentCode });
  assertCanAdd(parent, now);
  const saved = await save({ userId, side, parent, details: { category, title, visibility }, body, req }, { prisma, now, settings }, deps);
  await tellAdded(saved, side, { ...deps, prisma });
  return { document: saved.document };
};

const uploadVersion = async ({ userId, publicId, body, req }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const settings = await settingsStore.assertUploadsOpen({ ...deps, prisma });
  const { row, parent } = await findVisible(prisma, { userId, publicId });
  assertOwn(row, userId);
  assertCanAdd(parent, now);
  const side = sideOf(parent, userId);
  const saved = await save({ userId, side, parent, previous: publicId, body, req }, { prisma, now, settings }, deps);
  await tellAdded(saved, side, { ...deps, prisma });
  return { document: saved.document };
};

// ---- Opening (L-33) -------------------------------------------------------------------------------------------
// Works while uploads are switched off, as long as the key is available.
const open = async ({ userId, publicId, req }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const { row } = await findVisible(prisma, { userId, publicId }, SECRET);
  const body = await files.readFile(row, await settingsStore.read(prisma), deps);
  await findVisible(prisma, { userId, publicId }); // not deleted, and access not lost, in the meantime
  await log(prisma, { documentId: row.id, userId, action: 'VIEW', req, now });
  return { body, mimeType: row.mimeType, fileName: `legal-document-${row.publicId.slice(0, 8)}-v${row.versionNo}.${files.EXTENSIONS[row.mimeType]}` };
};

// ---- Deleting (L-34) -------------------------------------------------------------------------------------------
const remove = async ({ userId, publicId, req }, deps = {}) => {
  const { prisma, now } = store.context(deps);
  const { row: seen, parent } = await findVisible(prisma, { userId, publicId });
  assertOwn(seen, userId);
  const side = sideOf(parent, userId);
  return store.inTransaction(prisma, async (tx) => {
    await store.lockParties(tx, { userIds: [parent.clientId, parent.advocate.userId], advocateId: parent.advocateId });
    const { row, parent: current } = await findVisible(tx, { userId, publicId });
    if (current.caseId) caseRules.assertWritable(current.status); // a closed case is read-only
    const all = await tx.legalDocument.findMany({ where: { documentGroup: row.documentGroup, deletedAt: null }, select: { id: true } });
    await tx.legalDocument.updateMany({ where: { id: { in: all.map((d) => d.id) } }, data: { deletedAt: now } });
    for (const { id } of all) await log(tx, { documentId: id, userId, action: 'DELETE', req, now });
    if (row.visibility === 'SHARED' && current.caseId) {
      await cases.addEvent(tx, current, { eventType: 'DOCUMENT_REMOVED', side, userId, now });
      await cases.touch(tx, current, now);
    }
    return { id: publicId, deleted: true };
  });
};

// ---- Clean-up (legalJobs.service.js) ------------------------------------------------------------------------------
// Removes the stored files of deleted documents. A file that cannot be removed is tried again.
const removeDeletedFiles = async (deps = {}) => {
  const { prisma, now } = store.context(deps);
  const storage = deps.storage || getStorage();
  try {
    storage.assertReady();
  } catch {
    return 0; // storage is not configured
  }
  const rows = await prisma.legalDocument.findMany({ where: { fileRemovedAt: null, deletedAt: { lte: now } }, select: { id: true, storageKey: true }, orderBy: { id: 'asc' }, take: 100 });
  let removed = 0;
  for (const { id, storageKey } of rows) {
    try {
      await storage.remove(storageKey);
      await prisma.legalDocument.updateMany({ where: { id }, data: { fileRemovedAt: now } });
      removed += 1;
    } catch (err) {
      console.error(`[legal-jobs] file of document ${id} not removed: ${err.errorCode || err.code || err.name}`);
    }
  }
  return removed;
};

module.exports = { MAX_DOCUMENTS, list, versions, accessLog, upload, uploadVersion, open, remove, removeDeletedFiles };
