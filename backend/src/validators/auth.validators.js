const { z, email, phone, newPassword, existingPassword, fullName } = require('./common');

// Registration accepts ONLY these fields. Anything else (role, roles, status,
// isAdmin, id, ...) is rejected with 400 - users can never choose their roles here.
const registerBody = z.strictObject({
  fullName,
  email,
  phone,
  password: newPassword,
});

const loginBody = z.strictObject({
  email,
  password: existingPassword,
});

const refreshBody = z.strictObject({
  refreshToken: z
    .string({ error: 'refreshToken is required' })
    .min(20, 'Invalid refresh token')
    .max(200, 'Invalid refresh token')
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid refresh token'),
});

// Google Login: ONLY the Firebase ID token (a signed JWT). Who the user is comes from
// the verified token, never from other request fields - those are rejected.
const googleLoginBody = z.strictObject({
  idToken: z
    .string({ error: 'idToken is required' })
    .min(1, 'idToken is required')
    .max(4096, 'Invalid idToken')
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, 'Invalid idToken'),
});

module.exports = { registerBody, loginBody, refreshBody, googleLoginBody };
