import { z } from "zod";

/**
 * Form rules for the booking cancellation cutoff. They mirror the backend
 * (backend/src/validators/adminServiceBooking.validators.js), which validates again on save.
 */
export const CUTOFF_MIN = 0;
export const CUTOFF_MAX = 10080; // 7 days
export const DEFAULT_CUTOFF = 60;

export const bookingSettingsFormSchema = z.object({
  cancelCutoffMinutes: z
    .string()
    .trim()
    .min(1, "Enter the number of minutes")
    .regex(/^\d+$/, "Enter a whole number of minutes")
    .refine((v) => Number(v) >= CUTOFF_MIN, `Must be at least ${CUTOFF_MIN}`)
    .refine((v) => Number(v) <= CUTOFF_MAX, `Must be at most ${CUTOFF_MAX} minutes (7 days)`),
});

export const toFormValues = (settings) => ({ cancelCutoffMinutes: String(settings?.cancelCutoffMinutes ?? DEFAULT_CUTOFF) });

/** 0 -> "at the start time", 60 -> "1 hour", 90 -> "1 hour 30 minutes", 1440 -> "1 day". */
export function describeMinutes(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return "";
  if (n === 0) return "0 minutes";
  const days = Math.floor(n / 1440);
  const hours = Math.floor((n % 1440) / 60);
  const minutes = n % 60;
  const part = (count, unit) => (count ? `${count} ${unit}${count === 1 ? "" : "s"}` : null);
  return [part(days, "day"), part(hours, "hour"), part(minutes, "minute")].filter(Boolean).join(" ");
}

/** The rule in words, e.g. "until 1 hour before the scheduled time". */
export function cutoffRule(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return "";
  return n === 0 ? "until the scheduled start time" : `until ${describeMinutes(n)} before the scheduled time`;
}
