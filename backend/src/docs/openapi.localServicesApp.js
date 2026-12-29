// OpenAPI paths for the app's Local Services screens: popular services, Trust, Help, own
// reviews, and the Admin page that edits them. Merged into the main spec by openapi.js.
const json = (example) => ({ 'application/json': { example } });

const buildLocalServicesAppDocs = ({ errorRef, commonAuthErrors, activeRoleHeaderParam }) => {
  const adminAuth = [{ AdminBearerAuth: [] }];
  const updatedAt = '2026-12-29T09:00:00.000Z';
  const trust = { title: 'Why trust us', content: 'We check every provider.\n\n## Verified providers\nOur team approves each provider.' };
  const help = {
    phone: '+91 98765 43210',
    whatsapp: '+919876543210',
    email: 'support@example.com',
    hours: 'Every day, 9 AM - 8 PM',
    faqs: [{ question: 'How do I cancel a booking?', answer: 'Open My Bookings, choose the booking and tap Cancel.' }],
  };
  const service = {
    publicId: '22222222-2222-4222-8222-000000000001',
    name: 'AC Repair',
    slug: 'ac-repair',
    description: null,
    imageUrl: null,
    category: { id: 2, name: 'Home Appliances', slug: 'home-appliances', icon: 'ac-repair' },
  };
  const adminView = {
    popularServices: [{ publicId: service.publicId, name: 'AC Repair', categoryName: 'Home Appliances', visible: true }],
    trust,
    help,
    version: '3f2a9c0d1b7e4a55',
    updatedAt,
    updatedBy: { fullName: 'Asha Roy' },
    canEdit: true,
  };
  const notPublished = (code) => errorRef('Nothing saved yet: keep showing "available soon"', { success: false, message: 'This information will be available soon.', code });

  return {
    paths: {
      '/api/services/popular': {
        get: {
          tags: ['Public Service Catalog'],
          summary: 'Popular services for the Local Services home screen (no login)',
          description:
            'The services chosen in the Admin panel, in that order (`source: SELECTED`). Nothing chosen: the most booked services first, then the others by name (`source: AUTOMATIC`). Items are the same as in `GET /api/services`. "See all" is `GET /api/services`.',
          security: [],
          parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 20, default: 8 } }],
          responses: {
            200: { description: 'Popular services', content: json({ success: true, message: 'Popular services', data: { source: 'SELECTED', items: [service] } }) },
            400: errorRef('Invalid limit'),
          },
        },
      },
      '/api/services/trust': {
        get: {
          tags: ['Public Service Catalog'],
          summary: 'Text of the Trust page (no login)',
          description: '`content` is the full plain text; `sections` is the same text split at its `## ` headings. The first section may have `heading: null`.',
          security: [],
          responses: {
            200: {
              description: 'Trust page',
              content: json({
                success: true,
                message: 'Trust',
                data: {
                  ...trust,
                  sections: [
                    { heading: null, body: 'We check every provider.' },
                    { heading: 'Verified providers', body: 'Our team approves each provider.' },
                  ],
                  updatedAt,
                },
              }),
            },
            404: notPublished('TRUST_NOT_PUBLISHED'),
          },
        },
      },
      '/api/services/help': {
        get: {
          tags: ['Public Service Catalog'],
          summary: 'Support contacts and common questions for the Help page (no login)',
          description: 'Every contact can be null: show only the ones that are set. `whatsappUrl` opens the chat directly.',
          security: [],
          responses: {
            200: { description: 'Help page', content: json({ success: true, message: 'Help', data: { ...help, whatsappUrl: 'https://wa.me/919876543210', updatedAt } }) },
            404: notPublished('HELP_NOT_PUBLISHED'),
          },
        },
      },
      '/api/customer/reviews': {
        get: {
          tags: ['Service Bookings'],
          summary: 'Reviews you wrote, newest first (Ratings & Reviews tab)',
          description: 'Bookings still waiting for a rating: `GET /api/customer/bookings?needsReview=true`. Rate one with `POST /api/customer/bookings/{bookingId}/review`.',
          security: [{ AppBearerAuth: [] }],
          parameters: [
            activeRoleHeaderParam,
            { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
            { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
          ],
          responses: {
            200: {
              description: 'Your reviews',
              content: json({
                success: true,
                message: 'Your reviews',
                data: {
                  items: [
                    {
                      id: 12,
                      rating: 5,
                      comment: 'Very good work',
                      createdAt: updatedAt,
                      booking: {
                        id: 41,
                        bookingCode: 'SB-EXAMPLE',
                        scheduledAt: '2026-12-28T05:00:00.000Z',
                        service: { publicId: service.publicId, name: 'AC Repair' },
                        provider: { publicId: '11111111-1111-4111-8111-000000000001', displayName: 'Ravi Kumar' },
                      },
                    },
                  ],
                  pagination: { page: 1, pageSize: 20, total: 1 },
                },
              }),
            },
            400: errorRef('Invalid parameters'),
            ...commonAuthErrors,
            403: errorRef('CUSTOMER role missing, or another role selected'),
          },
        },
      },
      '/api/admin/settings/local-services-app': {
        get: {
          tags: ['Admin Service Catalog'],
          summary: 'Popular services, Trust page and Help page of the app (requires services.approve)',
          security: adminAuth,
          responses: {
            200: { description: '`trust` / `help` are null until saved', content: json({ success: true, message: 'Local Services app content', data: adminView }) },
            ...commonAuthErrors,
            403: errorRef('Missing services.approve permission'),
          },
        },
        put: {
          tags: ['Admin Service Catalog'],
          summary: 'Save them; live in the app immediately (Super Admin)',
          security: adminAuth,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['popularServiceIds', 'trust', 'help', 'expectedVersion'],
                  properties: {
                    popularServiceIds: { type: 'array', maxItems: 20, items: { type: 'string', format: 'uuid' }, description: 'In display order; empty = automatic' },
                    trust: {
                      type: 'object',
                      nullable: true,
                      required: ['title', 'content'],
                      properties: { title: { type: 'string', minLength: 3, maxLength: 150 }, content: { type: 'string', minLength: 20, maxLength: 20000 } },
                      example: trust,
                    },
                    help: {
                      type: 'object',
                      nullable: true,
                      properties: {
                        phone: { type: 'string', nullable: true },
                        whatsapp: { type: 'string', nullable: true, description: 'With country code' },
                        email: { type: 'string', nullable: true },
                        hours: { type: 'string', maxLength: 200, nullable: true },
                        faqs: {
                          type: 'array',
                          maxItems: 50,
                          items: {
                            type: 'object',
                            required: ['question', 'answer'],
                            properties: { question: { type: 'string', maxLength: 300 }, answer: { type: 'string', maxLength: 3000 } },
                          },
                        },
                      },
                      example: help,
                    },
                    expectedVersion: { type: 'string', description: '`version` from the GET' },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: 'Saved', content: json({ success: true, message: 'Saved', data: { ...adminView, changed: ['help'] } }) },
            400: errorRef('Validation error, or a service that does not exist (SERVICE_NOT_FOUND)'),
            ...commonAuthErrors,
            403: errorRef('Super Admin required', { success: false, message: 'Super Admin access required', code: 'SUPER_ADMIN_REQUIRED' }),
            409: errorRef('Changed by someone else since it was loaded (SETTINGS_CHANGED)'),
          },
        },
      },
    },
  };
};

module.exports = { buildLocalServicesAppDocs };
