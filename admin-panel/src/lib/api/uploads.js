/**
 * Files chosen in the admin panel. The request body is the file itself.
 *
 *   POST /api/admin/uploads/service-image   services.approve   -> { url }
 *   POST /api/admin/uploads/notice-file     jobs.manage        -> { url }
 */
import { isFile } from "@/lib/upload-files";
import { apiRequest } from "./client";

// When saving fails after the upload, the next try uses the uploaded file again.
const uploaded = new WeakMap();

/** A File is uploaded and becomes its address; an address or null stays as it is. */
const uploader = (path) => async (value) => {
  if (!isFile(value)) return value;
  if (!uploaded.has(value)) uploaded.set(value, (await apiRequest(path, { auth: true, method: "POST", body: value })).url);
  return uploaded.get(value);
};

export const uploadServiceImage = uploader("/admin/uploads/service-image");
export const uploadNoticeFile = uploader("/admin/uploads/notice-file");
