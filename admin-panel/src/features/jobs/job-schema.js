import { z } from "zod";
import { JOB_TYPES, SALARY_PERIODS, WORKPLACE_TYPES } from "@/constants/jobs";
import { isPastDate } from "./job-filters";

// Client-side checks mirror backend/src/validators/adminJob.validators.js. The backend
// stays the source of truth: its field errors are shown on the form too.
const MONEY_REGEX = /^\d{1,10}(\.\d{1,2})?$/;
const PHONE_REGEX = /^(?:\+?91[\s-]?)?[6-9]\d{9}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PIN_REGEX = /^[1-9]\d{5}$/;

const text = (max, label) => z.string().trim().max(max, `${label} must be at most ${max} characters`);
const wholeNumber = (v) => /^\d+$/.test(v);

export const EMPTY_JOB_VALUES = {
  title: "",
  categoryId: "",
  description: "",
  companyName: "",
  contactName: "",
  contactPhone: "",
  contactEmail: "",
  jobType: "FULL_TIME",
  workplaceType: "ONSITE",
  vacancies: "1",
  minExperienceYears: "",
  salaryMin: "",
  salaryMax: "",
  salaryPeriod: "MONTHLY",
  address: "",
  locality: "",
  city: "",
  state: "",
  pincode: "",
  applicationDeadline: "",
};

const jobFields = z.object({
    title: z.string().trim().min(3, "Job title must be at least 3 characters").max(180, "Job title is too long"),
    categoryId: z.string().refine((v) => /^\d+$/.test(v) && Number(v) > 0, "Choose a job category"),
    description: z
      .string()
      .trim()
      .min(10, "Describe the job in at least 10 characters")
      .max(10000, "Description is too long"),
    companyName: z.string().trim().min(2, "Company or employer name is required").max(180, "Company name is too long"),
    contactName: text(120, "Contact name"),
    contactPhone: z
      .string()
      .trim()
      .refine((v) => v === "" || PHONE_REGEX.test(v.replace(/\s+/g, "")), "Enter a valid mobile number, e.g. 9876543210"),
    contactEmail: z
      .string()
      .trim()
      .max(191, "Email is too long")
      .refine((v) => v === "" || EMAIL_REGEX.test(v), "Enter a valid email address"),
    jobType: z.enum(JOB_TYPES, { error: "Choose a job type" }),
    workplaceType: z.enum(WORKPLACE_TYPES),
    vacancies: z
      .string()
      .trim()
      .refine((v) => wholeNumber(v) && Number(v) >= 1 && Number(v) <= 10000, "Vacancies must be a whole number from 1 to 10000"),
    minExperienceYears: z
      .string()
      .trim()
      .refine((v) => v === "" || (wholeNumber(v) && Number(v) <= 50), "Experience must be 0 to 50 years"),
    salaryMin: z.string().trim().refine((v) => v === "" || MONEY_REGEX.test(v), "Enter an amount like 12000 or 450.50"),
    salaryMax: z.string().trim().refine((v) => v === "" || MONEY_REGEX.test(v), "Enter an amount like 12000 or 450.50"),
    salaryPeriod: z.enum(SALARY_PERIODS),
    address: text(255, "Address"),
    locality: text(120, "Locality"),
    city: text(100, "City"),
    state: text(100, "State"),
    pincode: z.string().trim().refine((v) => v === "" || PIN_REGEX.test(v), "PIN code must be 6 digits"),
    applicationDeadline: z.string(),
  });

/**
 * @param {{ requireContact?: boolean }} [options] admin-posted jobs need a phone or an
 *   email; employer-posted jobs are contacted through the employer's account.
 */
export const makeJobFormSchema = ({ requireContact = true } = {}) =>
  jobFields.superRefine((v, ctx) => {
    if (requireContact && !v.contactPhone && !v.contactEmail) {
      ctx.addIssue({ code: "custom", path: ["contactPhone"], message: "Give a contact phone number or email" });
    }
    if (v.salaryMin && v.salaryMax && Number(v.salaryMax) < Number(v.salaryMin)) {
      ctx.addIssue({ code: "custom", path: ["salaryMax"], message: "Maximum salary cannot be less than minimum salary" });
    }
  });

export const jobFormSchema = makeJobFormSchema();

/**
 * The deadline rule depends on the job: a new job (or one whose deadline is being
 * changed) cannot get a date in the past. An unchanged old deadline is left alone.
 */
export function deadlineError(value, initialValue = "") {
  if (!value || value === initialValue) return null;
  return isPastDate(value) ? "The application deadline cannot be in the past" : null;
}

const orNull = (v) => (v === "" ? null : v);

/** Form values -> API body. Empty optional fields are sent as null so edits can clear them. */
export function toJobPayload(values) {
  return {
    title: values.title.trim(),
    categoryId: Number(values.categoryId),
    description: values.description.trim(),
    companyName: values.companyName.trim(),
    contactName: orNull(values.contactName.trim()),
    contactPhone: orNull(values.contactPhone.trim()),
    contactEmail: orNull(values.contactEmail.trim()),
    jobType: values.jobType,
    workplaceType: values.workplaceType,
    vacancies: Number(values.vacancies),
    minExperienceYears: values.minExperienceYears === "" ? null : Number(values.minExperienceYears),
    salaryMin: orNull(values.salaryMin.trim()),
    salaryMax: orNull(values.salaryMax.trim()),
    salaryPeriod: values.salaryPeriod,
    address: orNull(values.address.trim()),
    locality: orNull(values.locality.trim()),
    city: orNull(values.city.trim()),
    state: orNull(values.state.trim()),
    pincode: orNull(values.pincode.trim()),
    applicationDeadline: orNull(values.applicationDeadline),
  };
}

/** A job from the API -> form values. */
export function toJobFormValues(job) {
  const s = (v) => (v === null || v === undefined ? "" : String(v));
  const money = (v) => (v === null || v === undefined ? "" : String(Number(v)));
  return {
    title: s(job.title),
    categoryId: s(job.category?.id),
    description: s(job.description),
    companyName: s(job.companyName),
    contactName: s(job.contactName),
    contactPhone: s(job.contactPhone),
    contactEmail: s(job.contactEmail),
    jobType: job.jobType || "FULL_TIME",
    workplaceType: job.workplaceType || "ONSITE",
    vacancies: s(job.vacancies ?? 1),
    minExperienceYears: s(job.minExperienceYears),
    salaryMin: money(job.salaryMin),
    salaryMax: money(job.salaryMax),
    salaryPeriod: job.salaryPeriod || "MONTHLY",
    address: s(job.address),
    locality: s(job.locality),
    city: s(job.city),
    state: s(job.state),
    pincode: s(job.pincode),
    applicationDeadline: s(job.applicationDeadline),
  };
}

/** Only the fields that changed (PATCH body). */
export function changedFields(payload, initialPayload) {
  const out = {};
  for (const [key, value] of Object.entries(payload)) {
    if (value !== initialPayload[key]) out[key] = value;
  }
  return out;
}
