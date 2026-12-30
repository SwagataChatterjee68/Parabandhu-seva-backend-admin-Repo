// Reading, saving and deleting files in the storage bucket, with safe error messages.
// Needs no other service, so any service can use it (upload.service.js needs several).
const ApiError = require('../utils/ApiError');
const { getStorage } = require('../config/storage');

const putFile = async (storage, file) => {
  try {
    await storage.put({ contentType: 'image/jpeg', ...file });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error(`[storage] upload failed: ${err.name}`);
    throw new ApiError(502, 'The file could not be saved. Please try again.', undefined, 'STORAGE_FAILED');
  }
};

// Best effort: the database no longer points to these files.
const removeFiles = async (keys, deps = {}) => {
  for (const key of keys.filter(Boolean)) {
    try {
      await (deps.storage || getStorage()).remove(key);
    } catch (err) {
      console.error(`[storage] file not deleted, remove it by hand: ${key} (${err.errorCode || err.name})`);
    }
  }
};

const openFile = async (key, deps = {}) => {
  try {
    return await (deps.storage || getStorage()).open(key);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) throw new ApiError(404, 'File not found', undefined, 'FILE_NOT_FOUND');
    console.error(`[storage] file not read: ${err.name}`);
    throw new ApiError(502, 'The file could not be loaded. Please try again.', undefined, 'STORAGE_FAILED');
  }
};

// Folders whose files an admin uploads and can replace.
const PUBLIC_KEY = /^(service-images|notice-files)\/[0-9a-f-]{36}\.(jpg|pdf)$/;

// After an address was replaced or its row deleted. Only a file of ours that no other row
// uses (countUses); a failure never undoes the admin's change.
const removeUnusedFile = async (url, countUses, deps = {}) => {
  try {
    const key = (deps.storage || getStorage()).keyOf(url);
    if (key && PUBLIC_KEY.test(key) && (await countUses(url)) === 0) await removeFiles([key], deps);
  } catch (err) {
    console.error(`[storage] old file not checked: ${err.name}`);
  }
};

module.exports = { putFile, openFile, removeFiles, removeUnusedFile };
