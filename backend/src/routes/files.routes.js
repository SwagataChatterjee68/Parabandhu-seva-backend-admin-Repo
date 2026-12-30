// /api/files - pictures and notice PDFs, read from the private bucket. No login: image
// widgets, <img> and a browser cannot send a token, and every address holds a random id.
// Mounted in app.js with its own limit. ONLY the folders below can be reached: provider
// documents have no route here.
const { pipeline } = require('stream');
const express = require('express');
const uploads = require('../services/upload.service');
const { validate } = require('../middleware/validate');
const { z, publicId } = require('../validators/common');

const router = express.Router();
const TYPES = { jpg: 'image/jpeg', pdf: 'application/pdf' };

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store'); // errors; a file replaces it below
  next();
});

const send = (extension, open) => async (req, res) => {
  const { stream, length } = await open(req.validated.params);
  res.set({
    'Content-Type': TYPES[extension],
    // A new file has a new address. "private": phones keep it for a week, shared caches
    // never do, so a deleted file does not stay on a server in between.
    'Cache-Control': 'private, max-age=604800',
    'Cross-Origin-Resource-Policy': 'cross-origin', // shown in the admin panel
  });
  if (extension === 'pdf') {
    res.set('Content-Disposition', 'inline; filename="notice.pdf"');
    // The API's strict policy (default-src 'none') can stop a browser's own PDF viewer.
    res.set('Content-Security-Policy', "frame-ancestors 'none'");
  }
  if (Number.isFinite(length)) res.set('Content-Length', String(length));
  // On a broken download the connection is closed; the headers are already sent.
  pipeline(stream, res, (err) => {
    if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(`[storage] file download failed: ${err.name}`);
  });
};

router.get('/avatars/:userPublicId/:fileId.jpg', validate({ params: z.strictObject({ userPublicId: publicId, fileId: publicId }) }), send('jpg', uploads.openAvatar));

const params = z.strictObject({ fileId: publicId });
for (const [folder, extension] of [
  ['service-images', 'jpg'],
  ['notice-files', 'jpg'],
  ['notice-files', 'pdf'],
]) {
  router.get(`/${folder}/:fileId.${extension}`, validate({ params }), send(extension, ({ fileId }) => uploads.openPublicFile({ folder, fileId, extension })));
}

module.exports = router;
