import { z } from "zod";

/** Form rules; they mirror backend/src/validators/localServicesApp.validators.js, which checks again on save. */
export const MAX_POPULAR = 20;
export const MAX_FAQS = 50;

const blankOr = (regex, message) => z.string().trim().refine((v) => v === "" || regex.test(v), message);

export const appContentSchema = z.object({
  popular: z.array(z.object({ publicId: z.string(), name: z.string(), categoryName: z.string().nullable(), visible: z.boolean() })).max(MAX_POPULAR),
  trust: z
    .object({ title: z.string().trim().max(150, "Title is too long"), content: z.string().trim().max(20000, "Text is too long") })
    .superRefine((t, ctx) => {
      if (!t.content) return; // empty text: the page is not published
      if (t.title.length < 3) ctx.addIssue({ code: "custom", path: ["title"], message: "Title must be at least 3 characters" });
      if (t.content.length < 20) ctx.addIssue({ code: "custom", path: ["content"], message: "Text must be at least 20 characters" });
    }),
  help: z.object({
    phone: blankOr(/^\+?[0-9][0-9 -]{2,18}$/, "Enter a valid phone number"),
    whatsapp: z
      .string()
      .transform((v) => v.replace(/[\s-]/g, ""))
      .refine((v) => v === "" || /^\+[1-9][0-9]{7,14}$/.test(v), "Enter the WhatsApp number with country code, e.g. +919876543210"),
    email: blankOr(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email"),
    hours: z.string().trim().max(200, "Support hours are too long"),
    faqs: z
      .array(
        z.object({
          question: z.string().trim().min(3, "Write the question").max(300, "Question is too long"),
          answer: z.string().trim().min(1, "Write the answer").max(3000, "Answer is too long"),
        })
      )
      .max(MAX_FAQS),
  }),
});

export const toFormValues = (data) => ({
  popular: data?.popularServices ?? [],
  trust: { title: data?.trust?.title ?? "Why trust us", content: data?.trust?.content ?? "" },
  help: {
    phone: data?.help?.phone ?? "",
    whatsapp: data?.help?.whatsapp ?? "",
    email: data?.help?.email ?? "",
    hours: data?.help?.hours ?? "",
    faqs: data?.help?.faqs ?? [],
  },
});

/** Empty text / nothing filled in is sent as "not published" (null). */
export function toPayload(values) {
  const { faqs, ...contacts } = values.help;
  const hasHelp = faqs.length > 0 || Object.values(contacts).some(Boolean);
  return {
    popularServiceIds: values.popular.map((s) => s.publicId),
    trust: values.trust.content ? values.trust : null,
    help: hasHelp ? { ...Object.fromEntries(Object.entries(contacts).map(([k, v]) => [k, v || null])), faqs } : null,
  };
}
