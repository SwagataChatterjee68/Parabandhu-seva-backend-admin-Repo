import { z } from "zod";

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const categoryFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(120, "Name must be at most 120 characters"),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => v === "" || (v.length >= 2 && v.length <= 140 && SLUG_REGEX.test(v)), {
      message: "Slug must be 2–140 characters using lowercase letters, numbers, and hyphens",
    }),
  parentId: z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((v) => {
      if (v === undefined || v === null || String(v).trim() === "") return null;
      const n = Number(v);
      return Number.isInteger(n) && n > 0 ? n : NaN;
    })
    .refine((v) => v === null || !Number.isNaN(v), "Invalid parent category"),
  description: z
    .string()
    .trim()
    .max(2000, "Description must be at most 2000 characters")
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  icon: z.string().optional(),
  sortOrder: z.coerce
    .number({ invalid_type_error: "Sort order must be a number" })
    .int("Sort order must be a whole number")
    .min(0, "Sort order cannot be negative")
    .max(100000, "Sort order is too large")
    .default(0),
  isActive: z.boolean().default(true),
});

export function toCategoryPayload(values) {
  const payload = {
    name: values.name,
    parentId: values.parentId ?? null,
    description: values.description ?? null,
    icon: values.icon || null,
    sortOrder: values.sortOrder ?? 0,
    isActive: Boolean(values.isActive),
  };
  if (values.slug && values.slug.trim() !== "") {
    payload.slug = values.slug.trim();
  }
  return payload;
}

