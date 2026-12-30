// File storage: ONE PRIVATE Cloudflare R2 bucket (S3-compatible).
//
// Configuration (backend/.env or the hosting platform, see .env.example):
//   R2_ENDPOINT   https://<account-id>.r2.cloudflarestorage.com
//   R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
//   PUBLIC_API_URL  this API's own address: profile photos are shown through /api/files
//
// R2 has no per-file access setting: a bucket is public or private as a whole. This one also
// holds the providers' ID documents, so it must never get a custom domain or r2.dev address.
//   * profile photos (avatars/): read by this API, GET /api/files/avatars/...
//   * provider documents: only through signedUrl (short links for admins)
//
// Created on first use. Without configuration only uploads stop (503 UPLOADS_NOT_CONFIGURED).
// Keys and secrets are never logged.
const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const config = require('./env');
const ApiError = require('../utils/ApiError');

const parse = (address) => {
  try {
    const url = new URL(address);
    return ['http:', 'https:'].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
};

// Where photos are shown, or '' when the setting cannot work.
const filesAddress = ({ publicApiUrl, requirePublicHttps }) => {
  const url = parse(publicApiUrl);
  if (!url) return '';
  if (requirePublicHttps && (url.protocol !== 'https:' || /^(localhost|127\.|\[::1\])/.test(url.hostname))) return '';
  return `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/api$/, '')}/api/files`;
};

const createStorage = (s = config.storage) => {
  // Only the origin: the dashboard also shows the address with the bucket name behind it.
  const endpoint = parse(s.endpoint)?.origin;
  const ready = Boolean(endpoint && s.bucket && s.key && s.secret);
  const base = filesAddress(s);
  const notConfigured = () => new ApiError(503, 'File upload is not available yet', undefined, 'UPLOADS_NOT_CONFIGURED');
  let client = null;
  const bucket = () => {
    if (!ready) throw notConfigured();
    client ??= new S3Client({
      endpoint,
      region: 'auto',
      credentials: { accessKeyId: s.key, secretAccessKey: s.secret },
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 2,
      requestHandler: { connectionTimeout: 5000, requestTimeout: 20000, throwOnRequestTimeout: true },
    });
    return client;
  };
  return {
    // withAddress: the file will be shown through /api/files, so PUBLIC_API_URL must work too.
    assertReady: ({ withAddress = false } = {}) => {
      bucket();
      if (withAddress && !base) throw notConfigured();
    },
    put: ({ key, body, contentType }) =>
      bucket().send(new PutObjectCommand({ Bucket: s.bucket, Key: key, Body: body, ContentType: contentType, CacheControl: 'private, no-store' })),
    open: async (key) => {
      const file = await bucket().send(new GetObjectCommand({ Bucket: s.bucket, Key: key }));
      return { stream: file.Body, length: file.ContentLength };
    },
    remove: (key) => bucket().send(new DeleteObjectCommand({ Bucket: s.bucket, Key: key })),
    signedUrl: (key, seconds) => getSignedUrl(bucket(), new GetObjectCommand({ Bucket: s.bucket, Key: key }), { expiresIn: seconds }),
    publicUrl: (key) => `${base}/${key}`,
    // The key behind one of our addresses, else null (e.g. a Google profile photo).
    keyOf: (url) => (base && String(url || '').startsWith(`${base}/`) ? url.slice(base.length + 1) : null),
  };
};

let shared = null;
module.exports = { createStorage, getStorage: () => (shared ??= createStorage()) };
