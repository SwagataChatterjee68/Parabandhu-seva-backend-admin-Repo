import { z } from "zod";

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Job categories are flat (no parent), unlike service categories. */
export const jobCategoryFormSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120, "Name must be at most 120 characters"),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => v === "" || (v.length >= 2 && v.length <= 140 && SLUG_REGEX.test(v)), {
      message: "Slug must be 2–140 characters using lowercase letters, numbers, and hyphens",
    }),
  description: z.string().trim().max(2000, "Description must be at most 2000 characters"),
  icon: z.string(),
  sortOrder: z
    .string()
    .trim()
    .refine((v) => /^\d+$/.test(v) && Number(v) <= 100000, "Sort order must be a whole number from 0 to 100000"),
  isActive: z.boolean(),
});

export const EMPTY_JOB_CATEGORY_VALUES = { name: "", slug: "", description: "", icon: "", sortOrder: "0", isActive: true };

export function toJobCategoryFormValues(category) {
  return {
    name: category.name ?? "",
    slug: category.slug ?? "",
    description: category.description ?? "",
    icon: category.icon ?? "",
    sortOrder: String(category.sortOrder ?? 0),
    isActive: Boolean(category.isActive),
  };
}

export function toJobCategoryPayload(values) {
  const payload = {
    name: values.name.trim(),
    description: values.description.trim() || null,
    icon: values.icon || null,
    sortOrder: Number(values.sortOrder),
    isActive: Boolean(values.isActive),
  };
  if (values.slug.trim()) payload.slug = values.slug.trim().toLowerCase();
  return payload;
}
