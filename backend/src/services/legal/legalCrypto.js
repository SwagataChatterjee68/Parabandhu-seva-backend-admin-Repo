// Encryption of Legal Services files (design section 9.2 and 9.7): AES-256-GCM on the server,
// before a file is stored.
//
//   LEGAL_DOCUMENT_KEYS=1:<base64 of 32 random bytes>[,2:<base64>]
//
// * The highest version encrypts new files; older versions only open older files.
// * A fingerprint (first 16 hex characters of the key's SHA-256) names a key without
//   revealing it. The Super Admin records the fingerprints in the legal settings. A loaded
//   key whose fingerprint is not recorded, or differs, is never used.
// * One invalid entry makes the whole setting unusable, so a typing mistake can never lead
//   to files encrypted with an unexpected key.
// * Keys are never logged, returned or stored in the database.
const crypto = require('crypto');
const config = require('../../config/env');
const ApiError = require('../../utils/ApiError');

const ALGORITHM = 'aes-256-gcm';
const MAX_VERSION = 65535; // advocate_documents.key_version is SMALLINT UNSIGNED

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const fingerprintOf = (key) => sha256(key).slice(0, 16);

// Map version -> { key, fingerprint }; empty when the setting is missing or invalid.
const parseKeys = (text) => {
  const keys = new Map();
  for (const entry of String(text || '').split(',').map((e) => e.trim()).filter(Boolean)) {
    const match = /^([1-9]\d{0,4}):([A-Za-z0-9+/]{43}=)$/.exec(entry);
    const version = match ? Number(match[1]) : 0;
    const key = match ? Buffer.from(match[2], 'base64') : null;
    if (!match || version > MAX_VERSION || keys.has(version) || key.length !== 32) return new Map();
    keys.set(version, { key, fingerprint: fingerprintOf(key) });
  }
  return keys;
};

const loadKeys = (deps = {}) => parseKeys(deps.documentKeys ?? config.legal.documentKeys);

// For the settings page: versions and fingerprints only.
const describeKeys = (deps = {}) =>
  [...loadKeys(deps)].sort((a, b) => a[0] - b[0]).map(([version, { fingerprint }]) => ({ version, fingerprint }));

const notConfigured = () => new ApiError(503, 'Document storage is not available yet', undefined, 'UPLOADS_NOT_CONFIGURED');

// recorded: [{ version, fingerprint }] from the legal settings.
const checkedKey = (version, recorded, deps) => {
  const loaded = loadKeys(deps).get(version);
  const expected = (recorded || []).find((r) => r.version === version);
  if (!loaded || !expected || expected.fingerprint !== loaded.fingerprint) throw notConfigured();
  return loaded.key;
};

const activeVersion = (deps = {}) => Math.max(0, ...loadKeys(deps).keys());

// Throws 503 unless new files can be encrypted with a recorded key.
const assertReady = (recorded, deps = {}) => void checkedKey(activeVersion(deps), recorded, deps);

const encrypt = (plain, recorded, deps = {}) => {
  const keyVersion = activeVersion(deps);
  const key = checkedKey(keyVersion, recorded, deps);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { body, keyVersion, iv, authTag: cipher.getAuthTag() };
};

// Throws a plain Error when the file, iv or tag was changed.
const decrypt = ({ body, keyVersion, iv, authTag }, recorded, deps = {}) => {
  const decipher = crypto.createDecipheriv(ALGORITHM, checkedKey(keyVersion, recorded, deps), Buffer.from(iv), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(authTag));
  return Buffer.concat([decipher.update(body), decipher.final()]);
};

module.exports = { sha256, fingerprintOf, parseKeys, describeKeys, activeVersion, assertReady, encrypt, decrypt };
