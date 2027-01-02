// Files of the Legal module (design sections 9.2 to 9.4), shared by the advocate's
// verification documents and the documents of cases and appointments.
//
//   storing   file type -> malware scan -> encryption -> private storage
//   reading   private storage -> decryption -> hash check
//
// A file is kept byte for byte and is never stored unencrypted or unscanned. The caller first
// checks the switch and the access, and removes the stored file when its row cannot be saved.
const crypto = require('crypto');
const ApiError = require('../../utils/ApiError');
const { getStorage } = require('../../config/storage');
const { putFile, openFile } = require('../fileStore.service');
const legalCrypto = require('./legalCrypto');
const { getScanner } = require('./malwareScan');

const MAX_BYTES = 10 * 1024 * 1024;
const EXTENSIONS = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// By content; the name and the Content-Type sent by the app are not trusted.
const detectType = (b) => {
  if (!Buffer.isBuffer(b) || b.length < 12) return null;
  if (b.toString('latin1', 0, 5) === '%PDF-' && b.subarray(-2048).includes('%%EOF')) return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(PNG)) return 'image/png';
  return null;
};

// Returns the columns that describe the stored file.
const storeFile = async (body, { folder, settings }, deps = {}) => {
  const mimeType = detectType(body);
  if (!mimeType) throw new ApiError(400, 'Send a valid PDF, JPEG or PNG file as the request body', undefined, 'INVALID_FILE');
  if (body.length > MAX_BYTES) throw new ApiError(413, 'The file is too large (max 10 MB)', undefined, 'PAYLOAD_TOO_LARGE');
  const { engine, scannedAt } = await (deps.scanner || getScanner()).scan(body, { mimeType });
  const { body: encrypted, keyVersion, iv, authTag } = legalCrypto.encrypt(body, settings.documentKeyFingerprints, deps);
  const storageKey = `${folder}/${crypto.randomUUID()}`;
  await putFile(deps.storage || getStorage(), { key: storageKey, body: encrypted, contentType: 'application/octet-stream' });
  return { storageKey, mimeType, sizeBytes: body.length, sha256: legalCrypto.sha256(body), keyVersion, iv, authTag, scannedAt, scanEngine: engine };
};

const readAll = async (stream, limit) => {
  const parts = [];
  let size = 0;
  for await (const part of stream) {
    size += part.length;
    if (size > limit) break; // longer than what was stored: refused below
    parts.push(part);
  }
  return Buffer.concat(parts);
};

// The original file, or an error: a file that was changed in storage is never returned.
const readFile = async (row, settings, deps = {}) => {
  const { stream } = await openFile(row.storageKey, { storage: deps.storage });
  try {
    const stored = await readAll(stream, row.sizeBytes + 1);
    const body = legalCrypto.decrypt({ body: stored, keyVersion: row.keyVersion, iv: row.iv, authTag: row.authTag }, settings.documentKeyFingerprints, deps);
    if (legalCrypto.sha256(body) !== row.sha256) throw new Error('hash');
    return body;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error(`[legal] document ${row.publicId} could not be read or was changed in storage`);
    throw new ApiError(502, 'The file could not be opened', undefined, 'DOCUMENT_UNREADABLE');
  }
};

module.exports = { MAX_BYTES, EXTENSIONS, detectType, storeFile, readFile };
