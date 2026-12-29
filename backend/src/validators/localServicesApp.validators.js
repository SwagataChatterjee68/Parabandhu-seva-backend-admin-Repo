// Mirrored by admin-panel/src/features/local-services-app/app-content-schema.js.
const { z, publicId } = require('./common');

const MAX_POPULAR = 20;

const popularQuery = z.strictObject({ limit: z.coerce.number().int().min(1).max(MAX_POPULAR).default(8) });

const longText = (label, min, max) =>
  z
    .string({ error: `${label} is required` })
    .transform((v) => v.replace(/\r\n?/g, '\n').trim())
    .pipe(z.string().min(min, `${label} must be at least ${min} characters`).max(max, `${label} is too long`));

// '' and null both mean "not given".
const optional = (schema) => z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), schema.nullable().default(null));

const help = z
  .strictObject({
    phone: optional(z.string().trim().regex(/^\+?[0-9][0-9 -]{2,18}$/, 'Enter a valid phone number')),
    whatsapp: optional(
      z
        .string()
        .transform((v) => v.replace(/[\s-]/g, ''))
        .pipe(z.string().regex(/^\+[1-9][0-9]{7,14}$/, 'Enter the WhatsApp number with country code, e.g. +919876543210'))
    ),
    email: optional(z.string().trim().max(190).pipe(z.email('Enter a valid email'))),
    hours: optional(z.string().trim().max(200, 'Support hours are too long')),
    faqs: z
      .array(
        z.strictObject({
          question: z.string().trim().min(3, 'Write the question').max(300, 'Question is too long'),
          answer: longText('Answer', 1, 3000),
        })
      )
      .max(50, 'At most 50 questions')
      .default([]),
  })
  // Everything empty: the Help page is not published.
  .transform((h) => (h.phone || h.whatsapp || h.email || h.hours || h.faqs.length ? h : null));

const localServicesAppBody = z.strictObject({
  popularServiceIds: z
    .array(publicId)
    .max(MAX_POPULAR, `Choose at most ${MAX_POPULAR} services`)
    .refine((ids) => new Set(ids).size === ids.length, 'A service is in the list twice'),
  trust: z
    .strictObject({
      title: z.string({ error: 'Title is required' }).trim().min(3, 'Title must be at least 3 characters').max(150, 'Title is too long'),
      content: longText('Text', 20, 20000),
    })
    .nullable(),
  help: help.nullable(),
  expectedVersion: z.string({ error: 'expectedVersion is required' }).min(1).max(64),
});

module.exports = { popularQuery, localServicesAppBody };
