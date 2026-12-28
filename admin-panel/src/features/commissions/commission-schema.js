import { z } from "zod";

/** Mirrors backend/src/validators/commission.validators.js, which validates again on save. */
export const PERCENT_MAX = 50;

export const commissionFormSchema = z.object({
  commissionPercent: z
    .string()
    .trim()
    .min(1, "Enter the commission percentage")
    .regex(/^\d+(\.\d{1,2})?$/, "Enter a number with at most 2 decimals, e.g. 10 or 12.5")
    .refine((v) => Number(v) <= PERCENT_MAX, `Must be at most ${PERCENT_MAX}%`),
});

/** "10.00" -> "10", "12.50" -> "12.5", null -> "". */
export const percentText = (value) => (value === null || value === undefined ? "" : String(Number(value)));

/** What a 1,000 rupee job means at this rate, or "" while the input is not valid. */
export function exampleText(value) {
  const parsed = commissionFormSchema.safeParse({ commissionPercent: String(value ?? "") });
  if (!parsed.success) return "";
  const share = Number(parsed.data.commissionPercent) * 10;
  const rupees = (n) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return `On a ${rupees(1000)} job: platform ${rupees(share)}, provider ${rupees(1000 - share)}.`;
}
