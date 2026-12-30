import { z } from "zod";

const MAX_BYTES = 15 * 1024 * 1024; // same limit as the backend
const IMAGES = ["image/jpeg", "image/png", "image/webp"];

/** What a file field takes. "document" = the PDF or photo of a notice. */
export const UPLOAD_KINDS = {
  image: { types: IMAGES, hint: "JPG, PNG or WebP, up to 15 MB.", wrongType: "Choose a JPG, PNG or WebP photo." },
  document: { types: ["application/pdf", ...IMAGES], hint: "PDF, JPG, PNG or WebP, up to 15 MB.", wrongType: "Choose a PDF, or a JPG, PNG or WebP photo." },
};

/** @returns {string} why the file cannot be used, or "" */
export function fileProblem(file, kind) {
  if (!UPLOAD_KINDS[kind].types.includes(file.type)) return UPLOAD_KINDS[kind].wrongType;
  if (file.size > MAX_BYTES) return "The file is too large (maximum 15 MB).";
  return "";
}

export const isFile = (value) => typeof File !== "undefined" && value instanceof File;

/** Form value of a file field: "" (none), the saved address, or a newly chosen File. */
export const fileOrAddress = z.custom((v) => typeof v === "string" || isFile(v), "Choose the file again");
