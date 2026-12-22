import { z } from "zod";

/** Form rules; they mirror backend/src/validators/privacyPolicy.validators.js, which checks again on save. */
export const CONTENT_MAX = 100000;

export const policyFormSchema = z.object({
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(150, "Title is too long"),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the effective date"),
  content: z.string().trim().min(50, "Policy text must be at least 50 characters").max(CONTENT_MAX, "Policy text is too long"),
});

export const toFormValues = (policy) => ({
  title: policy?.title ?? "Privacy Policy",
  effectiveDate: policy?.effectiveDate ?? "",
  content: policy?.content ?? "",
});

/** Splits the text at its "## " headings, like toSections in the backend's privacyPolicy.service.js. */
export function toSections(content) {
  const sections = [{ heading: null, lines: [] }];
  for (const line of content.split("\n")) {
    const heading = /^##\s+(.*\S)\s*$/.exec(line);
    if (heading) sections.push({ heading: heading[1], lines: [] });
    else sections.at(-1).lines.push(line);
  }
  return sections
    .map(({ heading, lines }) => ({ heading, body: lines.join("\n").trim() }))
    .filter((s) => s.heading || s.body);
}
