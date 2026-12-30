// OpenAPI paths for push devices, account deletion and the privacy policy.
// Merged into the main spec by src/docs/openapi.js.
const json = (example) => ({ 'application/json': { example } });

const buildAccountDocs = ({ errorRef, commonAuthErrors }) => {
  const appAuth = [{ AppBearerAuth: [] }];
  const adminAuth = [{ AdminBearerAuth: [] }];
  const photo = { type: 'string', format: 'binary', description: 'The image file itself, at most 5 MB' };
  const blocker = { code: 'ACTIVE_BOOKINGS', message: 'You have a confirmed service booking. Cancel it or wait until it is over.', count: 1 };
  const adminAccount = errorRef('The account has admin access', {
    success: false,
    message: 'This account has admin access and cannot be deleted from the app.',
    code: 'ADMIN_ACCOUNT',
  });
  const policy = {
    title: 'Privacy Policy',
    content: 'This policy explains...\n\n## Information we collect\nYour name and phone number.',
    effectiveDate: '2027-01-01',
  };
  const adminView = { policy, version: '3f2a9c0d1b7e4a55', updatedAt: '2026-12-21T09:00:00.000Z', updatedBy: { fullName: 'Asha Roy' }, canEdit: true };

  return {
    tags: [{ name: 'Privacy Policy', description: 'Public privacy policy, maintained in the Admin panel' }],
    paths: {
      '/api/users/me/avatar': {
        put: {
          tags: ['Users & Marketplace Roles'],
          summary: 'Upload the profile photo',
          description: 'The request body is the image (JPEG, PNG or WebP). Saved as a 512 x 512 JPEG without location data; replaces the old photo.',
          security: appAuth,
          requestBody: { required: true, content: { 'image/jpeg': { schema: photo }, 'image/png': { schema: photo }, 'image/webp': { schema: photo } } },
          responses: {
            200: { description: '`{ avatarUrl }`' },
            400: errorRef('IMAGE_REQUIRED or INVALID_IMAGE'),
            ...commonAuthErrors,
            413: errorRef('PAYLOAD_TOO_LARGE'),
            502: errorRef('STORAGE_FAILED'),
            503: errorRef('UPLOADS_NOT_CONFIGURED'),
          },
        },
        delete: {
          tags: ['Users & Marketplace Roles'],
          summary: 'Remove the profile photo',
          security: appAuth,
          responses: { 200: { description: '`{ avatarUrl: null }`' }, ...commonAuthErrors },
        },
      },
      '/api/users/me/provider-documents': {
        get: {
          tags: ['Users & Marketplace Roles'],
          summary: 'Own provider documents and their review status',
          description: 'Available from the provider application on, before approval.',
          security: appAuth,
          responses: {
            200: { description: '`{ documentTypes, items: [{ id, documentType, status, uploadedAt, reviewedAt }] }`' },
            ...commonAuthErrors,
            403: errorRef('PROVIDER_PROFILE_REQUIRED'),
          },
        },
      },
      '/api/users/me/provider-documents/{documentType}': {
        put: {
          tags: ['Users & Marketplace Roles'],
          summary: 'Upload or replace one provider document',
          description: 'The request body is the image. Private: only admins can open it. Replacing a document starts a new review (PENDING).',
          security: appAuth,
          parameters: [{ name: 'documentType', in: 'path', required: true, schema: { type: 'string', enum: ['ID_FRONT', 'ID_BACK', 'SELFIE', 'CERTIFICATE'] } }],
          requestBody: { required: true, content: { 'image/jpeg': { schema: photo }, 'image/png': { schema: photo }, 'image/webp': { schema: photo } } },
          responses: {
            200: { description: '`{ document }`' },
            400: errorRef('IMAGE_REQUIRED or INVALID_IMAGE'),
            ...commonAuthErrors,
            413: errorRef('PAYLOAD_TOO_LARGE'),
            502: errorRef('STORAGE_FAILED'),
            503: errorRef('UPLOADS_NOT_CONFIGURED'),
            403: errorRef('PROVIDER_PROFILE_REQUIRED'),
          },
        },
      },
      '/api/admin/users/{userPublicId}/provider-documents': {
        get: {
          tags: ['Admin Role Requests'],
          summary: 'Documents of a service provider (requires roles.review)',
          description: 'Status only; open a file with /link.',
          security: adminAuth,
          parameters: [{ name: 'userPublicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
          responses: {
            200: { description: '`{ items: [{ id, documentType, status, uploadedAt, reviewedAt }] }`' },
            400: errorRef('Invalid parameters'),
            ...commonAuthErrors,
            403: errorRef('Missing roles.review permission'),
            404: errorRef('PROVIDER_NOT_FOUND'),
          },
        },
      },
      '/api/admin/provider-documents/{documentId}/link': {
        post: {
          tags: ['Admin Role Requests'],
          summary: 'One-minute link to a document (requires roles.review)',
          description: 'Every call is written to the audit log.',
          security: adminAuth,
          parameters: [{ name: 'documentId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
          responses: {
            200: { description: '`{ url, expiresInSeconds }`' },
            400: errorRef('Invalid parameters'),
            ...commonAuthErrors,
            403: errorRef('Missing roles.review permission'),
            404: errorRef('DOCUMENT_NOT_FOUND'),
            503: errorRef('UPLOADS_NOT_CONFIGURED'),
          },
        },
      },
      '/api/admin/provider-documents/{documentId}/decision': {
        post: {
          tags: ['Admin Role Requests'],
          summary: 'Approve or reject a document (requires roles.review)',
          description: 'The provider is notified. Does not change the approval of the provider.',
          security: adminAuth,
          parameters: [{ name: 'documentId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { type: 'object', required: ['decision'], additionalProperties: false, properties: { decision: { type: 'string', enum: ['APPROVE', 'REJECT'] }, note: { type: 'string', maxLength: 300 } } } } },
          },
          responses: {
            200: { description: '`{ document }`' },
            400: errorRef('Invalid parameters'),
            ...commonAuthErrors,
            403: errorRef('Missing roles.review permission'),
            404: errorRef('DOCUMENT_NOT_FOUND'),
          },
        },
      },
      '/api/files/avatars/{userPublicId}/{fileName}': {
        get: {
          tags: ['Users & Marketplace Roles'],
          summary: 'A profile photo (no login)',
          description: 'Use the `avatarUrl` of a user as it is; do not build this address yourself. A new photo has a new address, so the app may keep the image.\n\nRate limit: 600 requests / minute per IP address, counted instead of the general limit.',
          security: [],
          parameters: [
            { name: 'userPublicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'fileName', in: 'path', required: true, schema: { type: 'string' }, example: 'aaaaaaaa-1111-4111-8111-111111111111.jpg' },
          ],
          responses: {
            200: { description: 'JPEG, 512 x 512', content: { 'image/jpeg': { schema: { type: 'string', format: 'binary' } } } },
            400: errorRef('Not a photo address'),
            404: errorRef('FILE_NOT_FOUND: replaced or removed; show the default picture'),
            429: errorRef('Too many photo requests'),
            502: errorRef('STORAGE_FAILED'),
          },
        },
      },
      '/api/files/service-images/{fileName}': {
        get: {
          tags: ['Public Service Catalog'],
          summary: 'A service picture (no login)',
          description: 'Use the address from the API as it is. A new file has a new address, so the app may keep it.\n\nRate limit: 600 requests / minute per IP address, counted instead of the general limit.',
          security: [],
          parameters: [{ name: 'fileName', in: 'path', required: true, schema: { type: 'string' }, example: 'aaaaaaaa-1111-4111-8111-111111111111.jpg' }],
          responses: {
            200: { description: 'The file', content: { 'image/jpeg': { schema: { type: 'string', format: 'binary' } } } },
            400: errorRef('Not a file address'),
            404: errorRef('FILE_NOT_FOUND'),
            429: errorRef('Too many file requests'),
            502: errorRef('STORAGE_FAILED'),
          },
        },
      },
      '/api/files/notice-files/{fileName}': {
        get: {
          tags: ['App Government Jobs'],
          summary: 'The PDF or picture of a government job notice (no login)',
          description: 'Use the address from the API as it is. A new file has a new address, so the app may keep it.\n\nRate limit: 600 requests / minute per IP address, counted instead of the general limit.',
          security: [],
          parameters: [{ name: 'fileName', in: 'path', required: true, schema: { type: 'string' }, example: 'aaaaaaaa-1111-4111-8111-111111111111.pdf' }],
          responses: {
            200: { description: 'The file', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } }, 'image/jpeg': { schema: { type: 'string', format: 'binary' } } } },
            400: errorRef('Not a file address'),
            404: errorRef('FILE_NOT_FOUND'),
            429: errorRef('Too many file requests'),
            502: errorRef('STORAGE_FAILED'),
          },
        },
      },
      '/api/admin/uploads/service-image': {
        post: {
          tags: ['Admin Service Catalog'],
          summary: 'Upload a service picture (requires services.approve)',
          description: 'The request body is the file itself, at most 15 MB. Save the returned \`url\` as the \`imageUrl\` of the service. A replaced file is deleted.',
          security: adminAuth,
          requestBody: { required: true, content: { 'image/jpeg': { schema: { type: 'string', format: 'binary' } }, 'image/png': { schema: { type: 'string', format: 'binary' } }, 'image/webp': { schema: { type: 'string', format: 'binary' } } } },
          responses: {
            201: { description: '`{ url }`' },
            400: errorRef('IMAGE_REQUIRED or INVALID_IMAGE'),
            ...commonAuthErrors,
            403: errorRef('Missing services.approve permission'),
            413: errorRef('PAYLOAD_TOO_LARGE'),
            502: errorRef('STORAGE_FAILED'),
            503: errorRef('UPLOADS_NOT_CONFIGURED'),
          },
        },
      },
      '/api/admin/uploads/notice-file': {
        post: {
          tags: ['Admin Government Jobs'],
          summary: 'Upload the PDF or picture of a notice (requires jobs.manage)',
          description: 'The request body is the file itself, at most 15 MB. Save the returned \`url\` as the \`attachmentUrl\` of the notice. A replaced file is deleted.',
          security: adminAuth,
          requestBody: { required: true, content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } }, 'image/jpeg': { schema: { type: 'string', format: 'binary' } }, 'image/png': { schema: { type: 'string', format: 'binary' } }, 'image/webp': { schema: { type: 'string', format: 'binary' } } } },
          responses: {
            201: { description: '`{ url }`' },
            400: errorRef('INVALID_FILE or INVALID_IMAGE'),
            ...commonAuthErrors,
            403: errorRef('Missing jobs.manage permission'),
            413: errorRef('PAYLOAD_TOO_LARGE'),
            502: errorRef('STORAGE_FAILED'),
            503: errorRef('UPLOADS_NOT_CONFIGURED'),
          },
        },
      },
      '/api/users/me/devices': {
        post: {
          tags: ['Users & Marketplace Roles'],
          summary: 'Register this device for push notifications',
          description:
            'Call after every login, on app start and when Firebase refreshes the token. Repeating it is safe. A token belongs to the account that registered it last. Keep the returned `id` for removal at logout.',
          security: appAuth,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['deviceToken', 'deviceType'],
                  additionalProperties: false,
                  properties: {
                    deviceToken: { type: 'string', minLength: 20, maxLength: 512, description: 'FCM registration token' },
                    deviceType: { type: 'string', enum: ['ANDROID', 'IOS', 'WEB'] },
                  },
                },
                example: { deviceToken: '<FCM registration token>', deviceType: 'ANDROID' },
              },
            },
          },
          responses: {
            200: {
              description: 'Registered',
              content: json({
                success: true,
                message: 'Device registered for notifications',
                data: { device: { id: 7, deviceType: 'ANDROID', lastSeenAt: '2026-12-25T06:00:00.000Z' } },
              }),
            },
            400: errorRef('Validation error'),
            ...commonAuthErrors,
          },
        },
      },
      '/api/users/me/devices/{deviceId}': {
        delete: {
          tags: ['Users & Marketplace Roles'],
          summary: 'Remove a device (call before logout)',
          security: appAuth,
          parameters: [{ name: 'deviceId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
          responses: {
            200: { description: 'Removed', content: json({ success: true, message: 'Device removed', data: { id: 7, deleted: true } }) },
            400: errorRef('Invalid deviceId'),
            ...commonAuthErrors,
            404: errorRef('Unknown, or not your device (DEVICE_NOT_FOUND)'),
          },
        },
      },
      '/api/users/me/deletion-check': {
        get: {
          tags: ['Users & Marketplace Roles'],
          summary: 'Can this account be deleted now, and how to confirm it',
          description:
            'Call before showing the confirmation screen. Changes nothing. `confirmWith` lists what the account can confirm with: `password`, `google` or both.',
          security: appAuth,
          responses: {
            200: {
              description: 'Result',
              content: json({ success: true, message: 'Account deletion check', data: { canDelete: false, confirmWith: ['password'], blockers: [blocker] } }),
            },
            ...commonAuthErrors,
            403: adminAccount,
          },
        },
      },
      '/api/users/me/delete-account': {
        post: {
          tags: ['Users & Marketplace Roles'],
          summary: 'Delete own account permanently',
          description:
            'Send exactly one of `password` or `idToken` (a Google/Firebase ID token of the linked account). Removes personal data, closes open requests, job posts and applications, and ends every session. Cannot be undone.',
          security: appAuth,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', additionalProperties: false, properties: { password: { type: 'string' }, idToken: { type: 'string' } } },
                example: { password: 'Secret123' },
              },
            },
          },
          responses: {
            200: { description: 'Deleted', content: json({ success: true, message: 'Your account has been deleted.', data: { deleted: true } }) },
            400: errorRef('Validation error, INVALID_CURRENT_PASSWORD, PASSWORD_NOT_SET, GOOGLE_NOT_LINKED or GOOGLE_ACCOUNT_MISMATCH', {
              success: false,
              message: 'Password is incorrect',
              code: 'INVALID_CURRENT_PASSWORD',
            }),
            ...commonAuthErrors,
            403: adminAccount,
            409: errorRef('Open items must be finished first; `details` lists the blockers', {
              success: false,
              message: 'Your account cannot be deleted yet. Please finish the open items first.',
              code: 'ACCOUNT_DELETION_BLOCKED',
              details: [blocker],
            }),
          },
        },
      },
      '/api/privacy-policy': {
        get: {
          tags: ['Privacy Policy'],
          summary: 'The current privacy policy (no login)',
          description: '`content` is the full plain text; `sections` is the same text split at its `## ` headings. The first section may have `heading: null`.',
          security: [],
          responses: {
            200: {
              description: 'Privacy policy',
              content: json({
                success: true,
                message: 'Privacy policy',
                data: {
                  ...policy,
                  sections: [
                    { heading: null, body: 'This policy explains...' },
                    { heading: 'Information we collect', body: 'Your name and phone number.' },
                  ],
                  updatedAt: '2026-12-21T09:00:00.000Z',
                },
              }),
            },
            404: errorRef('Nothing published yet', { success: false, message: 'The privacy policy has not been published yet.', code: 'PRIVACY_POLICY_NOT_PUBLISHED' }),
          },
        },
      },
      '/api/admin/settings/privacy-policy': {
        get: {
          tags: ['Privacy Policy'],
          summary: 'Current policy and its save version (any admin)',
          security: adminAuth,
          responses: {
            200: { description: '`policy` is null until the first save', content: json({ success: true, message: 'Privacy policy', data: adminView }) },
            ...commonAuthErrors,
          },
        },
        put: {
          tags: ['Privacy Policy'],
          summary: 'Save the policy; live in the app immediately (Super Admin)',
          security: adminAuth,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['title', 'content', 'effectiveDate', 'expectedVersion'],
                  properties: {
                    title: { type: 'string', minLength: 3, maxLength: 150 },
                    content: { type: 'string', minLength: 50, maxLength: 100000 },
                    effectiveDate: { type: 'string', format: 'date' },
                    expectedVersion: { type: 'string', description: '`version` from the GET' },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: 'Saved', content: json({ success: true, message: 'Privacy policy saved', data: { ...adminView, changed: ['content'] } }) },
            400: errorRef('Validation error'),
            ...commonAuthErrors,
            403: errorRef('Super Admin required', { success: false, message: 'Super Admin access required', code: 'SUPER_ADMIN_REQUIRED' }),
            409: errorRef('Changed by someone else since it was loaded (SETTINGS_CHANGED)'),
          },
        },
      },
    },
  };
};

module.exports = { buildAccountDocs };
