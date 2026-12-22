// Reusable Zod building blocks.
const { z } = require('zod');
const { normalizeEmail, normalizePhone } = require('../utils/normalize');

const email = z
  .string({ error: 'Email is required' })
  .trim()
  .max(191, 'Email is too long')
  .transform(normalizeEmail)
  .pipe(z.email('Enter a valid email address'));

const phone = z
  .string({ error: 'Phone number is required' })
  .max(25, 'Phone number is too long')
  .transform((value, ctx) => {
    const normalized = normalizePhone(value);
    if (!normalized) {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid mobile number, e.g. 9876543210 or +919876543210' });
      return z.NEVER;
    }
    return normalized;
  });

// Password policy for NEW passwords: 8-72 bytes (bcrypt limit), at least one letter and one digit.
const newPassword = z
  .string({ error: 'Password is required' })
  .min(8, 'Password must be at least 8 characters')
  .refine((v) => Buffer.byteLength(v, 'utf8') <= 72, 'Password must be at most 72 bytes')
  .refine((v) => /\p{L}/u.test(v), 'Password must contain at least one letter')
  .refine((v) => /\d/.test(v), 'Password must contain at least one digit');

// Existing passwords (login, current password): only basic size limits, so
// accounts created under older rules can still log in.
const existingPassword = z.string({ error: 'Password is required' }).min(1, 'Password is required').max(200, 'Password is too long');

const fullName = z
  .string({ error: 'Full name is required' })
  .trim()
  .min(2, 'Full name must be at least 2 characters')
  .max(150, 'Full name is too long');

const roleKey = z
  .string({ error: 'roleKey is required' })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z_]{1,39}$/, 'Invalid role key');

const publicId = z.uuid('Invalid id');

const pagination = {
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

module.exports = { z, email, phone, newPassword, existingPassword, fullName, roleKey, publicId, pagination };
