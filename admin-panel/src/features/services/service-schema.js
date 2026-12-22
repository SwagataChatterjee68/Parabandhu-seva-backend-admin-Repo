import { z } from "zod";
import { DEFAULT_CURRENCY, PRICING_TYPES, SERVICE_STATUSES } from "@/constants/services";

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MONEY_REGEX = /^\d{1,10}(\.\d{1,2})?$/;

const isValidHttpUrl = (val) => {
  try {
    const u = new URL(val);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
};

const detailListItemSchema = z.object({
  value: z
    .string()
    .trim()
    .min(1, "Item cannot be empty")
    .max(300, "Item must be at most 300 characters"),
});

const additionalChargeItemSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title is required")
    .max(150, "Title must be at most 150 characters"),
  description: z
    .string()
    .trim()
    .max(500, "Description must be at most 500 characters")
    .optional()
    .default(""),
});

export const serviceFormSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters")
      .max(180, "Name must be at most 180 characters"),
    categoryId: z
      .string()
      .trim()
      .refine((v) => {
        const n = Number(v);
        return v !== "" && Number.isInteger(n) && n > 0;
      }, "Please select a service category"),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .refine((v) => v === "" || (v.length >= 2 && v.length <= 200 && SLUG_REGEX.test(v)), {
        message: "Slug must be 2–200 characters using lowercase letters, numbers, and hyphens",
      }),
    description: z
      .string()
      .trim()
      .max(10000, "Description must be at most 10000 characters")
      .optional(),
    includedServices: z
      .array(detailListItemSchema)
      .max(50, "At most 50 included services allowed")
      .default([]),
    excludedServices: z
      .array(detailListItemSchema)
      .max(50, "At most 50 excluded services allowed")
      .default([]),
    additionalCharges: z
      .array(additionalChargeItemSchema)
      .max(50, "At most 50 additional charges allowed")
      .default([]),
    termsAndConditions: z
      .string()
      .trim()
      .max(10000, "Terms & Conditions must be at most 10000 characters")
      .optional()
      .default(""),
    serviceInstructions: z
      .string()
      .trim()
      .max(10000, "Service Instructions must be at most 10000 characters")
      .optional()
      .default(""),
    imageUrl: z
      .string()
      .trim()
      .max(500, "Image URL must be at most 500 characters")
      .refine((v) => v === "" || isValidHttpUrl(v), "Image URL must be a valid http(s) URL")
      .optional(),
    pricingType: z.enum(PRICING_TYPES).default("QUOTE"),
    price: z.string().trim().optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code (e.g. INR)")
      .default(DEFAULT_CURRENCY),
    status: z.enum(SERVICE_STATUSES).default("ACTIVE"),
  })
  .superRefine((data, ctx) => {
    const rawPrice = (data.price ?? "").trim();
    if (data.pricingType === "FREE") {
      if (rawPrice !== "") {
        ctx.addIssue({ code: "custom", path: ["price"], message: "FREE services cannot specify a price" });
      }
      return;
    }
    if ((data.pricingType === "FIXED" || data.pricingType === "HOURLY") && rawPrice === "") {
      ctx.addIssue({
        code: "custom",
        path: ["price"],
        message: `Price is required for ${data.pricingType} services`,
      });
      return;
    }
    if (rawPrice !== "" && (!MONEY_REGEX.test(rawPrice) || Number(rawPrice) < 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["price"],
        message: "Price must be a non-negative amount (e.g. 499 or 499.50)",
      });
    }
  });

export function toServicePayload(values, { isEdit = false } = {}) {
  const payload = {
    name: values.name.trim(),
    categoryId: Number(values.categoryId),
    description: values.description && values.description.trim() ? values.description.trim() : null,
    includedServices: (values.includedServices ?? []).map((item) => item.value.trim()),
    excludedServices: (values.excludedServices ?? []).map((item) => item.value.trim()),
    additionalCharges: (values.additionalCharges ?? []).map((item) => ({
      title: item.title.trim(),
      description: item.description && item.description.trim() ? item.description.trim() : null,
    })),
    termsAndConditions:
      values.termsAndConditions && values.termsAndConditions.trim() ? values.termsAndConditions.trim() : null,
    serviceInstructions:
      values.serviceInstructions && values.serviceInstructions.trim() ? values.serviceInstructions.trim() : null,
    imageUrl: values.imageUrl && values.imageUrl.trim() ? values.imageUrl.trim() : null,
    pricingType: values.pricingType,
    currency: values.currency.trim().toUpperCase(),
    status: values.status,
  };
  if (values.slug && values.slug.trim() !== "") {
    payload.slug = values.slug.trim().toLowerCase();
  }
  const rawPrice = (values.price ?? "").trim();
  if (values.pricingType === "FREE") {
    if (isEdit) payload.price = null;
  } else if (rawPrice !== "") {
    payload.price = Number(rawPrice).toFixed(2);
  } else if (isEdit) {
    payload.price = null;
  }
  return payload;
}

