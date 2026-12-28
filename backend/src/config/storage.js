// File storage: a DigitalOcean Space (or any S3-compatible bucket).
//
// Configuration (backend/.env or the hosting platform, see .env.example):
//   SPACES_ENDPOINT   https://<region>.digitaloceanspaces.com
//   SPACES_BUCKET, SPACES_KEY, SPACES_SECRET
//   SPACES_PUBLIC_URL optional, e.g. the CDN address; default https://<bucket>.<endpoint host>
//
// Created on first use. Without configuration only uploads stop (503 UPLOADS_NOT_CONFIGURED).
// Every file is PRIVATE unless put with isPublic. Keys and secrets are never logged.
const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const config = require('./env');
const ApiError = require('../utils/ApiError');

const createStorage = (s = config.storage) => {
  const ready = Boolean(s.endpoint && s.bucket && s.key && s.secret);
  let client = null;
  const bucket = () => {
    if (!ready) throw new ApiError(503, 'File upload is not available yet', undefined, 'UPLOADS_NOT_CONFIGURED');
    client ??= new S3Client({
      endpoint: s.endpoint,
      region: 'us-east-1', // Spaces takes the region from the endpoint
      credentials: { accessKeyId: s.key, secretAccessKey: s.secret },
      forcePathStyle: Boolean(s.forcePathStyle),
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 2,
      requestHandler: { connectionTimeout: 5000, requestTimeout: 20000, throwOnRequestTimeout: true },
    });
    return client;
  };
  const publicBase = () => (s.publicUrl || (ready ? s.endpoint.replace('://', `://${s.bucket}.`) : '')).replace(/\/+$/, '');
  return {
    assertReady: () => void bucket(),
    put: ({ key, body, contentType, isPublic = false }) =>
      bucket().send(
        new PutObjectCommand({
          Bucket: s.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          ACL: isPublic ? 'public-read' : 'private',
          CacheControl: isPublic ? 'public, max-age=31536000, immutable' : 'private, no-store',
        })
      ),
    remove: (key) => bucket().send(new DeleteObjectCommand({ Bucket: s.bucket, Key: key })),
    signedUrl: (key, seconds) => getSignedUrl(bucket(), new GetObjectCommand({ Bucket: s.bucket, Key: key }), { expiresIn: seconds }),
    publicUrl: (key) => `${publicBase()}/${key}`,
    // The key behind one of our public addresses, else null (e.g. a Google profile photo).
    keyOf: (url) => (publicBase() && String(url || '').startsWith(`${publicBase()}/`) ? url.slice(publicBase().length + 1) : null),
  };
};

let shared = null;
module.exports = { createStorage, getStorage: () => (shared ??= createStorage()) };
