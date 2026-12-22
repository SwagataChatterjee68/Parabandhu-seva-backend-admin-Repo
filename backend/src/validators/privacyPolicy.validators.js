const { z } = require('zod');

const isRealDate = (v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
};

// Mirrored by admin-panel/src/features/privacy-policy/policy-schema.js.
const privacyPolicyBody = z.strictObject({
  title: z.string({ error: 'Title is required' }).trim().min(3, 'Title must be at least 3 characters').max(150, 'Title is too long'),
  content: z
    .string({ error: 'Policy text is required' })
    .transform((v) => v.replace(/\r\n?/g, '\n').trim())
    .pipe(z.string().min(50, 'Policy text must be at least 50 characters').max(100000, 'Policy text is too long')),
  effectiveDate: z
    .string({ error: 'Effective date is required' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Effective date must be YYYY-MM-DD')
    .refine(isRealDate, 'Enter a real date'),
  expectedVersion: z.string({ error: 'expectedVersion is required' }).min(1).max(64),
});

module.exports = { privacyPolicyBody };
