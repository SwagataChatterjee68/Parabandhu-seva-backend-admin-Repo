import { z } from "zod";
import { fileOrAddress } from "@/lib/upload-files";

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const URL_REGEX = /^https?:\/\/\S+$/i;

const optionalDate = z.string().refine((v) => v === "" || DATE_REGEX.test(v), "Use the date format YYYY-MM-DD");
const optionalUrl = z
  .string()
  .trim()
  .max(500, "Link is too long")
  .refine((v) => v === "" || URL_REGEX.test(v), "Enter a link starting with http:// or https://");

/** Form values are strings (inputs); toGovtNoticePayload converts them for the API. */
export const govtNoticeFormSchema = z
  .object({
    title: z.string().trim().min(5, "Title must be at least 5 characters").max(255, "Title is too long"),
    organization: z.string().trim().min(2, "Organization must be at least 2 characters").max(180, "Organization is too long"),
    scope: z.enum(["CENTRAL", "STATE"]),
    stateName: z.string().trim().max(100, "State is too long"),
    noticeType: z.enum(["RECRUITMENT", "ADMIT_CARD", "RESULT", "EXAM_DATE", "SYLLABUS", "ANSWER_KEY", "OTHER"]),
    summary: z.string().trim().max(500, "Summary must be at most 500 characters"),
    details: z.string().trim().max(20000, "Details are too long"),
    vacancies: z.string().trim().refine((v) => v === "" || (/^\d+$/.test(v) && Number(v) >= 1), "Vacancies must be a whole number (1 or more)"),
    qualification: z.string().trim().max(255, "Qualification is too long"),
    applicationStartDate: optionalDate,
    lastDate: optionalDate,
    examDate: optionalDate,
    officialUrl: optionalUrl,
    // "" (none), the saved address, or a newly chosen File (uploaded when saving).
    attachmentUrl: fileOrAddress,
    publish: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.scope === "STATE" && !v.stateName) {
      ctx.addIssue({ code: "custom", path: ["stateName"], message: "Give the state for a state government notice" });
    }
    if (v.applicationStartDate && v.lastDate && v.lastDate < v.applicationStartDate) {
      ctx.addIssue({ code: "custom", path: ["lastDate"], message: "Last date cannot be before the application start date" });
    }
  });

export const EMPTY_GOVT_NOTICE_VALUES = {
  title: "",
  organization: "",
  scope: "STATE",
  stateName: "West Bengal",
  noticeType: "RECRUITMENT",
  summary: "",
  details: "",
  vacancies: "",
  qualification: "",
  applicationStartDate: "",
  lastDate: "",
  examDate: "",
  officialUrl: "",
  attachmentUrl: "",
  publish: false,
};

export function toGovtNoticeFormValues(notice) {
  return {
    title: notice.title ?? "",
    organization: notice.organization ?? "",
    scope: notice.scope ?? "STATE",
    stateName: notice.stateName ?? "",
    noticeType: notice.noticeType ?? "RECRUITMENT",
    summary: notice.summary ?? "",
    details: notice.details ?? "",
    vacancies: notice.vacancies ? String(notice.vacancies) : "",
    qualification: notice.qualification ?? "",
    applicationStartDate: notice.applicationStartDate ?? "",
    lastDate: notice.lastDate ?? "",
    examDate: notice.examDate ?? "",
    officialUrl: notice.officialUrl ?? "",
    attachmentUrl: notice.attachmentUrl ?? "",
    publish: notice.status === "PUBLISHED",
  };
}

const orNull = (v) => (v === "" ? null : v);

/** API body. `status` is only sent when creating (edits use the status endpoint). */
export function toGovtNoticePayload(values, { isEdit = false } = {}) {
  const payload = {
    title: values.title.trim(),
    organization: values.organization.trim(),
    scope: values.scope,
    stateName: values.scope === "STATE" ? values.stateName.trim() : null,
    noticeType: values.noticeType,
    summary: orNull(values.summary.trim()),
    details: orNull(values.details.trim()),
    vacancies: values.vacancies ? Number(values.vacancies) : null,
    qualification: orNull(values.qualification.trim()),
    applicationStartDate: orNull(values.applicationStartDate),
    lastDate: orNull(values.lastDate),
    examDate: orNull(values.examDate),
    officialUrl: orNull(values.officialUrl.trim()),
    attachmentUrl: orNull(values.attachmentUrl),
  };
  if (!isEdit) payload.status = values.publish ? "PUBLISHED" : "DRAFT";
  return payload;
}
