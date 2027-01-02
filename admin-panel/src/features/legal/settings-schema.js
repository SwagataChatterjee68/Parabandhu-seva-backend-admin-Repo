import { z } from "zod";

/** Topics of the written legal opinion (docs/legal-services, section 15). */
export const TOPICS = {
  C1: "Listing advocates on the platform",
  C2: "Which facts a profile may show",
  C3: "No commission or paid plans",
  C4: "Social media and app marketing",
  C5: "Disclaimer and terms",
  C6: "Client confidentiality",
  C7: "Data protection (DPDP Act)",
  C8: "Data breach",
  C9: "People under 18",
  C10: "Other people in case files",
  C11: "Retention",
  C12: "Storage outside India",
  C13: "Aadhaar as identity proof",
  C14: "Verifying advocates",
  C15: "Who may practise law",
  C16: "Grievance officer",
  C17: "Platform liability",
  C18: "Evidence",
  C19: "Accepting a case in the app",
  C20: "Tax",
};
/** Needed before the search or booking can open. */
export const REQUIRED_TOPICS = ["C1", "C2", "C3", "C5"];
export const OUTCOMES = { ALLOWED: "Allowed", ALLOWED_WITH_CONDITIONS: "Allowed with conditions", NOT_ALLOWED: "Not allowed", UNCLEAR: "Unclear" };
export const FEATURES = { DIRECTORY: "Advocate search", BOOKING: "Appointment booking" };
export const REQUIREMENTS = { REQUIRED: "Required", OPTIONAL: "Optional", OFF: "Not asked" };

const text = (min, max) => z.string().trim().min(min, `At least ${min} characters`).max(max, `At most ${max} characters`);
const whole = (min, max) => z.string().trim().refine((v) => /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max, `A whole number from ${min} to ${max}`);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");

const opinionSchema = z.object({
  lawyerName: text(2, 150),
  lawyerEnrolmentNo: text(2, 120),
  opinionDate: isoDate,
  documentReference: text(2, 255),
  outcome: z.string().refine((v) => v in OUTCOMES, "Choose the outcome"),
  features: z.array(z.string()),
  topics: z.array(z.string()),
  conditions: text(2, 2000),
  approvedBy: text(2, 150),
});
const EMPTY_OPINION = { lawyerName: "", lawyerEnrolmentNo: "", opinionDate: "", documentReference: "", outcome: "", features: [], topics: [], conditions: "", approvedBy: "" };

export const settingsFormSchema = z
  .object({
    directoryEnabled: z.boolean(),
    bookingEnabled: z.boolean(),
    uploadsEnabled: z.boolean(),
    hasOpinion: z.boolean(),
    legalOpinion: z.any(), // checked below, only when there is one
    showConsultationFee: z.boolean(),
    minLeadMinutes: whole(30, 10080),
    maxAdvanceDays: whole(1, 90),
    maxPendingAppointments: whole(1, 10),
    closedCaseRetentionDays: z.union([z.literal(""), whole(30, 3650)]),
    disclaimerText: text(20, 5000),
    consentVersion: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/, "1-20 letters, digits, dots, hyphens or underscores"),
    documentRequirements: z.record(z.string(), z.string()),
    documentKeyFingerprints: z.array(z.object({ version: z.number(), fingerprint: z.string() })),
    uploadConfirmations: z.object({ keyBackupsChecked: z.boolean(), fileBackupWorking: z.boolean(), retentionAndNoticeApproved: z.boolean() }),
  })
  .superRefine((v, ctx) => {
    if (!v.hasOpinion) return;
    for (const issue of opinionSchema.safeParse(v.legalOpinion).error?.issues ?? []) ctx.addIssue({ code: "custom", path: ["legalOpinion", ...issue.path], message: issue.message });
  });

/** Backend settings -> form values (numbers as text, the opinion always present). */
export function toFormValues({ legalOpinion, closedCaseRetentionDays, minLeadMinutes, maxAdvanceDays, maxPendingAppointments, ...rest }) {
  return {
    ...rest,
    hasOpinion: Boolean(legalOpinion),
    legalOpinion: { ...EMPTY_OPINION, ...legalOpinion },
    minLeadMinutes: String(minLeadMinutes),
    maxAdvanceDays: String(maxAdvanceDays),
    maxPendingAppointments: String(maxPendingAppointments),
    closedCaseRetentionDays: closedCaseRetentionDays === null ? "" : String(closedCaseRetentionDays),
  };
}

/** Form values -> PUT body, without `expectedVersion`. */
export function toSettings({ hasOpinion, legalOpinion, closedCaseRetentionDays, minLeadMinutes, maxAdvanceDays, maxPendingAppointments, ...rest }) {
  return {
    ...rest,
    legalOpinion: hasOpinion ? opinionSchema.parse(legalOpinion) : null,
    minLeadMinutes: Number(minLeadMinutes),
    maxAdvanceDays: Number(maxAdvanceDays),
    maxPendingAppointments: Number(maxPendingAppointments),
    closedCaseRetentionDays: closedCaseRetentionDays === "" ? null : Number(closedCaseRetentionDays),
  };
}
