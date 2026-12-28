const { z, newPassword, existingPassword, fullName, roleKey } = require('./common');
const { googleLoginBody } = require('./auth.validators');
const { numericId } = require('./adminService.validators');

const nullableText = (max) => z.string().trim().max(max).nullable();

// Only these profile fields can be changed by the user.
// email, phone, status, roles, password_hash, ids etc. are rejected (mass-assignment protection).
const updateMeBody = z
  .strictObject({
    fullName: fullName.optional(),
    avatarUrl: z
      .string()
      .trim()
      .max(500)
      .pipe(z.url({ protocol: /^https?$/, error: 'avatarUrl must be an http(s) URL' }))
      .nullable()
      .optional(),
    dateOfBirth: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'dateOfBirth must be YYYY-MM-DD')
      .refine((v) => {
        const d = new Date(`${v}T00:00:00Z`);
        return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) && d < new Date() && d.getUTCFullYear() >= 1900;
      }, 'dateOfBirth must be a real past date')
      .nullable()
      .optional(),
    gender: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED']).nullable().optional(),
    bio: nullableText(2000).optional(),
    preferredLanguage: z
      .string()
      .regex(/^[a-z]{2}(-[A-Z]{2})?$/, 'preferredLanguage must look like "en" or "en-IN"')
      .optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');

const changePasswordBody = z
  .strictObject({
    currentPassword: existingPassword,
    newPassword,
  })
  .refine((b) => b.currentPassword !== b.newPassword, {
    message: 'New password must be different from the current password',
    path: ['newPassword'],
  });

// Confirmation for deleting the account: the password OR a Google ID token.
const deleteAccountBody = z
  .strictObject({
    password: existingPassword.optional(),
    idToken: googleLoginBody.shape.idToken.optional(),
  })
  .refine((b) => (b.password === undefined) !== (b.idToken === undefined), {
    message: 'Send either password or idToken to confirm',
    path: ['password'],
  });

const roleRequestBody = z.strictObject({
  roleKey,
  // Role-specific fields are validated by the role service against the role policy.
  profile: z.record(z.string(), z.unknown()).optional(),
});

const roleKeyParams = z.strictObject({ roleKey });

// The FCM registration token of this app installation.
const registerDeviceBody = z.strictObject({
  deviceToken: z
    .string({ error: 'deviceToken is required' })
    .trim()
    .min(20, 'deviceToken is not valid')
    .max(512, 'deviceToken is too long')
    .regex(/^[\x21-\x7E]+$/, 'deviceToken is not valid'),
  deviceType: z.enum(['ANDROID', 'IOS', 'WEB'], { error: 'deviceType must be ANDROID, IOS or WEB' }),
});
const deviceParams = z.strictObject({ deviceId: numericId });

module.exports = { updateMeBody, changePasswordBody, deleteAccountBody, roleRequestBody, roleKeyParams, registerDeviceBody, deviceParams };
