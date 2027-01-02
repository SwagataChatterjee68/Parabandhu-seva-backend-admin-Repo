// OpenAPI 3.0.3 specification for all existing PARA BANDHU SEVA backend endpoints.
// Built dynamically from the actual Express routes, Zod validators, and controllers.
const config = require('../config/env');
const { buildLocalJobsDocs } = require('./openapi.localJobs');
const { buildAccountDocs } = require('./openapi.account');
const { buildLocalServicesAppDocs } = require('./openapi.localServicesApp');
const { buildMapsDocs } = require('./openapi.maps');
const { buildLegalDocs } = require('./openapi.legal');
const { SERVICE_CATEGORY_ICONS } = require('../validators/adminService.validators');
const { JOB_CATEGORY_ICONS } = require('../validators/adminJob.validators');

const errorRef = (description, example) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ErrorResponse' },
      ...(example ? { example } : {}),
    },
  },
});

const commonAuthErrors = {
  401: errorRef('Missing, invalid, expired, or revoked access token', {
    success: false,
    message: 'Authentication required',
    code: 'AUTH_REQUIRED',
  }),
  429: errorRef('Rate limit exceeded', {
    success: false,
    message: 'Too many requests. Please wait and try again.',
    code: 'RATE_LIMITED',
    retryAfterSeconds: 60,
  }),
};

// 429 from one of the dedicated per-user limits (discovery, availability, heartbeat, chat).
const dedicatedLimitError = (message) =>
  errorRef('Dedicated per-user rate limit exceeded (counted instead of the general limit)', {
    success: false,
    message,
    code: 'RATE_LIMITED',
    retryAfterSeconds: 42,
  });

const activeRoleHeaderParam = {
  name: 'X-Active-Role',
  in: 'header',
  required: false,
  schema: { type: 'string', example: 'SELLER' },
  description:
    'Optional role selector. Must be an ACTIVE role already held by the user; otherwise 403 ROLE_NOT_GRANTED.',
};

const buildBaseSpec = () => ({
  openapi: '3.0.3',
  info: {
    title: 'PARA BANDHU SEVA API',
    version: '1.0.0',
    description: [
      'REST API for the PARA BANDHU SEVA platform (Customer Mobile App + Admin Panel).',
      '',
      '### Authentication Architecture',
      '- **App users (`/api/auth/*`, `/api/users/*`)**: JWT access tokens (`aud: pbs-app`, 15m TTL) + opaque refresh tokens (30d TTL). Every account starts with the `CUSTOMER` role and can hold multiple marketplace roles (`SERVICE_PROVIDER`, `SELLER`, `EMPLOYER`, `DOCTOR`, `ADVOCATE`, `RIDER`, `JOB_SEEKER`, `RESTAURANT_OWNER`).',
      '- **Admin panel (`/api/admin/*`)**: Separate JWT access tokens (`aud: pbs-admin`, 15m TTL) and an `HttpOnly; SameSite=Strict` refresh cookie (`pbs_admin_rt`, 12h TTL, path `/api/admin/auth`). App tokens cannot access admin routes and vice versa.',
      '- **Response envelope**: `{ success: boolean, message: string, data?: object, code?: string, details?: array }`.',
      '',
      '### Rate Limits',
      'Every `/api` request is counted by exactly one limiter. Over a limit: `429 RATE_LIMITED` with `retryAfterSeconds` and `RateLimit` / `RateLimit-Policy` headers.',
      '- **General API**: 100 requests / 15 minutes per signed-in user, otherwise per client IP (`RATE_LIMIT_GLOBAL_*`).',
      '- **Dedicated per-user limits** (only with a valid app token; counted instead of the general limit): `GET /api/services/{publicId}/providers` 60 / minute; `GET /api/provider/availability` 30 / minute; `PATCH /api/provider/availability` 10 / minute; `POST /api/provider/availability/heartbeat` 6 / minute; live location 30 / minute; booking chat: reading 60 / minute, sending 20 / minute.',
      '- **Admin API** (valid admin token): 600 / 15 minutes per admin, instead of the general limit.',
      '- **Authentication endpoints** keep their own limits in addition to the general limit (login, registration, Google sign-in, token refresh).',
      '- The client IP honours `TRUST_PROXY` only; `X-Forwarded-For` is ignored unless a proxy hop is trusted.',
    ].join('\n'),
  },
  servers: [
    {
      url: `http://localhost:${config.port}`,
      description: 'Configured backend server',
    },
  ],
  tags: [
    { name: 'Health', description: 'Service and MariaDB health checks (Public)' },
    { name: 'Roles', description: 'Public catalog of application marketplace roles' },
    { name: 'App Auth', description: 'Mobile app registration, login, token refresh, and session management' },
    { name: 'Users & Marketplace Roles', description: 'Signed-in user profile, password change, role requests, and role workspaces' },
    { name: 'Admin Auth', description: 'Admin panel login, cookie-based refresh, logout, and current admin context' },
    { name: 'Admin Dashboard', description: 'Permission-filtered summary and daily trend analytics' },
    { name: 'Admin Users', description: 'Admin user search, inspection, and suspend/reactivate actions' },
    { name: 'Admin Role Requests', description: 'Admin review and approval/rejection/suspension of marketplace role requests' },
    { name: 'Admin Service Categories', description: 'Admin management of SERVICE categories (`categories`)' },
    { name: 'Admin Service Catalog', description: 'Admin management of Service Catalog entries (`service_catalog`)' },
    { name: 'Admin Job Categories', description: 'Admin management of JOB categories (`categories`)' },
    { name: 'Admin Local Jobs', description: 'Admin posting and moderation of local jobs (`jobs`)' },
    { name: 'Admin Audit & RBAC', description: 'Admin audit logs and Super Admin RBAC catalog' },
    { name: 'Admin Service Listings', description: 'Admin review (approve / reject) of provider listings that offer a catalog service' },
    {
      name: 'Provider Service Listings',
      description:
        'Approved service providers list Admin-approved catalog services with their OWN pricing. Requires an ACTIVE `SERVICE_PROVIDER` role.',
    },
    {
      name: 'Public Service Catalog',
      description:
        'Customer-facing, read-only catalog (Public). Only ACTIVE, published services in active SERVICE categories. No provider data and no catalog default price.',
    },
    {
      name: 'Provider Service Areas',
      description:
        "Legacy provider-wide circles (centre + radius) where an approved provider works, for every service. Phase 6.9: they apply in discovery to all of the provider's listings, together (OR) with each listing's effective circle and its Additional Service Areas. This API only sees provider-wide areas (service-specific Additional Service Areas are managed under Provider Coverage) and follows the coverage settings: the post-approval update switch (403 COVERAGE_UPDATES_DISABLED) and the maximum radius (400 COVERAGE_RADIUS_ABOVE_MAXIMUM). Requires an ACTIVE `SERVICE_PROVIDER` role. Coordinates are visible only to the owning provider.",
    },
    {
      name: 'Provider Coverage',
      description: [
        'Where an approved provider works (Phase 6.9). Requires an ACTIVE `SERVICE_PROVIDER` role; everything is scoped to the signed-in provider (another provider\'s listing or area answers 404).',
        '',
        '**Base Location**: provider-level GPS pin plus descriptive locality, city, district, state, postal code and country code. Used as the coverage centre of every listing without its own coordinates.',
        '',
        '**Coverage radius** (per listing / service): saved on the listing and on the requested service. Changing it never sends the listing back for review.',
        '',
        '**Additional Service Areas** (per listing / service): circles (centre + radius). `areaType` LOCALITY, PIN_CODE or CITY is descriptive only and needs `label`, `postalCode` or `city` respectively - an area is never a real locality or PIN-code boundary. At most `maxAreasPerListing` per listing (409 SERVICE_AREA_LIMIT); the same centre and radius twice answers 409 SERVICE_AREA_DUPLICATE.',
        '',
        '**Admin settings**: no radius above `maxRadiusKm` is saved (400 COVERAGE_RADIUS_ABOVE_MAXIMUM). With `allowProviderCoverageUpdatesAfterApproval` false, every change answers 403 COVERAGE_UPDATES_DISABLED (reads still work). A value saved before the maximum was lowered is kept (`radiusAboveCurrentMaximum: true`) until changed.',
      ].join('\n'),
    },
    {
      name: 'Admin Provider Coverage',
      description:
        'Provider coverage settings (default radius, maximum radius, Additional Service Areas per listing, post-approval updates) - a separate settings row from the customer Discovery settings. Read: `services.approve`. Save: Super Admin, with `expectedVersion` (409 SETTINGS_CHANGED on a stale save). Radius correction: `roles.review`. One provider\'s complete coverage (read-only overview): `roles.review`. Lowering the maximum never changes saved provider radii; provider approval is refused while a saved radius is above it.',
    },
    {
      name: 'Provider Availability',
      description:
        'Online/Offline and Available/Busy for customer discovery, kept alive by a heartbeat. No row, Offline, or no heartbeat within `onlineTtlSeconds` = OFFLINE. Requires an ACTIVE `SERVICE_PROVIDER` role. Own per-provider rate limits (read 30, change 10, heartbeat 6 per minute) instead of the general limit.',
    },
    {
      name: 'Provider Discovery',
      description:
        'Customers find approved providers near a location for one catalog service. App login required; 60 requests / minute per user (configurable), counted instead of the general limit. Never returns coordinates, contact details, or internal ids.',
    },
    {
      name: 'Customer Addresses',
      description:
        "The signed-in customer's saved addresses (`user_addresses`), with optional map coordinates from GPS, a map pin or address search. Requires an app login and the `CUSTOMER` role. Only the owner can see or change an address; another customer's address id answers 404. A customer with addresses always has exactly one default. Use an address id as `addressId` in provider discovery.",
    },
    {
      name: 'Service Bookings',
      description: [
        'Customers book an approved provider for a catalog service; providers accept or reject; customers can cancel (Phase 6.8). App login required: create / customer routes need the `CUSTOMER` role, provider routes an ACTIVE `SERVICE_PROVIDER` role. Counted by the general rate limit.',
        '',
        '**Lifecycle** (`status`; `REQUESTED` is the pending state): create -> `REQUESTED`; provider: `REQUESTED` -> `ACCEPTED` | `REJECTED`, `ACCEPTED` -> `IN_PROGRESS` (`/start`), progress updates while `IN_PROGRESS` (`/progress`), `IN_PROGRESS` -> `COMPLETED` with the final amount (`/complete`; paid in cash, no online payment yet), `ACCEPTED` -> `CANCELLED` with a reason (`/cancel`); customer: `REQUESTED` -> `CANCELLED` (any time), `ACCEPTED` -> `CANCELLED` (until `cancelCutoffMinutes`, default 60, before `scheduledAt`). After completion the provider records the cash (`/cash-received`), and the customer can review once (`/review`) or report a problem within 72 hours (`/dispute`: `COMPLETED` -> `DISPUTED`; an admin settles it back to `COMPLETED`). The customer can move an open booking (`/reschedule`), which returns it to `REQUESTED`. Accepted bookings of one provider start at least `slotMinutes` (default 60) apart, otherwise 409 `SLOT_UNAVAILABLE`. Each step notifies the other side: `GET /api/notifications` and a push to the devices registered with `POST /api/users/me/devices`. A decision on a booking that is not in the required source status answers 409 `INVALID_BOOKING_TRANSITION`; two simultaneous decisions: exactly one succeeds, the other gets 409.',
        '',
        '**Snapshots**: at creation the booking stores a copy of the saved address and of the service (catalog name, category, listing title, provider name, pricing). Later edits or deletion of the address, or changes to the listing, never change a booking.',
        '',
        '**Pricing** (from the approved listing, never from the client): FIXED -> `listedPrice` = price; HOURLY -> hourly rate (the total depends on time worked, later phase); FREE -> `0.00`; QUOTE -> `null` (quotes: Phase 6.9). No payment, commission or refund happens in this phase.',
        '',
        '**Privacy**: providers see only the area (locality, city, PIN) and the customer\'s first name until they accept; then the full address, map location, contact name and phone. Customers see the provider\'s public name only. Another user\'s booking answers 404 `BOOKING_NOT_FOUND`.',
        '',
        '**Not enforced yet**: provider time slots / calendar and overlapping bookings (no scheduling model exists); provider Online/Busy state is not required for a future booking.',
      ].join('\n'),
    },
    {
      name: 'Admin Discovery Settings',
      description:
        'Search radius, expansion and availability settings for discovery - shown in the admin panel as "Service Provider Search Configuration". Read: `services.approve`. Save: Super Admin. `technicalMaxRadiusKm` (setting, default 200 km) caps the initial and maximum radius; the fixed system limit (`limits.systemRadiusLimitKm`, 500 km) caps `technicalMaxRadiusKm`.',
    },
    {
      name: 'Admin Service Bookings',
      description: [
        'Admin view of service bookings and the booking cancellation setting (Phase 6.8A). Read: `services.approve` (Super Admins have every permission). Save the setting: Super Admin. Counted by the admin rate limit.',
        '',
        '**Support actions** (`services.approve`, reason required): cancel an open booking, complete one the provider did not finish in the app, correct the final amount of a completed booking, settle a complaint, and remove an abusive review. Each writes an event with actor role `ADMIN`, an audit log entry, and notifies the customer and the provider. No endpoint accepts, rejects or re-assigns a booking, and snapshots are never rewritten.',
        '',
        '**Personal information**: customer and provider are shown with public id and name only (no account phone or email). The address snapshot contains the contact name and phone chosen for the visit. Deleted accounts are shown as deleted, without a name.',
        '',
        '**Booking setting**: only `cancelCutoffMinutes` (default 60) can be changed. A pending (`REQUESTED`) booking can always be cancelled by the customer. Saves send the `version` from the GET as `expectedVersion`; a save based on an older view answers 409 `SETTINGS_CHANGED` instead of overwriting. Audited as `SERVICE_BOOKING_SETTINGS_UPDATED` with before/after values. Takes effect within 60 seconds (immediately on this API instance).',
      ].join('\n'),
    },
  ],
  components: {
    securitySchemes: {
      AppBearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Mobile app JWT access token (audience: `pbs-app`) from `POST /api/auth/login` or `/api/auth/register`.',
      },
      AdminBearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Admin panel JWT access token (audience: `pbs-admin`) from `POST /api/admin/auth/login`.',
      },
      AdminRefreshCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: 'pbs_admin_rt',
        description: 'HttpOnly refresh cookie set by `POST /api/admin/auth/login` (path `/api/admin/auth`).',
      },
    },
    schemas: {
      ValidationDetail: {
        type: 'object',
        properties: {
          field: { type: 'string', example: 'email' },
          message: { type: 'string', example: 'Enter a valid email address' },
        },
      },
      ErrorResponse: {
        type: 'object',
        required: ['success', 'message'],
        properties: {
          success: { type: 'boolean', example: false },
          message: { type: 'string', example: 'Validation failed' },
          code: { type: 'string', example: 'VALIDATION_ERROR' },
          details: { type: 'array', items: { $ref: '#/components/schemas/ValidationDetail' } },
          retryAfterSeconds: { type: 'integer', example: 60 },
        },
      },
      UserPublic: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid', example: '58861407-d2ff-4077-b642-43de2086d71c' },
          fullName: { type: 'string', example: 'Aarav Sen' },
          email: { type: 'string', format: 'email', example: 'aarav@example.com' },
          phone: { type: 'string', example: '+919876543210' },
          status: { type: 'string', enum: ['ACTIVE', 'PENDING', 'SUSPENDED', 'DELETED'], example: 'ACTIVE' },
          emailVerified: { type: 'boolean', example: false },
          phoneVerified: { type: 'boolean', example: false },
          avatarUrl: { type: 'string', nullable: true, example: null },
          dateOfBirth: { type: 'string', format: 'date', nullable: true, example: null },
          gender: { type: 'string', enum: ['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'], nullable: true, example: null },
          bio: { type: 'string', nullable: true, example: null },
          preferredLanguage: { type: 'string', example: 'en' },
          lastLoginAt: { type: 'string', format: 'date-time', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      UserRoleItem: {
        type: 'object',
        properties: {
          roleKey: { type: 'string', example: 'CUSTOMER' },
          status: { type: 'string', enum: ['ACTIVE', 'PENDING', 'REJECTED', 'SUSPENDED'], example: 'ACTIVE' },
          grantedAt: { type: 'string', format: 'date-time', nullable: true },
          verificationStatus: { type: 'string', nullable: true, example: 'APPROVED' },
        },
      },
      AppAuthTokens: {
        type: 'object',
        properties: {
          tokenType: { type: 'string', example: 'Bearer' },
          accessToken: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
          accessTokenExpiresIn: { type: 'integer', example: 900 },
          refreshToken: { type: 'string', example: 'r9k2p8...' },
          refreshTokenExpiresAt: { type: 'string', format: 'date-time' },
        },
      },
      AdminAuthTokens: {
        type: 'object',
        properties: {
          tokenType: { type: 'string', example: 'Bearer' },
          accessToken: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
          accessTokenExpiresIn: { type: 'integer', example: 900 },
          refreshTokenExpiresAt: { type: 'string', format: 'date-time' },
        },
      },
      AdminContext: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['ACTIVE', 'DISABLED'], example: 'ACTIVE' },
          roles: { type: 'array', items: { type: 'string' }, example: ['SUPER_ADMIN'] },
          permissions: { type: 'array', items: { type: 'string' }, example: ['users.view', 'users.manage', 'roles.review'] },
          isSuperAdmin: { type: 'boolean', example: true },
        },
      },
      Pagination: {
        type: 'object',
        properties: {
          page: { type: 'integer', example: 1 },
          pageSize: { type: 'integer', example: 20 },
          total: { type: 'integer', example: 1 },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['fullName', 'email', 'phone', 'password'],
        additionalProperties: false,
        properties: {
          fullName: { type: 'string', minLength: 2, maxLength: 150, example: 'Aarav Sen' },
          email: { type: 'string', format: 'email', maxLength: 191, example: 'aarav@example.com' },
          phone: { type: 'string', maxLength: 25, example: '9876543210' },
          password: { type: 'string', minLength: 8, maxLength: 72, example: 'Passw0rd123' },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        additionalProperties: false,
        properties: {
          email: { type: 'string', format: 'email', example: 'aarav@example.com' },
          password: { type: 'string', example: 'Passw0rd123' },
        },
      },
      GoogleLoginRequest: {
        type: 'object',
        required: ['idToken'],
        additionalProperties: false,
        properties: {
          idToken: {
            type: 'string',
            maxLength: 4096,
            description: 'Firebase ID token from the Firebase Auth SDK after a Google sign-in (getIdToken()). Not a backend token.',
            example: 'eyJhbGciOiJSUzI1NiIsImtpZCI6Ij...',
          },
        },
      },
      RefreshRequest: {
        type: 'object',
        required: ['refreshToken'],
        additionalProperties: false,
        properties: {
          refreshToken: { type: 'string', minLength: 20, maxLength: 200, example: 'r9k2p8...' },
        },
      },
      UpdateMeRequest: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        properties: {
          fullName: { type: 'string', minLength: 2, maxLength: 150, example: 'Aarav Kumar Sen' },
          avatarUrl: { type: 'string', format: 'uri', maxLength: 500, nullable: true, example: 'https://example.com/avatar.jpg' },
          dateOfBirth: { type: 'string', format: 'date', nullable: true, example: '1996-05-14' },
          gender: { type: 'string', enum: ['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED'], nullable: true, example: 'MALE' },
          bio: { type: 'string', maxLength: 2000, nullable: true, example: 'Customer in Kolkata' },
          preferredLanguage: { type: 'string', pattern: '^[a-z]{2}(-[A-Z]{2})?$', example: 'en-IN' },
        },
      },
      ChangePasswordRequest: {
        type: 'object',
        required: ['currentPassword', 'newPassword'],
        additionalProperties: false,
        properties: {
          currentPassword: { type: 'string', example: 'Passw0rd123' },
          newPassword: { type: 'string', minLength: 8, maxLength: 72, example: 'NewPass456' },
        },
      },
      RoleRequestBody: {
        type: 'object',
        required: ['roleKey'],
        additionalProperties: false,
        properties: {
          roleKey: {
            type: 'string',
            enum: ['JOB_SEEKER', 'RESTAURANT_OWNER', 'SERVICE_PROVIDER', 'SELLER', 'EMPLOYER', 'DOCTOR', 'ADVOCATE', 'RIDER'],
            example: 'SELLER',
          },
          profile: {
            type: 'object',
            description: 'Required for SERVICE_PROVIDER, SELLER, EMPLOYER, DOCTOR, ADVOCATE, and RIDER; omitted for JOB_SEEKER and RESTAURANT_OWNER.',
            additionalProperties: true,
            example: { businessName: 'Sen Traders', businessAddress: '12 MG Road, Kolkata' },
          },
        },
      },
      RoleDecisionBody: {
        type: 'object',
        required: ['decision'],
        additionalProperties: false,
        properties: {
          decision: { type: 'string', enum: ['APPROVE', 'REJECT', 'SUSPEND'], example: 'APPROVE' },
          note: { type: 'string', maxLength: 500, example: 'Documents verified' },
          barCouncilChecked: { type: 'boolean', description: 'Must be true to approve an ADVOCATE: the admin checked the enrolment with the State Bar Council.' },
        },
      },
      UserStatusBody: {
        type: 'object',
        required: ['status'],
        additionalProperties: false,
        properties: {
          status: { type: 'string', enum: ['SUSPENDED', 'ACTIVE'], example: 'SUSPENDED' },
          reason: { type: 'string', maxLength: 500, example: 'Policy violation (required when status is SUSPENDED)' },
        },
      },
      ServiceCategory: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 1 },
          parentId: { type: 'integer', nullable: true, example: null },
          categoryType: { type: 'string', enum: ['SERVICE'], example: 'SERVICE' },
          name: { type: 'string', example: 'Home Cleaning' },
          slug: { type: 'string', example: 'home-cleaning' },
          description: { type: 'string', nullable: true, example: 'Residential cleaning services' },
          icon: { type: 'string', enum: [...SERVICE_CATEGORY_ICONS, null], nullable: true, example: 'cleaning', description: 'Icon key the app draws; null = default icon' },
          sortOrder: { type: 'integer', example: 1 },
          isActive: { type: 'boolean', example: true },
        },
      },
      CreateServiceCategoryRequest: {
        type: 'object',
        required: ['name'],
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 120, example: 'Home Cleaning' },
          slug: { type: 'string', minLength: 2, maxLength: 140, example: 'home-cleaning' },
          parentId: { type: 'integer', nullable: true, example: null },
          description: { type: 'string', maxLength: 2000, nullable: true, example: 'Residential cleaning services' },
          icon: { type: 'string', enum: [...SERVICE_CATEGORY_ICONS, null], nullable: true, example: 'cleaning', description: 'Icon key the app draws; null = default icon' },
          sortOrder: { type: 'integer', minimum: 0, maximum: 100000, default: 0, example: 1 },
          isActive: { type: 'boolean', default: true, example: true },
        },
      },
      UpdateServiceCategoryRequest: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 120 },
          slug: { type: 'string', minLength: 2, maxLength: 140 },
          parentId: { type: 'integer', nullable: true },
          description: { type: 'string', maxLength: 2000, nullable: true },
          icon: { type: 'string', enum: [...SERVICE_CATEGORY_ICONS, null], nullable: true, example: 'cleaning', description: 'Icon key the app draws; null = default icon' },
          sortOrder: { type: 'integer', minimum: 0, maximum: 100000 },
          isActive: { type: 'boolean' },
        },
      },
      CategoryStatusRequest: {
        type: 'object',
        required: ['isActive'],
        additionalProperties: false,
        properties: {
          isActive: { type: 'boolean', example: false },
        },
      },
      ServiceCatalogItem: {
        type: 'object',
        properties: {
          publicId: { type: 'string', format: 'uuid', example: '22222222-2222-4222-8222-222222222222' },
          categoryId: { type: 'integer', example: 1 },
          name: { type: 'string', example: 'AC Repair & Servicing' },
          slug: { type: 'string', example: 'ac-repair-servicing' },
          description: { type: 'string', nullable: true, example: 'Split and window AC servicing' },
          imageUrl: { type: 'string', format: 'uri', nullable: true, example: 'https://example.com/ac.jpg' },
          pricingType: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'], example: 'FIXED' },
          price: { type: 'string', nullable: true, example: '499.00' },
          currency: { type: 'string', example: 'INR' },
          status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'], example: 'ACTIVE' },
          isPublished: { type: 'boolean', example: true },
          publishedAt: { type: 'string', format: 'date-time', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateServiceRequest: {
        type: 'object',
        required: ['name', 'categoryId'],
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 180, example: 'AC Repair & Servicing' },
          categoryId: { type: 'integer', minimum: 1, example: 1 },
          slug: { type: 'string', minLength: 2, maxLength: 200, example: 'ac-repair-servicing' },
          description: { type: 'string', maxLength: 10000, nullable: true, example: 'Split and window AC servicing' },
          includedServices: { type: 'array', maxItems: 50, nullable: true, items: { type: 'string', minLength: 1, maxLength: 300 }, example: ['AC inspection', 'Basic servicing'] },
          excludedServices: { type: 'array', maxItems: 50, nullable: true, items: { type: 'string', minLength: 1, maxLength: 300 }, example: ['Spare parts', 'Gas refill'] },
          additionalCharges: {
            type: 'array',
            maxItems: 50,
            nullable: true,
            items: {
              type: 'object',
              required: ['title'],
              additionalProperties: false,
              properties: { title: { type: 'string', minLength: 1, maxLength: 150 }, description: { type: 'string', maxLength: 500, nullable: true } },
            },
            example: [{ title: 'Gas Refill', description: 'Gas refill is charged separately' }],
          },
          termsAndConditions: { type: 'string', maxLength: 10000, nullable: true, example: 'Warranty applies for 15 days on service labour.' },
          serviceInstructions: { type: 'string', maxLength: 10000, nullable: true, example: 'Ensure power and water supply are available.' },
          imageUrl: { type: 'string', format: 'uri', maxLength: 500, nullable: true, example: 'https://example.com/ac.jpg' },
          pricingType: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'], default: 'QUOTE', example: 'FIXED' },
          price: { type: 'string', nullable: true, example: '499.00' },
          currency: { type: 'string', default: 'INR', example: 'INR' },
          status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE', example: 'ACTIVE' },
          isPublished: { type: 'boolean', default: false, example: false },
        },
      },
      UpdateServiceRequest: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 180 },
          categoryId: { type: 'integer', minimum: 1 },
          slug: { type: 'string', minLength: 2, maxLength: 200 },
          description: { type: 'string', maxLength: 10000, nullable: true },
          includedServices: { type: 'array', maxItems: 50, nullable: true, items: { type: 'string', minLength: 1, maxLength: 300 } },
          excludedServices: { type: 'array', maxItems: 50, nullable: true, items: { type: 'string', minLength: 1, maxLength: 300 } },
          additionalCharges: {
            type: 'array',
            maxItems: 50,
            nullable: true,
            items: {
              type: 'object',
              required: ['title'],
              additionalProperties: false,
              properties: { title: { type: 'string', minLength: 1, maxLength: 150 }, description: { type: 'string', maxLength: 500, nullable: true } },
            },
          },
          termsAndConditions: { type: 'string', maxLength: 10000, nullable: true },
          serviceInstructions: { type: 'string', maxLength: 10000, nullable: true },
          imageUrl: { type: 'string', format: 'uri', maxLength: 500, nullable: true },
          pricingType: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'] },
          price: { type: 'string', nullable: true },
          currency: { type: 'string' },
          status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] },
          isPublished: { type: 'boolean' },
        },
      },
      ServiceStatusRequest: {
        type: 'object',
        required: ['status'],
        additionalProperties: false,
        properties: {
          status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'], example: 'INACTIVE' },
        },
      },
      ServicePublishRequest: {
        type: 'object',
        required: ['isPublished'],
        additionalProperties: false,
        properties: {
          isPublished: { type: 'boolean', example: true },
        },
      },
      CatalogServiceSummary: {
        type: 'object',
        description: 'A catalog service as seen from a listing. `defaultPricing` is the Admin reference price, never the provider price.',
        properties: {
          publicId: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'AC Repair & Servicing' },
          slug: { type: 'string' },
          status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] },
          isPublished: { type: 'boolean' },
          category: {
            type: 'object',
            nullable: true,
            properties: { id: { type: 'integer' }, name: { type: 'string' }, isActive: { type: 'boolean' } },
          },
          defaultPricing: {
            type: 'object',
            properties: {
              pricingType: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'] },
              price: { type: 'string', nullable: true, example: '499.00' },
              currency: { type: 'string', example: 'INR' },
            },
          },
          eligibleForListings: { type: 'boolean', description: 'ACTIVE + published + active SERVICE category' },
          unavailableReasons: {
            type: 'array',
            items: { type: 'string', enum: ['CATALOG_INACTIVE', 'CATALOG_UNPUBLISHED', 'CATEGORY_INACTIVE', 'CATEGORY_NOT_SERVICE'] },
          },
        },
      },
      ServiceListing: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 12 },
          title: { type: 'string', example: 'AC servicing by Ravi' },
          slug: { type: 'string' },
          description: { type: 'string' },
          serviceType: { type: 'string', enum: ['LOCAL', 'LEGAL'] },
          status: { type: 'string', enum: ['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'REJECTED', 'PAUSED', 'ARCHIVED'] },
          pricing: {
            type: 'object',
            description: "The provider's own pricing.",
            properties: {
              pricingModel: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'] },
              basePrice: { type: 'string', nullable: true, example: '450.00' },
              currency: { type: 'string', example: 'INR' },
            },
          },
          location: {
            type: 'object',
            properties: {
              latitude: { type: 'number', nullable: true },
              longitude: { type: 'number', nullable: true },
              serviceRadiusKm: { type: 'number', example: 10 },
            },
          },
          approval: {
            type: 'object',
            properties: {
              note: { type: 'string', nullable: true },
              approvedAt: { type: 'string', format: 'date-time', nullable: true },
              everApproved: { type: 'boolean' },
            },
          },
          catalog: { $ref: '#/components/schemas/CatalogServiceSummary' },
          provider: {
            type: 'object',
            description: 'Admin responses only.',
            properties: {
              providerId: { type: 'integer' },
              userPublicId: { type: 'string', format: 'uuid', nullable: true },
              fullName: { type: 'string', nullable: true },
              verificationStatus: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'] },
            },
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateServiceListingRequest: {
        type: 'object',
        required: ['servicePublicId', 'pricingModel'],
        additionalProperties: false,
        properties: {
          servicePublicId: { type: 'string', format: 'uuid', description: 'An ACTIVE, published catalog service' },
          title: { type: 'string', minLength: 3, maxLength: 180, description: 'Defaults to the catalog service name' },
          description: { type: 'string', minLength: 1, maxLength: 10000, description: 'Defaults to the catalog description' },
          serviceType: { type: 'string', enum: ['LOCAL', 'LEGAL'], default: 'LOCAL' },
          pricingModel: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'], example: 'FIXED' },
          basePrice: {
            type: 'string',
            nullable: true,
            example: '450.00',
            description: 'Required for FIXED/HOURLY, optional for QUOTE, not allowed for FREE. Never taken from the catalog.',
          },
          latitude: { type: 'number', minimum: -90, maximum: 90, nullable: true },
          longitude: { type: 'number', minimum: -180, maximum: 180, nullable: true },
          serviceRadiusKm: {
            type: 'number',
            exclusiveMinimum: true,
            minimum: 0,
            maximum: 200,
            description: 'Coverage radius. Omitted: the Admin default (`defaultRadiusKm`, provider coverage settings). Above the current Admin maximum: 400 COVERAGE_RADIUS_ABOVE_MAXIMUM.',
          },
        },
      },
      UpdateServiceListingRequest: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        description: 'The catalog service cannot be changed. Editing a PUBLISHED, PAUSED or REJECTED listing sends it back to PENDING_APPROVAL.',
        properties: {
          title: { type: 'string', minLength: 3, maxLength: 180 },
          description: { type: 'string', minLength: 1, maxLength: 10000 },
          serviceType: { type: 'string', enum: ['LOCAL', 'LEGAL'] },
          pricingModel: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'] },
          basePrice: { type: 'string', nullable: true },
          latitude: { type: 'number', minimum: -90, maximum: 90, nullable: true },
          longitude: { type: 'number', minimum: -180, maximum: 180, nullable: true },
          serviceRadiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200, description: 'Must be within the current Admin maximum (else 400 COVERAGE_RADIUS_ABOVE_MAXIMUM)' },
        },
      },
      ServiceListingStatusRequest: {
        type: 'object',
        required: ['action'],
        additionalProperties: false,
        properties: {
          action: {
            type: 'string',
            enum: ['PAUSE', 'RESUME', 'SUBMIT', 'ARCHIVE'],
            description:
              'PAUSE: PUBLISHED→PAUSED. RESUME: PAUSED→PUBLISHED (only if Admin-approved before and the catalog service is available). SUBMIT: DRAFT/REJECTED/ARCHIVED→PENDING_APPROVAL. ARCHIVE: any other status→ARCHIVED.',
          },
        },
      },
      ServiceListingDecisionRequest: {
        type: 'object',
        required: ['decision'],
        additionalProperties: false,
        properties: {
          decision: {
            type: 'string',
            enum: ['APPROVE', 'REJECT'],
            description: 'APPROVE: PENDING_APPROVAL→PUBLISHED. REJECT: PENDING_APPROVAL/PUBLISHED/PAUSED→REJECTED (deactivates a live listing).',
          },
          note: { type: 'string', maxLength: 500, description: 'Required for REJECT' },
        },
      },
      PublicServiceCategory: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 2 },
          parentId: { type: 'integer', nullable: true },
          name: { type: 'string', example: 'AC Repair' },
          slug: { type: 'string', example: 'ac-repair' },
          description: { type: 'string', nullable: true },
          icon: { type: 'string', nullable: true, example: 'ac-repair', description: 'Icon key the app draws; null = default icon' },
          sortOrder: { type: 'integer', example: 1 },
          serviceCount: { type: 'integer', example: 1, description: 'ACTIVE, published services in this category' },
        },
      },
      PublicService: {
        type: 'object',
        description: 'No price: customers see each provider\'s own price in provider discovery.',
        properties: {
          publicId: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'AC Repair & Servicing' },
          slug: { type: 'string', example: 'ac-repair-servicing' },
          description: { type: 'string', nullable: true },
          includedServices: { type: 'array', items: { type: 'string' }, example: ['AC inspection', 'Basic servicing'] },
          excludedServices: { type: 'array', items: { type: 'string' }, example: ['Spare parts', 'Gas refill'] },
          additionalCharges: {
            type: 'array',
            items: {
              type: 'object',
              properties: { title: { type: 'string' }, description: { type: 'string', nullable: true } },
            },
            example: [{ title: 'Gas Refill', description: 'Gas refill is charged separately' }],
          },
          termsAndConditions: { type: 'string', nullable: true },
          serviceInstructions: { type: 'string', nullable: true },
          imageUrl: { type: 'string', nullable: true },
          pricingType: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'], nullable: true },
          status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] },
          isPublished: { type: 'boolean' },
          category: {
            type: 'object',
            properties: { id: { type: 'integer' }, name: { type: 'string' }, slug: { type: 'string' } },
          },
        },
      },
      ServiceArea: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 3 },
          label: { type: 'string', nullable: true, example: 'Home' },
          city: { type: 'string', nullable: true, example: 'Kolkata' },
          postalCode: { type: 'string', nullable: true, example: '700001' },
          latitude: { type: 'number', example: 22.5726 },
          longitude: { type: 'number', example: 88.3639 },
          radiusKm: { type: 'number', example: 15 },
        },
      },
      CreateServiceAreaRequest: {
        type: 'object',
        required: ['latitude', 'longitude', 'radiusKm'],
        additionalProperties: false,
        properties: {
          label: { type: 'string', maxLength: 120, nullable: true },
          city: { type: 'string', maxLength: 100, nullable: true },
          postalCode: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$', nullable: true },
          latitude: { type: 'number', minimum: -90, maximum: 90, description: 'At most 7 decimals; (0, 0) is rejected' },
          longitude: { type: 'number', minimum: -180, maximum: 180, description: 'At most 7 decimals' },
          radiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200, description: 'At most 2 decimals' },
        },
      },
      UpdateServiceAreaRequest: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        properties: {
          label: { type: 'string', maxLength: 120, nullable: true },
          city: { type: 'string', maxLength: 100, nullable: true },
          postalCode: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$', nullable: true },
          latitude: { type: 'number', minimum: -90, maximum: 90 },
          longitude: { type: 'number', minimum: -180, maximum: 180 },
          radiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200 },
        },
      },
      CustomerAddress: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 12, description: 'Use as `addressId` in provider discovery' },
          label: { type: 'string', enum: ['HOME', 'WORK', 'OTHER'], example: 'HOME' },
          recipientName: { type: 'string', nullable: true, example: 'Ramesh Das' },
          phone: { type: 'string', nullable: true, example: '+919876543210' },
          addressLine1: { type: 'string', example: '12, MG Road', description: 'House / building + street / road' },
          addressLine2: { type: 'string', nullable: true, example: 'Salt Lake Sector V', description: 'Area / locality' },
          landmark: { type: 'string', nullable: true, example: 'City Centre' },
          city: { type: 'string', example: 'Kolkata' },
          district: { type: 'string', nullable: true, example: 'North 24 Parganas' },
          state: { type: 'string', example: 'West Bengal' },
          postalCode: { type: 'string', nullable: true, example: '700091' },
          countryCode: { type: 'string', example: 'IN' },
          latitude: { type: 'number', nullable: true, example: 22.5726 },
          longitude: { type: 'number', nullable: true, example: 88.3639 },
          hasLocation: { type: 'boolean', example: true, description: 'false = cannot be used for provider discovery' },
          formattedAddress: {
            type: 'string',
            example: '12, MG Road, Salt Lake Sector V, Near City Centre, Kolkata, North 24 Parganas, West Bengal 700091',
            description: 'Built by the server from the saved fields (read-only)',
          },
          isDefault: { type: 'boolean', example: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateCustomerAddressRequest: {
        type: 'object',
        required: ['addressLine1', 'city', 'state'],
        additionalProperties: false,
        properties: {
          label: { type: 'string', enum: ['HOME', 'WORK', 'OTHER'], default: 'OTHER', description: 'Case-insensitive' },
          recipientName: { type: 'string', maxLength: 150, nullable: true },
          phone: { type: 'string', maxLength: 25, nullable: true, example: '9876543210', description: 'Indian mobile number; stored as +91XXXXXXXXXX' },
          addressLine1: { type: 'string', minLength: 1, maxLength: 255, description: 'Not empty or whitespace only' },
          addressLine2: { type: 'string', maxLength: 255, nullable: true },
          landmark: { type: 'string', maxLength: 150, nullable: true },
          city: { type: 'string', minLength: 1, maxLength: 100 },
          district: { type: 'string', maxLength: 100, nullable: true },
          state: { type: 'string', minLength: 1, maxLength: 100 },
          postalCode: { type: 'string', nullable: true, description: 'IN: 6-digit PIN code not starting with 0. Other countries: 2-12 letters, digits, spaces or hyphens.' },
          countryCode: { type: 'string', pattern: '^[A-Za-z]{2}$', default: 'IN' },
          latitude: { type: 'number', minimum: -90, maximum: 90, nullable: true, description: 'Send with longitude (both numbers or both null). At most 7 decimals; (0, 0) is rejected.' },
          longitude: { type: 'number', minimum: -180, maximum: 180, nullable: true },
          isDefault: { type: 'boolean', description: 'true = make this the default. The first address is always the default.' },
        },
      },
      UpdateCustomerAddressRequest: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        description: 'Partial update: fields not sent are kept. `isDefault` is not accepted here (use PATCH /api/customer/addresses/{addressId}/default). Send latitude and longitude together; both null removes the location.',
        properties: {
          label: { type: 'string', enum: ['HOME', 'WORK', 'OTHER'] },
          recipientName: { type: 'string', maxLength: 150, nullable: true },
          phone: { type: 'string', maxLength: 25, nullable: true },
          addressLine1: { type: 'string', minLength: 1, maxLength: 255 },
          addressLine2: { type: 'string', maxLength: 255, nullable: true },
          landmark: { type: 'string', maxLength: 150, nullable: true },
          city: { type: 'string', minLength: 1, maxLength: 100 },
          district: { type: 'string', maxLength: 100, nullable: true },
          state: { type: 'string', minLength: 1, maxLength: 100 },
          postalCode: { type: 'string', nullable: true },
          countryCode: { type: 'string', pattern: '^[A-Za-z]{2}$' },
          latitude: { type: 'number', minimum: -90, maximum: 90, nullable: true },
          longitude: { type: 'number', minimum: -180, maximum: 180, nullable: true },
        },
      },
      BookingPricing: {
        type: 'object',
        properties: {
          pricingModel: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'] },
          listedPrice: { type: 'string', nullable: true, example: '500.00', description: 'The listing price at booking time (HOURLY: rate; FREE: 0.00; QUOTE: null). Not a payable amount.' },
          currency: { type: 'string', example: 'INR' },
          quotedAmount: { type: 'string', nullable: true, description: 'Price accepted by the customer (QUOTE bookings)' },
          finalAmount: { type: 'string', nullable: true, description: 'Total to pay in cash, written by the provider when completing; null before' },
          note: { type: 'string', example: 'Listed price at booking time.' },
        },
      },
      BookingService: {
        type: 'object',
        description: 'From the service snapshot taken at booking time',
        properties: {
          publicId: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'AC Repair' },
          category: { type: 'object', nullable: true, properties: { name: { type: 'string', example: 'Home Appliances' } } },
          listingTitle: { type: 'string', example: 'Split AC service and gas refill' },
        },
      },
      BookingAddress: {
        type: 'object',
        description: 'Address snapshot taken at booking time (never changes afterwards)',
        properties: {
          label: { type: 'string', nullable: true, example: 'HOME' },
          contactName: { type: 'string', example: 'Asha Roy', description: 'recipientName of the address, else the account name' },
          contactPhone: { type: 'string', nullable: true, example: '+919876543210', description: 'phone of the address, else the account phone' },
          addressLine1: { type: 'string', example: '12, MG Road' },
          addressLine2: { type: 'string', nullable: true, example: 'Salt Lake Sector V' },
          landmark: { type: 'string', nullable: true },
          city: { type: 'string', example: 'Kolkata' },
          district: { type: 'string', nullable: true },
          state: { type: 'string', example: 'West Bengal' },
          postalCode: { type: 'string', nullable: true, example: '700091' },
          countryCode: { type: 'string', example: 'IN' },
          latitude: { type: 'number', example: 22.5726 },
          longitude: { type: 'number', example: 88.3639 },
          formattedAddress: { type: 'string', example: '12, MG Road, Salt Lake Sector V, Kolkata, West Bengal 700091' },
        },
      },
      CustomerBooking: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 41 },
          bookingCode: { type: 'string', example: 'PBS-7K2M-Q9XA-4T', description: 'Reference to show to the customer and support' },
          status: { type: 'string', enum: ['REQUESTED', 'ACCEPTED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED'] },
          statusReason: { type: 'string', nullable: true, description: 'Rejection or cancellation reason' },
          respondedAt: { type: 'string', format: 'date-time', nullable: true },
          cancelledAt: { type: 'string', format: 'date-time', nullable: true },
          cancelledBy: { type: 'string', enum: ['CUSTOMER', 'PROVIDER', 'ADMIN', 'SYSTEM'], nullable: true },
          scheduledAt: { type: 'string', format: 'date-time', description: 'UTC' },
          service: { $ref: '#/components/schemas/BookingService' },
          provider: {
            type: 'object',
            properties: {
              publicId: { type: 'string', format: 'uuid' },
              displayName: { type: 'string' },
              phone: { type: 'string', nullable: true, example: '+919876543210', description: 'Only once ACCEPTED (also IN_PROGRESS / COMPLETED / DISPUTED); otherwise null' },
            },
          },
          address: { $ref: '#/components/schemas/BookingAddress' },
          pricing: { $ref: '#/components/schemas/BookingPricing' },
          customerNote: { type: 'string', nullable: true },
          payment: {
            type: 'object',
            nullable: true,
            description: 'Null until there is something to pay',
            properties: {
              method: { type: 'string', enum: ['CASH'] },
              status: { type: 'string', enum: ['PENDING', 'PAID'] },
              amount: { type: 'string', example: '650.00' },
              paidAt: { type: 'string', format: 'date-time', nullable: true },
            },
          },
          quote: {
            type: 'object',
            nullable: true,
            description: 'Latest quote of a QUOTE booking; detail only',
            properties: {
              id: { type: 'integer' },
              amount: { type: 'string', example: '900.00' },
              details: { type: 'string', nullable: true },
              status: { type: 'string', enum: ['PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN'] },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
          review: {
            type: 'object',
            nullable: true,
            description: 'Detail only',
            properties: { rating: { type: 'integer' }, comment: { type: 'string', nullable: true }, createdAt: { type: 'string', format: 'date-time' } },
          },
          canCancel: { type: 'boolean' },
          canReschedule: { type: 'boolean' },
          canChat: { type: 'boolean', description: 'Detail only: messages can be sent now' },
          unreadMessages: { type: 'integer', description: 'Detail only' },
          canDecideQuote: { type: 'boolean', description: 'Detail only' },
          canTrackProvider: { type: 'boolean' },
          canReview: { type: 'boolean', description: 'Detail only' },
          canDispute: { type: 'boolean', description: 'Detail only' },
          cancelDeadline: { type: 'string', format: 'date-time', nullable: true, description: 'ACCEPTED bookings: last moment to cancel' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      ProviderBooking: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 41 },
          bookingCode: { type: 'string', example: 'PBS-7K2M-Q9XA-4T' },
          status: { type: 'string', enum: ['REQUESTED', 'ACCEPTED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED'] },
          statusReason: { type: 'string', nullable: true },
          respondedAt: { type: 'string', format: 'date-time', nullable: true },
          cancelledAt: { type: 'string', format: 'date-time', nullable: true },
          cancelledBy: { type: 'string', nullable: true },
          scheduledAt: { type: 'string', format: 'date-time' },
          service: { $ref: '#/components/schemas/BookingService' },
          customer: {
            type: 'object',
            description: 'Before acceptance: `{ name: <first name> }`. Once accepted: `{ name, phone }`.',
            properties: { name: { type: 'string', nullable: true }, phone: { type: 'string', nullable: true } },
          },
          address: { allOf: [{ $ref: '#/components/schemas/BookingAddress' }], nullable: true, description: 'Only once ACCEPTED (also IN_PROGRESS / COMPLETED / DISPUTED); otherwise null' },
          area: {
            type: 'object',
            nullable: true,
            description: 'Area only, while not accepted',
            properties: {
              locality: { type: 'string', nullable: true },
              city: { type: 'string' },
              district: { type: 'string', nullable: true },
              state: { type: 'string' },
              postalCode: { type: 'string', nullable: true },
              countryCode: { type: 'string' },
            },
          },
          pricing: { $ref: '#/components/schemas/BookingPricing' },
          customerNote: { type: 'string', nullable: true },
          payment: {
            type: 'object',
            nullable: true,
            description: 'Null until there is something to pay',
            properties: {
              method: { type: 'string', enum: ['CASH'] },
              status: { type: 'string', enum: ['PENDING', 'PAID'] },
              amount: { type: 'string', example: '650.00' },
              paidAt: { type: 'string', format: 'date-time', nullable: true },
            },
          },
          quote: {
            type: 'object',
            nullable: true,
            description: 'Latest quote of a QUOTE booking; detail only',
            properties: {
              id: { type: 'integer' },
              amount: { type: 'string', example: '900.00' },
              details: { type: 'string', nullable: true },
              status: { type: 'string', enum: ['PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN'] },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
          review: {
            type: 'object',
            nullable: true,
            description: 'Detail only',
            properties: { rating: { type: 'integer' }, comment: { type: 'string', nullable: true }, createdAt: { type: 'string', format: 'date-time' } },
          },
          canMarkCashReceived: { type: 'boolean' },
          canChat: { type: 'boolean', description: 'Detail only: messages can be sent now' },
          unreadMessages: { type: 'integer', description: 'Detail only' },
          canSendQuote: { type: 'boolean' },
          canAccept: { type: 'boolean' },
          canReject: { type: 'boolean' },
          canStart: { type: 'boolean' },
          canShareLocation: { type: 'boolean' },
          canUpdateProgress: { type: 'boolean' },
          canComplete: { type: 'boolean' },
          canCancel: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateBookingRequest: {
        type: 'object',
        required: ['providerPublicId', 'addressId', 'scheduledAt'],
        additionalProperties: false,
        description: 'No price, customer, listing or status fields: they are rejected (400). The customer is the signed-in user; the listing and price come from the server.',
        properties: {
          providerPublicId: { type: 'string', format: 'uuid', description: '`provider.publicId` from the discovery results' },
          addressId: { type: 'integer', minimum: 1, description: 'One of your saved addresses, with a map location' },
          scheduledAt: { type: 'string', format: 'date-time', example: '2026-12-20T10:30:00+05:30', description: 'With a time zone; 30 minutes to 30 days from now (configurable)' },
          customerNote: { type: 'string', maxLength: 1000, nullable: true, example: 'AC is not cooling' },
          idempotencyKey: {
            type: 'string',
            pattern: '^[A-Za-z0-9_-]{8,64}$',
            description: 'Recommended: a new random key per "Book" tap. Repeating the same request with the same key returns the existing booking (200, `created: false`).',
          },
        },
      },
      AdminBookingPerson: {
        type: 'object',
        description: 'Public id and name only (no account phone, email or login data). A deleted account: `deleted: true`, `fullName: null`.',
        properties: {
          publicId: { type: 'string', format: 'uuid', nullable: true },
          fullName: { type: 'string', nullable: true },
          deleted: { type: 'boolean' },
        },
      },
      AdminBookingListItem: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 12 },
          bookingCode: { type: 'string', example: 'PBS-7KQ2-M9XD-4F' },
          status: { type: 'string', enum: ['REQUESTED', 'ACCEPTED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED'], description: '`REQUESTED` is shown as "Pending"' },
          scheduledAt: { type: 'string', format: 'date-time' },
          service: {
            type: 'object',
            nullable: true,
            properties: {
              publicId: { type: 'string', format: 'uuid', nullable: true },
              name: { type: 'string', nullable: true },
              categoryName: { type: 'string', nullable: true },
              listingTitle: { type: 'string', nullable: true },
              source: { type: 'string', enum: ['snapshot', 'catalog'], description: '`snapshot`: as booked. `catalog`: an older booking without a snapshot (live catalog name).' },
            },
          },
          customer: { $ref: '#/components/schemas/AdminBookingPerson' },
          provider: {
            allOf: [{ $ref: '#/components/schemas/AdminBookingPerson' }],
            properties: { displayName: { type: 'string', nullable: true }, verificationStatus: { type: 'string', nullable: true } },
          },
          pricing: {
            type: 'object',
            properties: {
              pricingModel: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'] },
              listedPrice: { type: 'string', nullable: true, example: '499.00' },
              currency: { type: 'string', example: 'INR' },
              quotedAmount: { type: 'string', nullable: true },
              finalAmount: { type: 'string', nullable: true },
            },
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      AdminBookingEvent: {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          eventType: { type: 'string', example: 'BOOKING_ACCEPTED' },
          fromStatus: { type: 'string', nullable: true },
          toStatus: { type: 'string' },
          actorRole: { type: 'string', nullable: true, example: 'SERVICE_PROVIDER' },
          actor: {
            nullable: true,
            allOf: [{ $ref: '#/components/schemas/AdminBookingPerson' }],
            description: '`null` for SYSTEM events. A removed or deleted account: `deleted: true`.',
          },
          reason: { type: 'string', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
        },
      },
      AdminBookingDetail: {
        type: 'object',
        properties: {
          booking: {
            allOf: [{ $ref: '#/components/schemas/AdminBookingListItem' }],
            properties: {
              statusReason: { type: 'string', nullable: true },
              respondedAt: { type: 'string', format: 'date-time', nullable: true },
              cancelledAt: { type: 'string', format: 'date-time', nullable: true },
              cancelledBy: { type: 'string', enum: ['CUSTOMER', 'PROVIDER', 'ADMIN', 'SYSTEM'], nullable: true },
              customerNote: { type: 'string', nullable: true },
            },
          },
          serviceSnapshot: {
            type: 'object',
            nullable: true,
            description: 'The service as it was booked (never the live catalog). `null` for bookings made before snapshots existed.',
          },
          addressSnapshot: {
            type: 'object',
            nullable: true,
            description: 'The address chosen for the visit, as it was at booking time: label, contactName, contactPhone, addressLine1, addressLine2 (locality), landmark, city, district, state, postalCode, countryCode, latitude, longitude, formattedAddress, capturedAt.',
          },
          events: { type: 'array', items: { $ref: '#/components/schemas/AdminBookingEvent' }, description: 'Oldest first. Read-only.' },
        },
      },
      ServiceBookingSettingsView: {
        type: 'object',
        properties: {
          settings: {
            type: 'object',
            description: 'Effective values',
            properties: {
              minLeadMinutes: { type: 'integer', example: 30 },
              maxAdvanceDays: { type: 'integer', example: 30 },
              cancelCutoffMinutes: { type: 'integer', example: 60 },
              maxOpenRequests: { type: 'integer', example: 10 },
            },
          },
          source: { type: 'string', enum: ['stored', 'default'] },
          invalidStoredValue: { type: 'boolean', description: 'true: the stored value is invalid and not used (defaults apply); saving replaces it' },
          defaults: { type: 'object' },
          limits: { type: 'object', example: { cancelCutoffMinutes: { min: 0, max: 10080 } } },
          editableKeys: { type: 'array', items: { type: 'string' }, example: ['cancelCutoffMinutes'] },
          pendingCancellationAllowed: { type: 'boolean', description: 'Fixed rule: a pending (REQUESTED) booking can always be cancelled by the customer' },
          version: { type: 'string', example: 'default', description: 'Send back as `expectedVersion` when saving' },
          updatedAt: { type: 'string', format: 'date-time', nullable: true },
          updatedBy: { type: 'object', nullable: true, properties: { fullName: { type: 'string' } } },
          canEdit: { type: 'boolean', description: 'true for a Super Admin' },
        },
      },
      ServiceBookingSettingsUpdate: {
        type: 'object',
        required: ['cancelCutoffMinutes', 'expectedVersion'],
        additionalProperties: false,
        properties: {
          cancelCutoffMinutes: { type: 'integer', minimum: 0, maximum: 10080, example: 90, description: 'Minutes before the start until which the customer can cancel an ACCEPTED booking' },
          expectedVersion: { type: 'string', example: 'default', description: '`version` from the GET. A newer saved value answers 409 `SETTINGS_CHANGED`.' },
        },
      },
      ProviderCoverageSettings: {
        type: 'object',
        required: ['defaultRadiusKm', 'maxRadiusKm', 'maxAreasPerListing', 'allowProviderCoverageUpdatesAfterApproval'],
        properties: {
          defaultRadiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200, example: 10, description: 'Radius of a new listing when the provider chose none. Cannot be greater than maxRadiusKm.' },
          maxRadiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200, example: 50, description: 'Largest listing / Additional Service Area radius a provider may save' },
          maxAreasPerListing: { type: 'integer', minimum: 0, maximum: 20, example: 5, description: 'Additional Service Areas per listing (0 = none)' },
          allowProviderCoverageUpdatesAfterApproval: { type: 'boolean', example: true, description: 'false: approved providers cannot change Base Location, radius or areas' },
        },
      },
      ProviderCoverageSettingsView: {
        type: 'object',
        properties: {
          settings: { $ref: '#/components/schemas/ProviderCoverageSettings' },
          source: { type: 'string', enum: ['stored', 'default'] },
          invalidStoredValue: {
            type: 'array',
            nullable: true,
            items: { $ref: '#/components/schemas/ValidationDetail' },
            description: 'Set when the stored value is invalid and not used (defaults apply); saving replaces it',
          },
          defaults: { $ref: '#/components/schemas/ProviderCoverageSettings' },
          limits: { type: 'object', example: { radiusKm: { min: 0.01, max: 200 }, maxAreasPerListing: { min: 0, max: 20 } } },
          rules: { type: 'array', items: { type: 'string' } },
          version: { type: 'string', example: 'default', description: 'Send back as `expectedVersion` when saving' },
          updatedAt: { type: 'string', format: 'date-time', nullable: true },
          updatedBy: { type: 'object', nullable: true, properties: { fullName: { type: 'string' } } },
          canEdit: { type: 'boolean', description: 'true for a Super Admin' },
        },
      },
      ProviderCoverageSettingsUpdate: {
        type: 'object',
        required: ['defaultRadiusKm', 'maxRadiusKm', 'maxAreasPerListing', 'allowProviderCoverageUpdatesAfterApproval', 'expectedVersion'],
        additionalProperties: false,
        description: 'The complete settings object. defaultRadiusKm <= maxRadiusKm. Radii: at most 2 decimals.',
        properties: {
          defaultRadiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200, example: 10 },
          maxRadiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200, example: 50 },
          maxAreasPerListing: { type: 'integer', minimum: 0, maximum: 20, example: 5 },
          allowProviderCoverageUpdatesAfterApproval: { type: 'boolean', example: true },
          expectedVersion: { type: 'string', example: 'default', description: '`version` from the GET. A newer saved value answers 409 `SETTINGS_CHANGED`.' },
        },
      },
      CoverageRadiusCorrectionRequest: {
        type: 'object',
        required: ['coverageRadiusKm'],
        additionalProperties: false,
        properties: {
          coverageRadiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200, example: 25, description: 'Must be within the current maximum. At most 2 decimals.' },
          note: { type: 'string', maxLength: 500, description: 'Stored in the audit log' },
        },
      },
      ProviderBaseLocation: {
        type: 'object',
        properties: {
          latitude: { type: 'number', nullable: true, example: 22.5726 },
          longitude: { type: 'number', nullable: true, example: 88.3639 },
          locality: { type: 'string', nullable: true, example: 'Salt Lake Sector V' },
          city: { type: 'string', nullable: true, example: 'Kolkata' },
          district: { type: 'string', nullable: true, example: 'North 24 Parganas' },
          state: { type: 'string', nullable: true, example: 'West Bengal' },
          postalCode: { type: 'string', nullable: true, example: '700091' },
          countryCode: { type: 'string', nullable: true, example: 'IN' },
          isSet: { type: 'boolean', description: 'true when a valid coordinate pair is saved' },
          updatedAt: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      BaseLocationRequest: {
        type: 'object',
        required: ['latitude', 'longitude'],
        additionalProperties: false,
        description: 'Replaces the whole Base Location (omitted text fields become empty). Latitude and longitude are required together; (0, 0) is rejected.',
        properties: {
          latitude: { type: 'number', minimum: -90, maximum: 90, description: 'At most 7 decimals' },
          longitude: { type: 'number', minimum: -180, maximum: 180, description: 'At most 7 decimals' },
          locality: { type: 'string', maxLength: 150, nullable: true },
          city: { type: 'string', maxLength: 100, nullable: true },
          district: { type: 'string', maxLength: 100, nullable: true },
          state: { type: 'string', maxLength: 100, nullable: true },
          postalCode: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$', nullable: true },
          countryCode: { type: 'string', pattern: '^[A-Za-z]{2}$', nullable: true, description: 'Stored upper-case' },
        },
      },
      CoverageArea: {
        type: 'object',
        description: 'An Additional Service Area: a circle. areaType and the names are descriptive labels only, never a locality or PIN-code boundary.',
        properties: {
          id: { type: 'integer', example: 101 },
          areaType: { type: 'string', enum: ['LOCALITY', 'PIN_CODE', 'CITY'], nullable: true },
          label: { type: 'string', nullable: true, example: 'Salt Lake' },
          city: { type: 'string', nullable: true },
          postalCode: { type: 'string', nullable: true },
          latitude: { type: 'number', example: 22.58 },
          longitude: { type: 'number', example: 88.42 },
          radiusKm: { type: 'number', example: 3 },
          shape: { type: 'string', enum: ['CIRCLE'] },
          createdAt: { type: 'string', format: 'date-time', nullable: true },
          updatedAt: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      AdminCoverageArea: {
        type: 'object',
        description: 'An Additional Service Area (or a legacy provider-wide area) as the Admin sees it. A circle: the names are descriptive labels only, never a locality or PIN-code boundary.',
        properties: {
          id: { type: 'integer', example: 101, description: 'The area id the provider area APIs use' },
          listingId: { type: 'integer', nullable: true, example: 12, description: 'null for a legacy provider-wide area' },
          areaType: { type: 'string', enum: ['LOCALITY', 'PIN_CODE', 'CITY'], nullable: true },
          descriptiveValue: { type: 'string', nullable: true, example: 'Salt Lake Sector V', description: 'LOCALITY: label, PIN_CODE: postalCode, CITY: city' },
          label: { type: 'string', nullable: true },
          city: { type: 'string', nullable: true },
          postalCode: { type: 'string', nullable: true },
          centre: { type: 'object', properties: { latitude: { type: 'number', example: 22.59 }, longitude: { type: 'number', example: 88.41 } } },
          radiusKm: { type: 'number', example: 5 },
          radiusStatus: { type: 'string', enum: ['WITHIN_MAXIMUM', 'ABOVE_MAXIMUM'] },
          shape: { type: 'string', enum: ['CIRCLE'] },
          createdAt: { type: 'string', format: 'date-time', nullable: true },
          updatedAt: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      AdminCoverageListing: {
        type: 'object',
        properties: {
          listingId: { type: 'integer', example: 12, description: 'The listing id the existing listing APIs use' },
          title: { type: 'string', example: 'AC Repair by Demo Provider' },
          status: { type: 'string', enum: ['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'REJECTED', 'PAUSED', 'ARCHIVED'], description: 'Admin approval is part of the listing status' },
          approvedAt: { type: 'string', format: 'date-time', nullable: true },
          service: { type: 'object', nullable: true, properties: { publicId: { type: 'string', format: 'uuid' }, name: { type: 'string', example: 'AC Repair' } } },
          categoryName: { type: 'string', nullable: true, example: 'Home Appliances' },
          coverageRadiusKm: { type: 'number', example: 60 },
          maxRadiusKm: { type: 'number', example: 50, description: 'Current maximum' },
          radiusStatus: { type: 'string', enum: ['WITHIN_MAXIMUM', 'ABOVE_MAXIMUM', 'USES_DEFAULT'] },
          listingLocation: {
            type: 'object',
            properties: {
              latitude: { type: 'number', nullable: true, example: 22.58 },
              longitude: { type: 'number', nullable: true, example: 88.4 },
              isSet: { type: 'boolean', description: 'false for no pin and for (0, 0)' },
            },
          },
          effectiveCentre: { type: 'string', enum: ['LISTING_LOCATION', 'PROVIDER_BASE_LOCATION', 'NO_COVERAGE_CENTRE'] },
          additionalServiceAreas: {
            type: 'object',
            properties: {
              maxPerListing: { type: 'integer', example: 5 },
              count: { type: 'integer', example: 2 },
              remaining: { type: 'integer', example: 3, description: 'Never negative (0 when a lowered limit is already exceeded)' },
              items: { type: 'array', items: { $ref: '#/components/schemas/AdminCoverageArea' } },
            },
          },
          createdAt: { type: 'string', format: 'date-time', nullable: true },
          updatedAt: { type: 'string', format: 'date-time', nullable: true },
        },
      },
      AdminProviderCoverage: {
        type: 'object',
        properties: {
          provider: {
            type: 'object',
            properties: {
              userPublicId: { type: 'string', format: 'uuid' },
              fullName: { type: 'string', nullable: true, example: 'Demo Provider' },
              displayName: { type: 'string', nullable: true, example: 'Demo AC Works' },
              accountStatus: { type: 'string', example: 'ACTIVE' },
              verificationStatus: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'] },
            },
          },
          baseLocation: {
            type: 'object',
            properties: {
              isSet: { type: 'boolean' },
              latitude: { type: 'number', nullable: true, example: 22.5726 },
              longitude: { type: 'number', nullable: true, example: 88.3639 },
              locality: { type: 'string', nullable: true, example: 'Salt Lake' },
              city: { type: 'string', nullable: true, example: 'Kolkata' },
              district: { type: 'string', nullable: true },
              state: { type: 'string', nullable: true, example: 'West Bengal' },
              postalCode: { type: 'string', nullable: true, example: '700091' },
              countryCode: { type: 'string', nullable: true, example: 'IN' },
              updatedAt: { type: 'string', format: 'date-time', nullable: true },
            },
          },
          settings: {
            type: 'object',
            properties: {
              defaultRadiusKm: { type: 'number', example: 10 },
              maxRadiusKm: { type: 'number', example: 50 },
              maxAreasPerListing: { type: 'integer', example: 5 },
              allowProviderCoverageUpdatesAfterApproval: { type: 'boolean', example: true },
              source: { type: 'string', enum: ['stored', 'default'] },
              storedValueInvalid: { type: 'boolean', description: 'true when a saved value exists but is invalid (the defaults apply)' },
            },
          },
          listings: { type: 'array', items: { $ref: '#/components/schemas/AdminCoverageListing' } },
          pagination: {
            type: 'object',
            properties: { page: { type: 'integer', example: 1 }, pageSize: { type: 'integer', example: 20 }, total: { type: 'integer', example: 3 } },
          },
          requestedServices: {
            type: 'array',
            description: 'Radius chosen per service in the provider application (null = the default applies).',
            items: {
              type: 'object',
              properties: {
                service: { type: 'object', nullable: true, properties: { publicId: { type: 'string', format: 'uuid' }, name: { type: 'string' } } },
                coverageRadiusKm: { type: 'number', nullable: true, example: null },
                effectiveRadiusKm: { type: 'number', example: 10 },
                radiusStatus: { type: 'string', enum: ['WITHIN_MAXIMUM', 'ABOVE_MAXIMUM', 'USES_DEFAULT'] },
              },
            },
          },
          providerWideServiceAreas: {
            type: 'object',
            description: 'Legacy provider-wide service areas (no service): not Additional Service Areas, not counted per listing.',
            properties: {
              source: { type: 'string', enum: ['LEGACY_PROVIDER_WIDE'] },
              count: { type: 'integer', example: 0 },
              items: { type: 'array', items: { $ref: '#/components/schemas/AdminCoverageArea' } },
            },
          },
        },
      },
      CreateCoverageAreaRequest: {
        type: 'object',
        required: ['areaType', 'latitude', 'longitude', 'radiusKm'],
        additionalProperties: false,
        description: 'LOCALITY needs `label`, PIN_CODE needs `postalCode`, CITY needs `city`.',
        properties: {
          areaType: { type: 'string', enum: ['LOCALITY', 'PIN_CODE', 'CITY'] },
          label: { type: 'string', maxLength: 120, nullable: true },
          city: { type: 'string', maxLength: 100, nullable: true },
          postalCode: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9 -]{1,11}$', nullable: true },
          latitude: { type: 'number', minimum: -90, maximum: 90, description: 'At most 7 decimals; (0, 0) is rejected' },
          longitude: { type: 'number', minimum: -180, maximum: 180 },
          radiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200, description: 'At most 2 decimals; within the Admin maximum' },
        },
      },
      UpdateCoverageAreaRequest: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        description: 'Partial update. The resulting area must still carry the field its areaType needs. A kept radius is not re-checked; a new one must be within the current maximum.',
        properties: {
          areaType: { type: 'string', enum: ['LOCALITY', 'PIN_CODE', 'CITY'] },
          label: { type: 'string', maxLength: 120, nullable: true },
          city: { type: 'string', maxLength: 100, nullable: true },
          postalCode: { type: 'string', nullable: true },
          latitude: { type: 'number', minimum: -90, maximum: 90 },
          longitude: { type: 'number', minimum: -180, maximum: 180 },
          radiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200 },
        },
      },
      ListingCoverage: {
        type: 'object',
        properties: {
          listing: {
            type: 'object',
            properties: {
              id: { type: 'integer' },
              title: { type: 'string' },
              status: { type: 'string' },
              service: { type: 'object', nullable: true, properties: { publicId: { type: 'string', format: 'uuid' }, name: { type: 'string' } } },
            },
          },
          coverageRadiusKm: { type: 'number', nullable: true, example: 10 },
          radiusAboveCurrentMaximum: { type: 'boolean', description: 'Saved before the maximum was lowered; kept until changed' },
          listingLocation: { type: 'object', properties: { latitude: { type: 'number', nullable: true }, longitude: { type: 'number', nullable: true }, isSet: { type: 'boolean' } } },
          effectiveCentre: {
            type: 'string',
            enum: ['LISTING', 'BASE_LOCATION'],
            nullable: true,
            description: 'Centre used by discovery. null: no centre - customers find the listing only inside an Additional Service Area.',
          },
          additionalServiceAreas: { type: 'array', items: { $ref: '#/components/schemas/CoverageArea' } },
          limits: { type: 'object', example: { maxAreasPerListing: 5, areasUsed: 1, maxRadiusKm: 50 } },
        },
      },
      ListingCoverageRequest: {
        type: 'object',
        required: ['coverageRadiusKm'],
        additionalProperties: false,
        properties: { coverageRadiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 200, example: 15, description: 'At most 2 decimals; within the Admin maximum' } },
      },
      ProviderAvailability: {
        type: 'object',
        properties: {
          isOnline: { type: 'boolean', description: 'The provider\'s Online/Offline switch' },
          availabilityStatus: { type: 'string', enum: ['AVAILABLE', 'BUSY'], description: 'Remembered while offline' },
          effectiveStatus: { type: 'string', enum: ['AVAILABLE', 'BUSY', 'OFFLINE'], description: 'What customers see (TTL applied)' },
          lastSeenAt: { type: 'string', format: 'date-time', nullable: true },
          onlineTtlSeconds: { type: 'integer', example: 300 },
          heartbeatIntervalSeconds: { type: 'integer', example: 120, description: 'Send the heartbeat this often while online' },
        },
      },
      UpdateAvailabilityRequest: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        properties: {
          isOnline: { type: 'boolean' },
          availabilityStatus: { type: 'string', enum: ['AVAILABLE', 'BUSY'] },
        },
      },
      DiscoverySettings: {
        type: 'object',
        additionalProperties: false,
        required: [
          'initialRadiusKm',
          'radiusStepKm',
          'maxRadiusKm',
          'technicalMaxRadiusKm',
          'minResultsBeforeExpand',
          'onlineTtlSeconds',
          'hideOfflineProviders',
          'hideBusyProviders',
          'distanceBandKm',
          'distancePrecisionKm',
        ],
        description:
          'Rules: maxRadiusKm >= initialRadiusKm; maxRadiusKm and initialRadiusKm <= technicalMaxRadiusKm <= 500; at most 50 radius steps; km values at most 2 decimals.',
        properties: {
          initialRadiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 500, example: 30 },
          radiusStepKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 500, example: 10 },
          maxRadiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 500, example: 60 },
          technicalMaxRadiusKm: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 500, example: 200 },
          minResultsBeforeExpand: { type: 'integer', minimum: 1, maximum: 50, example: 1 },
          onlineTtlSeconds: { type: 'integer', minimum: 60, maximum: 3600, example: 300 },
          hideOfflineProviders: { type: 'boolean', example: false },
          hideBusyProviders: { type: 'boolean', example: false },
          distanceBandKm: { type: 'number', minimum: 0, maximum: 50, example: 0 },
          distancePrecisionKm: { type: 'number', minimum: 0.1, maximum: 5, example: 0.5 },
        },
      },
      DiscoverySettingsView: {
        type: 'object',
        properties: {
          settings: { $ref: '#/components/schemas/DiscoverySettings' },
          source: { type: 'string', enum: ['stored', 'default'] },
          invalidStoredValue: { type: 'array', nullable: true, items: { $ref: '#/components/schemas/ValidationDetail' } },
          defaults: { $ref: '#/components/schemas/DiscoverySettings' },
          allowedRadiiKm: { type: 'array', items: { type: 'number' }, example: [30, 40, 50, 60] },
          limits: { type: 'object', properties: { systemRadiusLimitKm: { type: 'number' }, maxRadiusSteps: { type: 'integer' } } },
          updatedAt: { type: 'string', format: 'date-time', nullable: true },
          updatedBy: { type: 'object', nullable: true, properties: { fullName: { type: 'string' } } },
          canEdit: { type: 'boolean', description: 'true for Super Admins' },
          changed: { type: 'array', items: { type: 'string' }, description: 'PUT only: keys whose value changed' },
        },
      },
      DiscoveredProvider: {
        type: 'object',
        properties: {
          provider: {
            type: 'object',
            properties: {
              publicId: { type: 'string', format: 'uuid' },
              displayName: { type: 'string' },
              avatarUrl: { type: 'string', nullable: true },
              headline: { type: 'string', nullable: true },
              experienceYears: { type: 'integer' },
              rating: { type: 'object', nullable: true, properties: { average: { type: 'number' }, count: { type: 'integer' } } },
            },
          },
          listing: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              slug: { type: 'string' },
              summary: { type: 'string', nullable: true, maxLength: 300 },
              pricing: {
                type: 'object',
                description: "The provider's own price (never the catalog default).",
                properties: {
                  pricingModel: { type: 'string', enum: ['FIXED', 'HOURLY', 'QUOTE', 'FREE'] },
                  basePrice: { type: 'string', nullable: true, example: '450.00' },
                  currency: { type: 'string', example: 'INR' },
                },
              },
            },
          },
          availability: { type: 'string', enum: ['AVAILABLE', 'BUSY', 'OFFLINE'] },
          distanceKm: { type: 'number', example: 5.5, description: 'Rounded to distancePrecisionKm; never 0' },
        },
      },
      JobCategory: {
        type: 'object',
        properties: {
          id: { type: 'integer', example: 7 },
          parentId: { type: 'integer', nullable: true, example: null },
          categoryType: { type: 'string', enum: ['JOB'], example: 'JOB' },
          name: { type: 'string', example: 'Driver' },
          slug: { type: 'string', example: 'driver' },
          description: { type: 'string', nullable: true, example: 'Car, auto, toto, truck and bike drivers' },
          icon: { type: 'string', nullable: true, example: 'driver', description: 'App icon key (see CreateJobCategoryRequest.icon)' },
          sortOrder: { type: 'integer', example: 10 },
          isActive: { type: 'boolean', example: true },
          jobCount: { type: 'integer', example: 4 },
        },
      },
      CreateJobCategoryRequest: {
        type: 'object',
        required: ['name'],
        additionalProperties: false,
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 120, example: 'Driver' },
          slug: { type: 'string', minLength: 2, maxLength: 140, example: 'driver' },
          description: { type: 'string', maxLength: 2000, nullable: true },
          icon: { type: 'string', nullable: true, enum: [...JOB_CATEGORY_ICONS, null], description: 'App icon key for the category' },
          sortOrder: { type: 'integer', minimum: 0, maximum: 100000, default: 0 },
          isActive: { type: 'boolean', default: true },
        },
      },
      UpdateJobCategoryRequest: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        properties: {
          name: { type: 'string', minLength: 2, maxLength: 120 },
          slug: { type: 'string', minLength: 2, maxLength: 140 },
          description: { type: 'string', maxLength: 2000, nullable: true },
          icon: { type: 'string', nullable: true, enum: [...JOB_CATEGORY_ICONS, null], description: 'App icon key for the category' },
          sortOrder: { type: 'integer', minimum: 0, maximum: 100000 },
          isActive: { type: 'boolean' },
        },
      },
      Job: {
        type: 'object',
        properties: {
          publicId: { type: 'string', format: 'uuid' },
          title: { type: 'string', example: 'Delivery boy for grocery shop' },
          description: { type: 'string' },
          source: { type: 'string', enum: ['ADMIN', 'EMPLOYER', 'USER'], description: 'ADMIN = posted from the admin panel; EMPLOYER = posted from the app by an approved employer and reviewed here; USER = posted from the app without an employer profile (no longer created)' },
          postedBy: { type: 'object', nullable: true, description: 'App user who posted the job from the app', properties: { userPublicId: { type: 'string' }, fullName: { type: 'string' }, phone: { type: 'string', nullable: true } } },
          category: { type: 'object', nullable: true, properties: { id: { type: 'integer' }, name: { type: 'string' }, slug: { type: 'string' }, isActive: { type: 'boolean' } } },
          companyName: { type: 'string', nullable: true, example: 'Maa Tara Stores' },
          contactName: { type: 'string', nullable: true },
          contactPhone: { type: 'string', nullable: true, example: '+919876543210' },
          contactEmail: { type: 'string', nullable: true },
          employer: { type: 'object', nullable: true },
          jobType: { type: 'string', enum: ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'TEMPORARY', 'INTERNSHIP'] },
          workplaceType: { type: 'string', enum: ['ONSITE', 'REMOTE', 'HYBRID'] },
          vacancies: { type: 'integer', example: 2 },
          minExperienceYears: { type: 'integer', nullable: true },
          salaryMin: { type: 'string', nullable: true, example: '9000.00' },
          salaryMax: { type: 'string', nullable: true, example: '12000.00' },
          salaryPeriod: { type: 'string', enum: ['HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] },
          currency: { type: 'string', example: 'INR' },
          address: { type: 'string', nullable: true },
          locality: { type: 'string', nullable: true, example: 'Salt Lake Sector V' },
          city: { type: 'string', nullable: true, example: 'Kolkata' },
          state: { type: 'string', nullable: true, example: 'West Bengal' },
          pincode: { type: 'string', nullable: true, example: '700091' },
          applicationDeadline: { type: 'string', format: 'date', nullable: true },
          status: { type: 'string', enum: ['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'CLOSED', 'REJECTED'] },
          rejectionReason: { type: 'string', nullable: true },
          publishedAt: { type: 'string', format: 'date-time', nullable: true },
          createdBy: { type: 'string', nullable: true },
          applicationCount: { type: 'integer' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      CreateJobRequest: {
        type: 'object',
        required: ['title', 'description', 'categoryId', 'companyName', 'jobType'],
        additionalProperties: false,
        description: 'Give contactPhone or contactEmail (at least one).',
        properties: {
          title: { type: 'string', minLength: 3, maxLength: 180 },
          description: { type: 'string', minLength: 10, maxLength: 10000 },
          categoryId: { type: 'integer', minimum: 1 },
          companyName: { type: 'string', minLength: 2, maxLength: 180 },
          contactName: { type: 'string', maxLength: 120, nullable: true },
          contactPhone: { type: 'string', nullable: true, example: '9876543210' },
          contactEmail: { type: 'string', format: 'email', nullable: true },
          jobType: { type: 'string', enum: ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'TEMPORARY', 'INTERNSHIP'] },
          workplaceType: { type: 'string', enum: ['ONSITE', 'REMOTE', 'HYBRID'], default: 'ONSITE' },
          vacancies: { type: 'integer', minimum: 1, maximum: 10000, default: 1 },
          minExperienceYears: { type: 'integer', minimum: 0, maximum: 50, nullable: true },
          salaryMin: { type: 'string', nullable: true, example: '9000' },
          salaryMax: { type: 'string', nullable: true, example: '12000' },
          salaryPeriod: { type: 'string', enum: ['HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'], default: 'MONTHLY' },
          currency: { type: 'string', default: 'INR' },
          address: { type: 'string', maxLength: 255, nullable: true },
          locality: { type: 'string', maxLength: 120, nullable: true },
          city: { type: 'string', maxLength: 100, nullable: true },
          state: { type: 'string', maxLength: 100, nullable: true },
          pincode: { type: 'string', pattern: '^[1-9][0-9]{5}$', nullable: true },
          applicationDeadline: { type: 'string', format: 'date', nullable: true },
          status: { type: 'string', enum: ['DRAFT', 'PUBLISHED'], default: 'DRAFT' },
        },
      },
      UpdateJobRequest: {
        type: 'object',
        additionalProperties: false,
        minProperties: 1,
        description: 'Any CreateJobRequest field except status.',
        properties: {
          title: { type: 'string', minLength: 3, maxLength: 180 },
          description: { type: 'string', minLength: 10, maxLength: 10000 },
          categoryId: { type: 'integer', minimum: 1 },
          companyName: { type: 'string', minLength: 2, maxLength: 180 },
          contactName: { type: 'string', nullable: true },
          contactPhone: { type: 'string', nullable: true },
          contactEmail: { type: 'string', nullable: true },
          jobType: { type: 'string', enum: ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'TEMPORARY', 'INTERNSHIP'] },
          workplaceType: { type: 'string', enum: ['ONSITE', 'REMOTE', 'HYBRID'] },
          vacancies: { type: 'integer', minimum: 1, maximum: 10000 },
          minExperienceYears: { type: 'integer', nullable: true },
          salaryMin: { type: 'string', nullable: true },
          salaryMax: { type: 'string', nullable: true },
          salaryPeriod: { type: 'string', enum: ['HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] },
          currency: { type: 'string' },
          address: { type: 'string', nullable: true },
          locality: { type: 'string', nullable: true },
          city: { type: 'string', nullable: true },
          state: { type: 'string', nullable: true },
          pincode: { type: 'string', nullable: true },
          applicationDeadline: { type: 'string', format: 'date', nullable: true },
        },
      },
      JobStatusRequest: {
        type: 'object',
        required: ['status'],
        additionalProperties: false,
        properties: {
          status: { type: 'string', enum: ['PUBLISHED', 'CLOSED', 'DRAFT', 'REJECTED'] },
          reason: { type: 'string', minLength: 3, maxLength: 500, description: 'Required when status is REJECTED' },
        },
      },
    },
  },
  paths: {
    '/': {
      get: {
        tags: ['Health'],
        summary: 'API root pointer',
        description: 'Returns a simple JSON pointer to `/api/health`.',
        security: [],
        responses: {
          200: {
            description: 'API root response',
            content: {
              'application/json': {
                example: { success: true, message: 'PARA BANDHU SEVA API. See /api/health' },
              },
            },
          },
        },
      },
    },
    '/api/health': {
      get: {
        tags: ['Health'],
        summary: 'API liveness check',
        security: [],
        responses: {
          200: {
            description: 'API process is running',
            content: {
              'application/json': {
                example: {
                  success: true,
                  message: 'PARA BANDHU SEVA API is running',
                  data: { status: 'ok', uptimeSeconds: 42, timestamp: '2026-12-08T09:00:00.000Z' },
                },
              },
            },
          },
        },
      },
    },
    '/api/health/db': {
      get: {
        tags: ['Health'],
        summary: 'Database connectivity check',
        security: [],
        responses: {
          200: {
            description: 'MariaDB connection succeeded',
            content: {
              'application/json': {
                example: {
                  success: true,
                  message: 'Database connection successful',
                  data: {
                    status: 'connected',
                    database: 'parabandhu_seva',
                    version: '10.4.32-MariaDB',
                    responseTimeMs: 3,
                    timestamp: '2026-12-08T09:00:00.000Z',
                  },
                },
              },
            },
          },
          503: {
            description: 'Database connection failed',
            content: {
              'application/json': {
                example: {
                  success: false,
                  message: 'Database connection failed',
                  data: {
                    status: 'disconnected',
                    reason: 'Database server refused the connection. Is MySQL started in XAMPP?',
                    errorCode: 'ECONNREFUSED',
                    timestamp: '2026-12-08T09:00:00.000Z',
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/roles': {
      get: {
        tags: ['Roles'],
        summary: 'List application roles and profile schemas',
        description: 'Reads the live `roles` table and enriches each role with its self-requestability, approval policy, and profile field metadata.',
        security: [],
        responses: {
          200: {
            description: 'Application role catalog',
            content: {
              'application/json': {
                example: {
                  success: true,
                  message: 'Application roles',
                  data: {
                    roles: [
                      {
                        roleKey: 'CUSTOMER',
                        description: 'Default customer account',
                        selfRequestable: false,
                        autoAssigned: true,
                        approvalRequired: false,
                        profileFields: [],
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/auth/register': {
      post: {
        tags: ['App Auth'],
        summary: 'Register a new customer account',
        description: 'Creates an ACTIVE user, assigns the `CUSTOMER` role automatically, and starts an `APP` session.',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RegisterRequest' } } },
        },
        responses: {
          201: {
            description: 'Registration successful',
            content: {
              'application/json': {
                example: {
                  success: true,
                  message: 'Registration successful',
                  data: {
                    user: { id: '58861407-d2ff-4077-b642-43de2086d71c', fullName: 'Aarav Sen', email: 'aarav@example.com', phone: '+919876543210', status: 'ACTIVE' },
                    roles: [{ roleKey: 'CUSTOMER', status: 'ACTIVE' }],
                    activeRoles: ['CUSTOMER'],
                    tokens: { tokenType: 'Bearer', accessToken: '...', accessTokenExpiresIn: 900, refreshToken: '...', refreshTokenExpiresAt: '2027-01-07T09:00:00.000Z' },
                  },
                },
              },
            },
          },
          400: errorRef('Validation error', { success: false, message: 'Validation failed', code: 'VALIDATION_ERROR', details: [{ field: 'email', message: 'Enter a valid email address' }] }),
          409: errorRef('Email or phone already registered', { success: false, message: 'An account with this email or phone already exists', code: 'ACCOUNT_EXISTS' }),
          429: errorRef('Registration rate limit exceeded', { success: false, message: 'Too many registrations. Please try again later.', code: 'RATE_LIMITED', retryAfterSeconds: 3600 }),
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['App Auth'],
        summary: 'Log in as a mobile-app user',
        description: 'Authenticates email + password and issues `pbs-app` access and refresh tokens.',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } },
        },
        responses: {
          200: { description: 'Login successful' },
          400: errorRef('Validation error'),
          401: errorRef('Invalid email or password', { success: false, message: 'Invalid email or password', code: 'INVALID_CREDENTIALS' }),
          403: errorRef('Account suspended or pending', { success: false, message: 'Your account is suspended', code: 'ACCOUNT_SUSPENDED' }),
          429: errorRef('Too many failed login attempts', { success: false, message: 'Too many failed login attempts. Please wait and try again.', code: 'LOGIN_RATE_LIMITED', retryAfterSeconds: 900 }),
        },
      },
    },
    '/api/auth/google': {
      post: {
        tags: ['App Auth'],
        summary: 'Sign in with Google (Firebase ID token)',
        description: [
          'Verifies the Firebase ID token with the Firebase Admin SDK (signature, expiry, project audience, issuer, revocation and disabled users) and accepts only Google sign-ins (`firebase.sign_in_provider = google.com`).',
          '',
          '- **First sign-in:** creates one ACTIVE `CUSTOMER` account (no password, no phone) linked to the verified Firebase UID. Requires a Google-verified email.',
          '- **Later sign-ins:** the same Firebase UID always resolves to the same account.',
          '- An existing account with the same email is **never** linked automatically: `409 ACCOUNT_LINK_REQUIRED`.',
          '',
          'Returns exactly the same `data` as `POST /api/auth/login`: `{ user, roles, activeRoles, tokens }` with backend-issued `pbs-app` tokens.',
        ].join('\n'),
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/GoogleLoginRequest' } } },
        },
        responses: {
          200: {
            description: 'Login successful (new or existing account)',
            content: {
              'application/json': {
                example: {
                  success: true,
                  message: 'Login successful',
                  data: {
                    user: { id: '58861407-d2ff-4077-b642-43de2086d71c', fullName: 'Aarav Sen', email: 'aarav@gmail.com', phone: null, avatarUrl: 'https://lh3.googleusercontent.com/a/...', status: 'ACTIVE', emailVerified: true, phoneVerified: false },
                    roles: [{ roleKey: 'CUSTOMER', status: 'ACTIVE' }],
                    activeRoles: ['CUSTOMER'],
                    tokens: { tokenType: 'Bearer', accessToken: '...', accessTokenExpiresIn: 900, refreshToken: '...', refreshTokenExpiresAt: '2027-01-07T09:00:00.000Z' },
                  },
                },
              },
            },
          },
          400: errorRef('Missing or malformed idToken, or extra fields', { success: false, message: 'Validation failed', code: 'VALIDATION_ERROR', details: [{ field: 'idToken', message: 'idToken is required' }] }),
          401: errorRef('FIREBASE_TOKEN_INVALID, FIREBASE_TOKEN_EXPIRED, FIREBASE_TOKEN_REVOKED, GOOGLE_SIGN_IN_REQUIRED or ACCOUNT_INACTIVE', { success: false, message: 'Your Google sign-in has expired. Please sign in again.', code: 'FIREBASE_TOKEN_EXPIRED' }),
          403: errorRef('FIREBASE_ACCOUNT_DISABLED, GOOGLE_EMAIL_NOT_VERIFIED, ACCOUNT_SUSPENDED or ACCOUNT_PENDING', { success: false, message: 'This account is suspended. Please contact support.', code: 'ACCOUNT_SUSPENDED' }),
          409: errorRef('The email belongs to an existing account that is not linked to this Google account', { success: false, message: 'An account with this email already exists. Please sign in with your email and password.', code: 'ACCOUNT_LINK_REQUIRED' }),
          429: errorRef('Too many failed Google sign-in attempts', { success: false, message: 'Too many failed Google sign-in attempts. Please wait and try again.', code: 'LOGIN_RATE_LIMITED', retryAfterSeconds: 900 }),
          503: errorRef('Google sign-in not configured (GOOGLE_AUTH_NOT_CONFIGURED) or Firebase unreachable (FIREBASE_UNAVAILABLE)', { success: false, message: 'Google sign-in is not available right now. Please try again later.', code: 'GOOGLE_AUTH_NOT_CONFIGURED' }),
        },
      },
    },
    '/api/auth/refresh': {
      post: {
        tags: ['App Auth'],
        summary: 'Refresh mobile-app access token',
        description: 'Rotates the opaque `refreshToken` and returns a new `accessToken` and `refreshToken`. Reusing an already-rotated token revokes the entire session (`401 REFRESH_TOKEN_REUSED`).',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RefreshRequest' } } },
        },
        responses: {
          200: { description: 'Token refreshed' },
          400: errorRef('Validation error'),
          401: errorRef('Invalid, expired, revoked, or reused refresh token', { success: false, message: 'Invalid refresh token', code: 'INVALID_REFRESH_TOKEN' }),
          429: errorRef('Refresh rate limit exceeded'),
        },
      },
    },
    '/api/auth/logout': {
      post: {
        tags: ['App Auth'],
        summary: 'Log out current mobile-app session',
        security: [{ AppBearerAuth: [] }],
        responses: {
          200: {
            description: 'Logged out',
            content: { 'application/json': { example: { success: true, message: 'Logged out' } } },
          },
          ...commonAuthErrors,
        },
      },
    },
    '/api/auth/logout-all': {
      post: {
        tags: ['App Auth'],
        summary: 'Log out all mobile-app sessions for the current user',
        security: [{ AppBearerAuth: [] }],
        responses: {
          200: {
            description: 'Logged out from all devices',
            content: { 'application/json': { example: { success: true, message: 'Logged out from all devices', data: { revokedSessions: 2 } } } },
          },
          ...commonAuthErrors,
        },
      },
    },
    '/api/auth/me': {
      get: {
        tags: ['App Auth'],
        summary: 'Get current authenticated app user',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        responses: {
          200: { description: 'Current user, roles, activeRoles, and selectedRole' },
          ...commonAuthErrors,
          403: errorRef('Selected X-Active-Role not granted', { success: false, message: 'You do not have the selected role', code: 'ROLE_NOT_GRANTED' }),
        },
      },
    },
    '/api/users/me': {
      get: {
        tags: ['Users & Marketplace Roles'],
        summary: 'Get own user profile and roles',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        responses: {
          200: { description: 'Profile data' },
          ...commonAuthErrors,
        },
      },
      patch: {
        tags: ['Users & Marketplace Roles'],
        summary: 'Update own user profile',
        description: 'Allows updating only `fullName`, `avatarUrl`, `dateOfBirth`, `gender`, `bio`, and `preferredLanguage`. Unknown fields are rejected with `400 VALIDATION_ERROR`.',
        security: [{ AppBearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateMeRequest' } } },
        },
        responses: {
          200: { description: 'Profile updated' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
        },
      },
    },
    '/api/users/me/password': {
      post: {
        tags: ['Users & Marketplace Roles'],
        summary: 'Change own password',
        description: 'Verifies `currentPassword`, updates password hash, and revokes all other `APP` sessions.',
        security: [{ AppBearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ChangePasswordRequest' } } },
        },
        responses: {
          200: { description: 'Password changed' },
          400: errorRef('Invalid current password or validation error', { success: false, message: 'Current password is incorrect', code: 'INVALID_CURRENT_PASSWORD' }),
          ...commonAuthErrors,
        },
      },
    },
    '/api/users/me/role-requests': {
      get: {
        tags: ['Users & Marketplace Roles'],
        summary: 'List own marketplace roles and pending requests',
        security: [{ AppBearerAuth: [] }],
        responses: {
          200: { description: 'User roles and activeRoles' },
          ...commonAuthErrors,
        },
      },
      post: {
        tags: ['Users & Marketplace Roles'],
        summary: 'Request a marketplace role',
        description: '`JOB_SEEKER` and `RESTAURANT_OWNER` become `ACTIVE` immediately; `SERVICE_PROVIDER`, `SELLER`, `EMPLOYER`, `DOCTOR`, `ADVOCATE`, and `RIDER` create a `PENDING` profile for admin review.',
        security: [{ AppBearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RoleRequestBody' } } },
        },
        responses: {
          201: { description: 'Role added or requested' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Role not requestable or suspended', { success: false, message: 'This role cannot be self-requested', code: 'ROLE_NOT_REQUESTABLE' }),
          404: errorRef('Role not found', { success: false, message: 'Role not found', code: 'ROLE_NOT_FOUND' }),
          409: errorRef('Role already active, pending, or professional ID in use', { success: false, message: 'You already have a pending request for this role', code: 'ROLE_REQUEST_PENDING' }),
        },
      },
    },
    '/api/users/me/roles/{roleKey}': {
      get: {
        tags: ['Users & Marketplace Roles'],
        summary: 'Access own role workspace / profile',
        description: 'Requires the user to actively hold `:roleKey`. If `X-Active-Role` is sent, it must match `:roleKey`.',
        security: [{ AppBearerAuth: [] }],
        parameters: [
          { name: 'roleKey', in: 'path', required: true, schema: { type: 'string', example: 'SELLER' } },
          activeRoleHeaderParam,
        ],
        responses: {
          200: { description: 'Role workspace details and profile' },
          400: errorRef('Invalid roleKey'),
          ...commonAuthErrors,
          403: errorRef('Missing role or X-Active-Role mismatch', { success: false, message: 'This action requires one of these roles: SELLER', code: 'ROLE_REQUIRED' }),
        },
      },
    },
    '/api/admin/auth/login': {
      post: {
        tags: ['Admin Auth'],
        summary: 'Admin panel login',
        description: 'Returns a `pbs-admin` access token in JSON and sets the `pbs_admin_rt` `HttpOnly` refresh cookie.',
        security: [],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } },
        },
        responses: {
          200: {
            description: 'Admin login successful (sets `pbs_admin_rt` cookie)',
            content: {
              'application/json': {
                example: {
                  success: true,
                  message: 'Admin login successful',
                  data: {
                    user: { id: 'a943f55e-e799-496b-a7b4-bf86e17cc608', fullName: 'Super Admin', email: 'admin@yourdomain.com' },
                    admin: { status: 'ACTIVE', roles: ['SUPER_ADMIN'], permissions: ['users.view', 'users.manage'], isSuperAdmin: true },
                    tokens: { tokenType: 'Bearer', accessToken: '...', accessTokenExpiresIn: 900, refreshTokenExpiresAt: '2026-12-08T21:00:00.000Z' },
                  },
                },
              },
            },
          },
          400: errorRef('Validation error'),
          401: errorRef('Invalid credentials or not an admin', { success: false, message: 'Invalid email or password', code: 'INVALID_CREDENTIALS' }),
          403: errorRef('Admin disabled or account suspended', { success: false, message: 'This admin account is disabled', code: 'ADMIN_DISABLED' }),
          429: errorRef('Admin login rate limit exceeded'),
        },
      },
    },
    '/api/admin/auth/refresh': {
      post: {
        tags: ['Admin Auth'],
        summary: 'Refresh admin access token via HttpOnly cookie',
        description: 'Reads `pbs_admin_rt` cookie (never request body) and requires CSRF check (`Origin` in `CORS_ORIGINS` or `X-Requested-With`).',
        security: [{ AdminRefreshCookie: [] }],
        parameters: [
          { name: 'Origin', in: 'header', required: false, schema: { type: 'string', example: 'http://localhost:3000' } },
          { name: 'X-Requested-With', in: 'header', required: false, schema: { type: 'string', example: 'XMLHttpRequest' } },
        ],
        responses: {
          200: { description: 'Admin token refreshed and cookie rotated' },
          401: errorRef('Missing, invalid, expired, or reused admin refresh cookie', { success: false, message: 'No admin session. Please log in.', code: 'REFRESH_TOKEN_MISSING' }),
          403: errorRef('CSRF check failed or admin access removed', { success: false, message: 'CSRF check failed', code: 'CSRF_CHECK_FAILED' }),
          429: errorRef('Refresh rate limit exceeded'),
        },
      },
    },
    '/api/admin/auth/logout': {
      post: {
        tags: ['Admin Auth'],
        summary: 'Log out admin session',
        description: 'Ends the session identified by the Bearer token and/or `pbs_admin_rt` cookie (CSRF-checked when cookie is present).',
        security: [{ AdminBearerAuth: [] }],
        responses: {
          200: { description: 'Logged out' },
          401: errorRef('No bearer token or cookie provided', { success: false, message: 'Authentication required', code: 'AUTH_REQUIRED' }),
          403: errorRef('CSRF check failed'),
        },
      },
    },
    '/api/admin/auth/me': {
      get: {
        tags: ['Admin Auth'],
        summary: 'Get current admin user and RBAC context',
        security: [{ AdminBearerAuth: [] }],
        responses: {
          200: { description: 'Current admin user, roles, permissions, and isSuperAdmin' },
          ...commonAuthErrors,
          403: errorRef('Admin access denied', { success: false, message: 'Admin access denied', code: 'ADMIN_ACCESS_DENIED' }),
        },
      },
    },
    '/api/admin/dashboard/summary': {
      get: {
        tags: ['Admin Dashboard'],
        summary: 'Get permission-filtered dashboard summary',
        description: 'Read-only. Returns only sections allowed by the admin permissions.',
        security: [{ AdminBearerAuth: [] }],
        responses: {
          200: { description: 'Dashboard summary' },
          ...commonAuthErrors,
          403: errorRef('Admin access denied'),
        },
      },
    },
    '/api/admin/dashboard/trends': {
      get: {
        tags: ['Admin Dashboard'],
        summary: 'Get permission-filtered daily trends',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'days', in: 'query', required: false, schema: { type: 'string', enum: ['7', '30', '90'], default: '30' } },
        ],
        responses: {
          200: { description: 'Daily trend series' },
          400: errorRef('Invalid days parameter'),
          ...commonAuthErrors,
          403: errorRef('Admin access denied'),
        },
      },
    },
    '/api/admin/users': {
      get: {
        tags: ['Admin Users'],
        summary: 'List users (requires users.view)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'PENDING', 'SUSPENDED', 'DELETED'] } },
          { name: 'roleKey', in: 'query', schema: { type: 'string' } },
          { name: 'registeredFrom', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'registeredTo', in: 'query', schema: { type: 'string', format: 'date' } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['newest', 'oldest'], default: 'newest' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: { description: 'Paginated user list' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing users.view permission', { success: false, message: 'You do not have permission to perform this action', code: 'PERMISSION_DENIED' }),
        },
      },
    },
    '/api/admin/users/{publicId}': {
      get: {
        tags: ['Admin Users'],
        summary: 'Get user detail (requires users.view)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          200: { description: 'User detail, roles, and allowedStatusActions' },
          400: errorRef('Invalid UUID'),
          ...commonAuthErrors,
          403: errorRef('Missing users.view permission'),
          404: errorRef('User not found', { success: false, message: 'User not found', code: 'USER_NOT_FOUND' }),
        },
      },
    },
    '/api/admin/users/{publicId}/status': {
      post: {
        tags: ['Admin Users'],
        summary: 'Suspend or reactivate a user (requires users.manage)',
        description: 'Cannot target own account (`CANNOT_CHANGE_OWN_STATUS`) or another admin (`CANNOT_CHANGE_ADMIN_STATUS`). `reason` (min 3 chars) is required when `status` is `SUSPENDED`.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/UserStatusBody' } } },
        },
        responses: {
          200: { description: 'User status updated' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Permission denied or forbidden target account'),
          404: errorRef('User not found'),
          409: errorRef('Invalid status transition', { success: false, message: 'User is already suspended', code: 'INVALID_STATUS_TRANSITION' }),
        },
      },
    },
    '/api/admin/role-requests': {
      get: {
        tags: ['Admin Role Requests'],
        summary: 'List marketplace role requests (requires roles.review)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'], default: 'PENDING' } },
          { name: 'roleKey', in: 'query', schema: { type: 'string' } },
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: { description: 'Paginated role requests' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing roles.review permission'),
        },
      },
    },
    '/api/admin/role-requests/{userPublicId}/{roleKey}': {
      get: {
        tags: ['Admin Role Requests'],
        summary: 'Get role request detail (requires roles.review)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'userPublicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'roleKey', in: 'path', required: true, schema: { type: 'string', example: 'SELLER' } },
        ],
        responses: {
          200: { description: 'Role request detail and submitted profile' },
          400: errorRef('Invalid parameters'),
          ...commonAuthErrors,
          403: errorRef('Missing roles.review permission'),
          404: errorRef('Role request not found', { success: false, message: 'Role request not found', code: 'ROLE_REQUEST_NOT_FOUND' }),
        },
      },
    },
    '/api/admin/role-requests/{userPublicId}/{roleKey}/decision': {
      post: {
        tags: ['Admin Role Requests'],
        summary: 'Approve, reject, or suspend a role request (requires roles.review)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'userPublicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'roleKey', in: 'path', required: true, schema: { type: 'string', example: 'SELLER' } },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/RoleDecisionBody' } } },
        },
        responses: {
          200: { description: 'Role request decision recorded' },
          400: errorRef('Validation error or role has no approval workflow'),
          ...commonAuthErrors,
          403: errorRef('Missing roles.review permission'),
          404: errorRef('Role request not found'),
          409: errorRef(
            'Invalid status transition (INVALID_STATUS_TRANSITION), or - SERVICE_PROVIDER approval / re-approval - a saved coverage radius is above the CURRENT Admin maximum (COVERAGE_RADIUS_ABOVE_MAXIMUM). The radius is never reduced automatically: correct it with PATCH /api/admin/provider-coverage/{userPublicId}/services/{servicePublicId} first. `details.services[]` lists servicePublicId, serviceName, savedRadiusKm, source (REQUESTED_SERVICE | SERVICE_LISTING) and maxRadiusKm. ADVOCATE approval also needs a complete application, both documents approved and `barCouncilChecked: true` (ADVOCATE_NOT_READY, `details.missing[]`).',
            {
              success: false,
              message: 'Approval refused: a saved coverage radius is above the current maximum of 30 km. Correct the radius first (PATCH /api/admin/provider-coverage/{userPublicId}/services/{servicePublicId}); it is never reduced automatically.',
              code: 'COVERAGE_RADIUS_ABOVE_MAXIMUM',
              details: { maxRadiusKm: 30, services: [{ servicePublicId: '3f2b6c1e-8a4d-4b7e-9c1a-2d5e6f708192', serviceName: 'AC Repair', savedRadiusKm: 40, source: 'REQUESTED_SERVICE', maxRadiusKm: 30 }] },
            }
          ),
        },
      },
    },
    '/api/admin/audit-logs': {
      get: {
        tags: ['Admin Audit & RBAC'],
        summary: 'List admin audit logs (requires audit_logs.view)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'action', in: 'query', schema: { type: 'string', pattern: '^[A-Z_]{2,120}$', example: 'ADMIN_LOGIN_SUCCESS' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: { description: 'Paginated audit logs' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing audit_logs.view permission'),
        },
      },
    },
    '/api/admin/rbac/permissions': {
      get: {
        tags: ['Admin Audit & RBAC'],
        summary: 'Get admin RBAC roles and permissions catalog (Super Admin only)',
        security: [{ AdminBearerAuth: [] }],
        responses: {
          200: { description: 'Admin roles and permission keys' },
          ...commonAuthErrors,
          403: errorRef('Super Admin access required', { success: false, message: 'Super Admin access required', code: 'SUPER_ADMIN_REQUIRED' }),
        },
      },
    },
    '/api/admin/service-categories': {
      get: {
        tags: ['Admin Service Categories'],
        summary: 'List SERVICE categories (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 } },
          { name: 'isActive', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
          { name: 'parentId', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: { description: 'Paginated SERVICE categories' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
        },
      },
      post: {
        tags: ['Admin Service Categories'],
        summary: 'Create a SERVICE category (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateServiceCategoryRequest' } } },
        },
        responses: {
          201: { description: 'Service category created' },
          400: errorRef('Validation error or invalid parent category'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          409: errorRef('Duplicate category slug', { success: false, message: 'A SERVICE category with this slug already exists', code: 'CATEGORY_SLUG_EXISTS' }),
        },
      },
    },
    '/api/admin/service-categories/{id}': {
      get: {
        tags: ['Admin Service Categories'],
        summary: 'Get a SERVICE category by id (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: 'Service category' },
          400: errorRef('Invalid category id'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service category not found', { success: false, message: 'Service category not found', code: 'CATEGORY_NOT_FOUND' }),
        },
      },
      patch: {
        tags: ['Admin Service Categories'],
        summary: 'Update a SERVICE category (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateServiceCategoryRequest' } } },
        },
        responses: {
          200: { description: 'Service category updated' },
          400: errorRef('Validation error or circular parent relationship'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service category not found'),
          409: errorRef('Duplicate category slug'),
        },
      },
      delete: {
        tags: ['Admin Service Categories'],
        summary: 'Delete an unused SERVICE category (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: 'Service category deleted' },
          400: errorRef('Invalid category id'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service category not found'),
          409: errorRef('Category is in use', { success: false, message: 'Cannot delete a category that has associated services or child categories. Deactivate it instead.', code: 'CATEGORY_IN_USE' }),
        },
      },
    },
    '/api/admin/service-categories/{id}/status': {
      patch: {
        tags: ['Admin Service Categories'],
        summary: 'Activate or deactivate a SERVICE category (requires services.approve)',
        description: 'Deactivating a category also unpublishes its published ServiceCatalog records in the same transaction.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CategoryStatusRequest' } } },
        },
        responses: {
          200: { description: 'Service category status updated' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service category not found'),
        },
      },
    },
    '/api/admin/services': {
      get: {
        tags: ['Admin Service Catalog'],
        summary: 'List, search, and filter Service Catalog entries (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 } },
          { name: 'categoryId', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] } },
          { name: 'isPublished', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['newest', 'oldest', 'name_asc', 'name_desc'], default: 'newest' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: { description: 'Paginated Service Catalog entries' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
        },
      },
      post: {
        tags: ['Admin Service Catalog'],
        summary: 'Create a Service Catalog entry (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateServiceRequest' } } },
        },
        responses: {
          201: { description: 'Service created' },
          400: errorRef('Validation error or invalid category/pricing'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          409: errorRef('Duplicate service slug', { success: false, message: 'A service with this slug already exists', code: 'SERVICE_SLUG_EXISTS' }),
        },
      },
    },
    '/api/admin/services/{publicId}': {
      get: {
        tags: ['Admin Service Catalog'],
        summary: 'Get a Service Catalog entry by publicId (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: { description: 'Service details' },
          400: errorRef('Invalid UUID'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service not found', { success: false, message: 'Service not found', code: 'SERVICE_NOT_FOUND' }),
        },
      },
      patch: {
        tags: ['Admin Service Catalog'],
        summary: 'Update a Service Catalog entry (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateServiceRequest' } } },
        },
        responses: {
          200: { description: 'Service updated' },
          400: errorRef('Validation error or invalid category/pricing'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service not found'),
          409: errorRef('Duplicate service slug, or category change while provider listings exist (SERVICE_HAS_LISTINGS)'),
        },
      },
    },
    '/api/admin/services/{publicId}/status': {
      patch: {
        tags: ['Admin Service Catalog'],
        summary: 'Activate or deactivate a Service Catalog entry (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ServiceStatusRequest' } } },
        },
        responses: {
          200: { description: 'Service status updated' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service not found'),
        },
      },
    },
    '/api/admin/services/{publicId}/publish': {
      patch: {
        tags: ['Admin Service Catalog'],
        summary: 'Publish or unpublish a Service Catalog entry (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ServicePublishRequest' } } },
        },
        responses: {
          200: { description: 'Service publication status updated' },
          400: errorRef('Cannot publish inactive service or under inactive category'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service not found'),
        },
      },
    },
    '/api/admin/services/{publicId}/listings': {
      get: {
        tags: ['Admin Service Listings'],
        summary: 'Provider listings that offer this catalog service (requires services.approve)',
        description:
          'Returns the catalog service summary (with its default pricing and availability) and its provider listings. Each listing shows the provider pricing separately from the catalog default pricing.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'REJECTED', 'PAUSED', 'ARCHIVED'] },
          },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: {
            description: 'Catalog service summary and paginated listings',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    message: { type: 'string' },
                    data: {
                      type: 'object',
                      properties: {
                        service: { $ref: '#/components/schemas/CatalogServiceSummary' },
                        items: { type: 'array', items: { $ref: '#/components/schemas/ServiceListing' } },
                        pagination: { type: 'object' },
                      },
                    },
                  },
                },
              },
            },
          },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service not found'),
        },
      },
    },
    '/api/admin/service-listings': {
      get: {
        tags: ['Admin Service Listings'],
        summary: 'List all provider service listings with counts (requires services.approve)',
        description:
          'Supports filtering by q (provider/service name), categoryId, servicePublicId, providerPublicId (Phase 6.11: one provider only), status, sort, and pagination. All filters combine (AND). `counts` (total and pendingApproval) are platform-wide, not filtered.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 120 } },
          { name: 'categoryId', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'servicePublicId', in: 'query', schema: { type: 'string', format: 'uuid' } },
          {
            name: 'providerPublicId',
            in: 'query',
            schema: { type: 'string', format: 'uuid' },
            description: 'Only the listings of this provider (the provider\'s user public id). An invalid id is a 400 VALIDATION_ERROR on `providerPublicId`; an unknown id returns an empty list.',
          },
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'REJECTED', 'PAUSED', 'ARCHIVED'] },
          },
          {
            name: 'sort',
            in: 'query',
            schema: { type: 'string', enum: ['updatedAt_desc', 'updatedAt_asc', 'createdAt_desc', 'createdAt_asc'], default: 'updatedAt_desc' },
          },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: { description: 'Provider listings with pagination and counts' },
          400: errorRef('Invalid query parameters (e.g. providerPublicId is not a UUID)', {
            success: false,
            message: 'Validation failed',
            code: 'VALIDATION_ERROR',
            details: [{ field: 'providerPublicId', message: 'Invalid provider ID' }],
          }),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
        },
      },
    },
    '/api/admin/service-listings/{id}': {
      get: {
        tags: ['Admin Service Listings'],
        summary: 'Get provider service listing details (requires services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: 'Provider listing details' },
          400: errorRef('Invalid listing id'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service listing not found', { success: false, message: 'Service listing not found', code: 'LISTING_NOT_FOUND' }),
        },
      },
    },
    '/api/admin/service-listings/{id}/decision': {
      post: {
        tags: ['Admin Service Listings'],
        summary: 'Approve or reject (deactivate) a provider listing (requires services.approve)',
        description:
          'APPROVE needs a PENDING_APPROVAL listing, an available catalog service, an APPROVED provider and a listing coverage radius within the CURRENT Admin maximum (else 409 COVERAGE_RADIUS_ABOVE_MAXIMUM; the radius is never capped). REJECT needs a note. Audit-logged.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ServiceListingDecisionRequest' } } },
        },
        responses: {
          200: { description: 'Listing approved or rejected' },
          400: errorRef('Validation error (e.g. REJECT without a note)'),
          ...commonAuthErrors,
          403: errorRef('Missing services.approve permission'),
          404: errorRef('Service listing not found', { success: false, message: 'Service listing not found', code: 'LISTING_NOT_FOUND' }),
          409: errorRef('Invalid transition, catalog service unavailable, provider not approved, listing radius above the current maximum (COVERAGE_RADIUS_ABOVE_MAXIMUM), or concurrent change', {
            success: false,
            message: 'A PUBLISHED listing cannot be changed with APPROVE',
            code: 'INVALID_LISTING_TRANSITION',
          }),
        },
      },
    },
    '/api/provider/service-catalog': {
      get: {
        tags: ['Provider Service Listings'],
        summary: 'Catalog services a provider can list (ACTIVE + published + active SERVICE category)',
        security: [{ AppBearerAuth: [] }],
        parameters: [
          activeRoleHeaderParam,
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 } },
          { name: 'categoryId', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: { description: 'Paginated eligible catalog services (with Admin default pricing for reference)' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active', { success: false, message: 'This action requires one of these roles: SERVICE_PROVIDER', code: 'ROLE_REQUIRED' }),
        },
      },
    },
    '/api/provider/services': {
      get: {
        tags: ['Provider Service Listings'],
        summary: "The signed-in provider's own listings",
        security: [{ AppBearerAuth: [] }],
        parameters: [
          activeRoleHeaderParam,
          {
            name: 'status',
            in: 'query',
            schema: { type: 'string', enum: ['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'REJECTED', 'PAUSED', 'ARCHIVED'] },
          },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: { description: 'Paginated listings' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
        },
      },
      post: {
        tags: ['Provider Service Listings'],
        summary: 'Create a listing for a catalog service (status PENDING_APPROVAL)',
        description:
          'One listing per provider per catalog service. Category and currency come from the catalog service; pricing is the provider\'s own and is never copied from the catalog.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateServiceListingRequest' } } },
        },
        responses: {
          201: { description: 'Listing created and sent for Admin approval' },
          400: errorRef('Validation error or invalid pricing/location'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
          404: errorRef('Catalog service not found', { success: false, message: 'Service not found in the catalog', code: 'SERVICE_NOT_FOUND' }),
          409: errorRef('Catalog service unavailable, or a listing for it already exists', {
            success: false,
            message: 'You already have a listing for this service. Edit that listing instead.',
            code: 'LISTING_ALREADY_EXISTS',
          }),
        },
      },
    },
    '/api/provider/services/{serviceId}': {
      get: {
        tags: ['Provider Service Listings'],
        summary: 'One of the provider\'s own listings',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'serviceId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: 'Listing' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
          404: errorRef('Not found, or not owned by this provider', { success: false, message: 'Service listing not found', code: 'LISTING_NOT_FOUND' }),
        },
      },
      patch: {
        tags: ['Provider Service Listings'],
        summary: 'Edit one of the provider\'s own listings',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'serviceId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateServiceListingRequest' } } },
        },
        responses: {
          200: { description: 'Listing updated (re-sent for approval if it was PUBLISHED, PAUSED or REJECTED)' },
          400: errorRef('Validation error or invalid pricing/location'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
          404: errorRef('Not found, or not owned by this provider'),
          409: errorRef('Archived listing, catalog service unavailable, or concurrent change'),
        },
      },
    },
    '/api/provider/services/{serviceId}/status': {
      post: {
        tags: ['Provider Service Listings'],
        summary: 'Pause, resume, submit or archive one of the provider\'s own listings',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'serviceId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ServiceListingStatusRequest' } } },
        },
        responses: {
          200: { description: 'Listing status changed' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
          404: errorRef('Not found, or not owned by this provider'),
          409: errorRef('Transition not allowed, never approved, catalog service unavailable, or concurrent change'),
        },
      },
    },
    '/api/services/categories': {
      get: {
        tags: ['Public Service Catalog'],
        summary: 'Active SERVICE categories with their published-service count',
        security: [],
        responses: {
          200: {
            description: 'Categories',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    message: { type: 'string' },
                    data: { type: 'object', properties: { items: { type: 'array', items: { $ref: '#/components/schemas/PublicServiceCategory' } } } },
                  },
                },
              },
            },
          },
          400: errorRef('Unknown query parameter'),
          429: errorRef('Too many requests'),
        },
      },
    },
    '/api/services': {
      get: {
        tags: ['Public Service Catalog'],
        summary: 'Browse / search discoverable catalog services',
        security: [],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 }, description: 'Matches service name, description or category name' },
          { name: 'categoryId', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        ],
        responses: {
          200: {
            description: 'Paginated services',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    message: { type: 'string' },
                    data: {
                      type: 'object',
                      properties: {
                        items: { type: 'array', items: { $ref: '#/components/schemas/PublicService' } },
                        pagination: {
                          type: 'object',
                          properties: { page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' } },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          400: errorRef('Validation error (e.g. pageSize > 50, unknown parameter)'),
          429: errorRef('Too many requests'),
        },
      },
    },
    '/api/services/{publicId}': {
      get: {
        tags: ['Public Service Catalog'],
        summary: 'One discoverable catalog service',
        security: [],
        parameters: [{ name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: {
            description: 'Service',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { success: { type: 'boolean', example: true }, message: { type: 'string' }, data: { $ref: '#/components/schemas/PublicService' } },
                },
              },
            },
          },
          400: errorRef('publicId is not a UUID'),
          404: errorRef('Unknown, inactive, unpublished, or in an inactive / non-SERVICE category', {
            success: false,
            message: 'Service not found',
            code: 'SERVICE_NOT_FOUND',
          }),
          429: errorRef('Too many requests'),
        },
      },
    },
    '/api/provider/service-areas': {
      get: {
        tags: ['Provider Service Areas'],
        summary: "The signed-in provider's own service areas (max 20)",
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        responses: {
          200: { description: '`{ items: ServiceArea[], limit: 20 }`' },
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
        },
      },
      post: {
        tags: ['Provider Service Areas'],
        summary: 'Add a service area',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateServiceAreaRequest' } } } },
        responses: {
          201: { description: 'Service area created (`ServiceArea`)' },
          400: errorRef('Validation error (range, decimals, (0,0) location)'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
          409: errorRef('Same centre and radius already exists, or the 20-area limit is reached', {
            success: false,
            message: 'You already have a service area with this centre and radius',
            code: 'SERVICE_AREA_DUPLICATE',
          }),
        },
      },
    },
    '/api/provider/service-areas/{areaId}': {
      patch: {
        tags: ['Provider Service Areas'],
        summary: 'Edit one of the provider\'s own service areas',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'areaId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateServiceAreaRequest' } } } },
        responses: {
          200: { description: 'Service area updated (`ServiceArea`)' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
          404: errorRef('Not found, or not owned by this provider', { success: false, message: 'Service area not found', code: 'SERVICE_AREA_NOT_FOUND' }),
          409: errorRef('Another area already has this centre and radius'),
        },
      },
      delete: {
        tags: ['Provider Service Areas'],
        summary: 'Delete one of the provider\'s own service areas',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'areaId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: '`{ id, deleted: true }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
          404: errorRef('Not found, or not owned by this provider'),
        },
      },
    },
    '/api/provider/coverage': {
      get: {
        tags: ['Provider Coverage'],
        summary: 'Coverage overview: Base Location, every listing\'s radius / effective centre / area count, current limits',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        responses: {
          200: {
            description:
              '`{ baseLocation: ProviderBaseLocation, services: [{ listingId, title, status, service, coverageRadiusKm, radiusAboveCurrentMaximum, effectiveCentre, additionalServiceAreas }], providerWideServiceAreas, settings: { defaultRadiusKm, maxRadiusKm, maxAreasPerListing, updatesAllowed } }`',
          },
          400: errorRef('Unknown query parameter'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
        },
      },
    },
    '/api/provider/coverage/base-location': {
      get: {
        tags: ['Provider Coverage'],
        summary: 'The provider\'s Base Location',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        responses: {
          200: { description: '`{ baseLocation: ProviderBaseLocation, updatesAllowed }`' },
          400: errorRef('Unknown query parameter'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
        },
      },
      put: {
        tags: ['Provider Coverage'],
        summary: 'Set (replace) the Base Location',
        description: 'Never changes the provider\'s approval status. Blocked for approved providers when the Admin turned coverage updates off.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/BaseLocationRequest' } } } },
        responses: {
          200: { description: '`{ baseLocation: ProviderBaseLocation }`' },
          400: errorRef('Validation error (pair, range, decimals, (0, 0), country code)'),
          ...commonAuthErrors,
          403: errorRef('Role not active, no provider profile, or coverage updates turned off by the Admin', {
            success: false,
            message: 'Coverage changes are turned off by the Admin for approved providers. Contact support to change your coverage.',
            code: 'COVERAGE_UPDATES_DISABLED',
          }),
        },
      },
    },
    '/api/provider/services/{serviceId}/coverage': {
      get: {
        tags: ['Provider Coverage'],
        summary: 'Coverage of one of the provider\'s listings (radius, effective centre, Additional Service Areas)',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'serviceId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 }, description: 'Listing id (as in /api/provider/services)' }],
        responses: {
          200: { description: '`ListingCoverage`', content: { 'application/json': { schema: { type: 'object', properties: { success: { type: 'boolean' }, message: { type: 'string' }, data: { $ref: '#/components/schemas/ListingCoverage' } } } } } },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
          404: errorRef('Not found, or another provider\'s listing', { success: false, message: 'Service listing not found', code: 'LISTING_NOT_FOUND' }),
        },
      },
      patch: {
        tags: ['Provider Coverage'],
        summary: 'Change the listing coverage radius',
        description: 'Saved on the listing and on the requested service. The listing keeps its status (no re-review). ARCHIVED listings cannot be changed.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'serviceId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ListingCoverageRequest' } } } },
        responses: {
          200: { description: '`ListingCoverage`' },
          400: errorRef('Validation error, or above the current Admin maximum', {
            success: false,
            message: 'Coverage radius can be at most 50 km',
            code: 'COVERAGE_RADIUS_ABOVE_MAXIMUM',
            details: [{ field: 'coverageRadiusKm', message: '60 km is above the maximum of 50 km' }],
          }),
          ...commonAuthErrors,
          403: errorRef('Role not active, no provider profile, or coverage updates turned off (COVERAGE_UPDATES_DISABLED)'),
          404: errorRef('Not found, or another provider\'s listing'),
          409: errorRef('Archived listing', { success: false, message: 'Archived listings cannot be changed. Submit it for approval first.', code: 'LISTING_ARCHIVED' }),
        },
      },
    },
    '/api/provider/services/{serviceId}/service-areas': {
      get: {
        tags: ['Provider Coverage'],
        summary: 'Additional Service Areas of one listing',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'serviceId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: '`{ items: CoverageArea[], limit, maxRadiusKm }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
          404: errorRef('Not found, or another provider\'s listing'),
        },
      },
      post: {
        tags: ['Provider Coverage'],
        summary: 'Add an Additional Service Area (circle) to one listing',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'serviceId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateCoverageAreaRequest' } } } },
        responses: {
          201: { description: '`{ area: CoverageArea }`' },
          400: errorRef('Validation error (type label, range, decimals, (0, 0)) or radius above the Admin maximum (COVERAGE_RADIUS_ABOVE_MAXIMUM)'),
          ...commonAuthErrors,
          403: errorRef('Role not active, no provider profile, or coverage updates turned off (COVERAGE_UPDATES_DISABLED)'),
          404: errorRef('Not found, or another provider\'s listing'),
          409: errorRef('Limit per listing reached (SERVICE_AREA_LIMIT, details { maxAreasPerListing, areasUsed }) or same centre and radius (SERVICE_AREA_DUPLICATE)', {
            success: false,
            message: 'A listing can have at most 5 Additional Service Areas',
            code: 'SERVICE_AREA_LIMIT',
            details: { maxAreasPerListing: 5, areasUsed: 5 },
          }),
        },
      },
    },
    '/api/provider/services/{serviceId}/service-areas/{areaId}': {
      patch: {
        tags: ['Provider Coverage'],
        summary: 'Edit an Additional Service Area of one listing',
        security: [{ AppBearerAuth: [] }],
        parameters: [
          activeRoleHeaderParam,
          { name: 'serviceId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
          { name: 'areaId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
        ],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateCoverageAreaRequest' } } } },
        responses: {
          200: { description: '`{ area: CoverageArea }`' },
          400: errorRef('Validation error or new radius above the Admin maximum'),
          ...commonAuthErrors,
          403: errorRef('Role not active, no provider profile, or coverage updates turned off (COVERAGE_UPDATES_DISABLED)'),
          404: errorRef('Listing or area not found for this provider / listing', { success: false, message: 'Service area not found', code: 'SERVICE_AREA_NOT_FOUND' }),
          409: errorRef('Another area of this listing has the same centre and radius (SERVICE_AREA_DUPLICATE)'),
        },
      },
      delete: {
        tags: ['Provider Coverage'],
        summary: 'Delete an Additional Service Area of one listing',
        security: [{ AppBearerAuth: [] }],
        parameters: [
          activeRoleHeaderParam,
          { name: 'serviceId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
          { name: 'areaId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
        ],
        responses: {
          200: { description: '`{ id, deleted: true }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Role not active, no provider profile, or coverage updates turned off (COVERAGE_UPDATES_DISABLED)'),
          404: errorRef('Listing or area not found for this provider / listing'),
        },
      },
    },
    '/api/provider/availability': {
      get: {
        tags: ['Provider Availability'],
        summary: "The signed-in provider's availability",
        description: 'Rate limit: 30 requests / minute per provider (`RATE_LIMIT_AVAILABILITY_READ_*`), counted instead of the general limit.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        responses: {
          200: { description: '`{ availability: ProviderAvailability }`. No row yet = OFFLINE, AVAILABLE.' },
          400: errorRef('Unknown query parameter'),
          ...commonAuthErrors,
          429: dedicatedLimitError('Too many availability requests. Please wait a moment and try again.'),
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
        },
      },
      patch: {
        tags: ['Provider Availability'],
        summary: 'Go online/offline and/or set AVAILABLE/BUSY',
        description:
          'Creates the row on first use (default AVAILABLE). Every change also records last_seen_at (server time).\n\nRate limit: 10 requests / minute per provider (`RATE_LIMIT_AVAILABILITY_WRITE_*`), counted instead of the general limit.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateAvailabilityRequest' } } } },
        responses: {
          200: { description: '`{ availability: ProviderAvailability }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          429: dedicatedLimitError('Too many availability changes. Please wait a moment and try again.'),
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
        },
      },
    },
    '/api/provider/availability/heartbeat': {
      post: {
        tags: ['Provider Availability'],
        summary: 'Keep an online provider online (send every heartbeatIntervalSeconds)',
        description:
          'Updates last_seen_at only when the provider is online. An offline provider is NOT switched on; `accepted` is then false and nothing is written.\n\nRate limit: 6 requests / minute per provider (`RATE_LIMIT_HEARTBEAT_*`), counted instead of the general limit. A normal app sends one every 30-120 seconds.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', additionalProperties: false } } } },
        responses: {
          200: { description: '`{ accepted: boolean, availability: ProviderAvailability }`' },
          400: errorRef('Body must be empty'),
          ...commonAuthErrors,
          429: dedicatedLimitError('Too many heartbeat requests. Please wait a moment and try again.'),
          403: errorRef('SERVICE_PROVIDER role is not active, or no provider profile'),
        },
      },
    },
    '/api/services/{publicId}/providers': {
      get: {
        tags: ['Provider Discovery'],
        summary: 'Approved providers near a location for one catalog service',
        description: [
          'Location: `lat` + `lng`, OR `addressId` (one of your saved addresses with map coordinates, from `GET /api/customer/addresses`) - never both. With `addressId` the search uses the coordinates saved on that address; another customer\'s address answers 404 ADDRESS_NOT_FOUND, and an address without coordinates 400 ADDRESS_LOCATION_MISSING. `location.source` tells which was used; the address itself is never returned.',
          '',
          'Eligible: listing PUBLISHED and Admin-approved; provider APPROVED with an ACTIVE SERVICE_PROVIDER role; user ACTIVE and not deleted; not your own listing.',
          'Coverage (Phase 6.9): Customer Discovery Radius AND (effective listing circle OR an applicable Additional Service Area circle). Effective centre: the listing\'s own coordinates when both are set, otherwise the provider\'s Base Location; effective radius: the listing coverage radius. Applicable areas: the provider\'s Additional Service Areas for this service plus the legacy provider-wide service areas - they apply also when the listing has its own coordinates. `distanceKm` is measured from the effective centre (from the nearest covering area centre only when there is no effective centre) and must be within the search radius. No effective centre and no covering area = not shown. Each listing (and so each provider) appears once.',
          '',
          'Radius: without `radiusKm` the search is AUTOMATIC - the smallest allowed radius (e.g. 30, 40, 50, 60 km) with at least `minResultsBeforeExpand` providers. With `radiusKm` it is snapped up to an allowed radius (capped at the maximum); add `minDistanceKm` (the previous radius) to get only the new ring.',
          '',
          'Default sort DISTANCE: nearest first, then AVAILABLE, BUSY, OFFLINE. PRICE sorts: FREE = 0, QUOTE after priced listings. RATING: unrated last.',
          '',
          'Rate limit: 60 requests / minute per signed-in user (`RATE_LIMIT_DISCOVERY_*`), counted instead of the general 100 / 15 minutes. Requests without a valid app token are counted by the general per-IP limit (and get 401).',
        ].join('\n'),
        security: [{ AppBearerAuth: [] }],
        parameters: [
          { name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'lat', in: 'query', schema: { type: 'number', minimum: -90, maximum: 90 }, description: 'With lng; at most 7 decimals' },
          { name: 'lng', in: 'query', schema: { type: 'number', minimum: -180, maximum: 180 } },
          { name: 'addressId', in: 'query', schema: { type: 'integer', minimum: 1 }, description: 'Instead of lat/lng' },
          { name: 'radiusKm', in: 'query', schema: { type: 'number', exclusiveMinimum: true, minimum: 0, maximum: 500 } },
          { name: 'minDistanceKm', in: 'query', schema: { type: 'number', minimum: 0, maximum: 500 }, description: 'Needs radiusKm; must be smaller' },
          {
            name: 'sort',
            in: 'query',
            schema: { type: 'string', enum: ['DISTANCE', 'PRICE_LOW_TO_HIGH', 'PRICE_HIGH_TO_LOW', 'RATING', 'EXPERIENCE'], default: 'DISTANCE' },
          },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        ],
        responses: {
          200: {
            description: 'Providers (possibly none)',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    message: { type: 'string' },
                    data: {
                      type: 'object',
                      properties: {
                        service: { $ref: '#/components/schemas/PublicService' },
                        location: { type: 'object', properties: { source: { type: 'string', enum: ['COORDINATES', 'ADDRESS'] } } },
                        search: {
                          type: 'object',
                          properties: {
                            mode: { type: 'string', enum: ['AUTO', 'FIXED'] },
                            radiusKm: { type: 'number', example: 40 },
                            minDistanceKm: { type: 'number', example: 0 },
                            initialRadiusKm: { type: 'number' },
                            maxRadiusKm: { type: 'number' },
                            nextRadiusKm: { type: 'number', nullable: true, description: 'Send as radiusKm (with minDistanceKm = radiusKm) to search further' },
                            expanded: { type: 'boolean' },
                            allowedRadiiKm: { type: 'array', items: { type: 'number' } },
                            sort: { type: 'string' },
                            distancePrecisionKm: { type: 'number' },
                            truncated: { type: 'boolean', description: 'true if more than 2000 providers matched' },
                          },
                        },
                        items: { type: 'array', items: { $ref: '#/components/schemas/DiscoveredProvider' } },
                        pagination: { type: 'object', properties: { page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' } } },
                      },
                    },
                  },
                },
              },
            },
          },
          400: errorRef('Validation error: missing/conflicting location, bad radius, unknown parameter, or ADDRESS_LOCATION_MISSING'),
          ...commonAuthErrors,
          429: dedicatedLimitError('Too many provider searches. Please wait a moment and try again.'),
          404: errorRef('SERVICE_NOT_FOUND (unknown or hidden service) or ADDRESS_NOT_FOUND (not your address)'),
        },
      },
    },
    '/api/customer/addresses': {
      get: {
        tags: ['Customer Addresses'],
        summary: 'Your saved addresses (default first, then newest; max 20)',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        responses: {
          200: {
            description: 'Saved addresses',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    message: { type: 'string', example: 'Your saved addresses' },
                    data: {
                      type: 'object',
                      properties: {
                        items: { type: 'array', items: { $ref: '#/components/schemas/CustomerAddress' } },
                        defaultAddressId: { type: 'integer', nullable: true, example: 12 },
                        limit: { type: 'integer', example: 20 },
                      },
                    },
                  },
                },
              },
            },
          },
          400: errorRef('Unknown query parameter'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role missing (ROLE_REQUIRED) or another role selected with X-Active-Role (ACTIVE_ROLE_MISMATCH)'),
        },
      },
      post: {
        tags: ['Customer Addresses'],
        summary: 'Save a new address',
        description:
          'The owner is always the signed-in user (no user id field is accepted). The new address becomes the default when `isDefault` is true, when it is your first address, or when you have no default yet; any previous default is cleared in the same transaction.\n\nCoordinates come from the app (GPS, map pin or address search). The server does not geocode.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateCustomerAddressRequest' } } } },
        responses: {
          201: { description: '`{ address: CustomerAddress }`' },
          400: errorRef('Validation error (empty text, label, PIN code, coordinate range/pair/(0,0), unknown field)', {
            success: false,
            message: 'Validation failed',
            code: 'VALIDATION_ERROR',
            details: [{ field: 'longitude', message: 'latitude and longitude must be sent together' }],
          }),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role missing, or another role selected'),
          409: errorRef('20-address limit reached', { success: false, message: 'You can save at most 20 addresses', code: 'ADDRESS_LIMIT' }),
        },
      },
    },
    '/api/customer/addresses/{addressId}': {
      get: {
        tags: ['Customer Addresses'],
        summary: 'One of your saved addresses',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'addressId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: '`{ address: CustomerAddress }`' },
          400: errorRef('Invalid addressId'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role missing, or another role selected'),
          404: errorRef('Unknown, or another customer\'s address', { success: false, message: 'Saved address not found', code: 'ADDRESS_NOT_FOUND' }),
        },
      },
      patch: {
        tags: ['Customer Addresses'],
        summary: 'Change one of your saved addresses (partial)',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'addressId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateCustomerAddressRequest' } } } },
        responses: {
          200: { description: '`{ address: CustomerAddress }`' },
          400: errorRef('Validation error (also: PIN code does not match the saved country)'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role missing, or another role selected'),
          404: errorRef('Unknown, or another customer\'s address (ADDRESS_NOT_FOUND)'),
        },
      },
      delete: {
        tags: ['Customer Addresses'],
        summary: 'Delete one of your saved addresses',
        description:
          'Deleting the default makes your most recently added remaining address the default (`defaultAddressId` in the response; null when no address is left). Past bookings keep their own copy of the address.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'addressId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: '`{ id, deleted: true, defaultAddressId: integer | null }`' },
          400: errorRef('Invalid addressId'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role missing, or another role selected'),
          404: errorRef('Unknown, or another customer\'s address (ADDRESS_NOT_FOUND)'),
        },
      },
    },
    '/api/customer/addresses/{addressId}/default': {
      patch: {
        tags: ['Customer Addresses'],
        summary: 'Make this your default address',
        description: 'Clears every other default and sets this one in a single transaction. Calling it again is harmless. The body must be empty.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'addressId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', additionalProperties: false } } } },
        responses: {
          200: { description: '`{ address: CustomerAddress }` with `isDefault: true`' },
          400: errorRef('Invalid addressId, or a non-empty body'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role missing, or another role selected'),
          404: errorRef('Unknown, or another customer\'s address (ADDRESS_NOT_FOUND)'),
        },
      },
    },
    '/api/services/{publicId}/bookings': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Book a provider for this catalog service',
        description: [
          'Checked on the server at booking time: the service is active and published in an active SERVICE category; the provider account is active, approved and holds the SERVICE_PROVIDER role; the provider has a PUBLISHED, Admin-approved listing for this service; the saved address is yours and has a map location; the provider\'s coverage (the same rule as discovery) includes the address; the time is 30 minutes to 30 days ahead.',
          '',
          'Creates the booking with status `REQUESTED`, the address and service snapshots, the listing price, and a `BOOKING_CREATED` history event, in one transaction. Duplicate protection: the same provider at the same time while an earlier booking is REQUESTED/ACCEPTED -> 409 `DUPLICATE_BOOKING`; an `idempotencyKey` replay -> 200 with the existing booking. At most 10 REQUESTED bookings per customer (configurable).',
        ].join('\n'),
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateBookingRequest' },
              example: {
                providerPublicId: '7b3e1c9a-2f4d-4e8b-9c1a-5d6e7f8a9b0c',
                addressId: 12,
                scheduledAt: '2026-12-20T10:30:00+05:30',
                customerNote: 'AC is not cooling',
                idempotencyKey: 'c1f0e2b4-booking-01',
              },
            },
          },
        },
        responses: {
          201: {
            description: 'Booking requested',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean', example: true },
                    message: { type: 'string', example: 'Booking requested' },
                    data: { type: 'object', properties: { booking: { $ref: '#/components/schemas/CustomerBooking' }, created: { type: 'boolean', example: true } } },
                  },
                },
              },
            },
          },
          200: { description: 'Same idempotencyKey and request: the existing booking, `created: false` (message "Booking already requested")' },
          400: errorRef('VALIDATION_ERROR (unknown field such as price/customerId, bad date), BOOKING_TIME_TOO_SOON, BOOKING_TIME_TOO_FAR or ADDRESS_LOCATION_MISSING', {
            success: false,
            message: 'Choose a time at least 30 minutes from now',
            code: 'BOOKING_TIME_TOO_SOON',
            details: [{ field: 'scheduledAt', message: 'Too early' }],
          }),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role missing (ROLE_REQUIRED) or another role selected (ACTIVE_ROLE_MISMATCH)'),
          404: errorRef('SERVICE_NOT_FOUND, PROVIDER_NOT_FOUND or ADDRESS_NOT_FOUND (not your address)'),
          409: errorRef('PROVIDER_NOT_AVAILABLE, OUTSIDE_SERVICE_AREA, CANNOT_BOOK_OWN_SERVICE, DUPLICATE_BOOKING, IDEMPOTENCY_KEY_REUSED or BOOKING_LIMIT', {
            success: false,
            message: 'This provider does not serve the selected address',
            code: 'OUTSIDE_SERVICE_AREA',
          }),
        },
      },
    },
    '/api/customer/bookings': {
      get: {
        tags: ['Service Bookings'],
        summary: 'Your bookings (newest first)',
        security: [{ AppBearerAuth: [] }],
        parameters: [
          activeRoleHeaderParam,
          { name: 'group', in: 'query', schema: { type: 'string', enum: ['ongoing', 'completed', 'cancelled'] }, description: 'Tab of the booking list, instead of status. ongoing = REQUESTED, ACCEPTED, IN_PROGRESS, DISPUTED; cancelled = CANCELLED, REJECTED' },
          { name: 'needsReview', in: 'query', schema: { type: 'string', enum: ['true'] }, description: 'Only completed bookings you have not rated yet' },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['REQUESTED', 'ACCEPTED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED'] } },
          { name: 'scheduledFrom', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'scheduledAt >= this (with a time zone)' },
          { name: 'scheduledTo', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        ],
        responses: {
          200: { description: '`{ items: CustomerBooking[], pagination: { page, pageSize, total } }`' },
          400: errorRef('Invalid filter or pageSize above 50'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role missing, or another role selected'),
        },
      },
    },
    '/api/customer/bookings/{bookingId}': {
      get: {
        tags: ['Service Bookings'],
        summary: 'One of your bookings',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: '`{ booking: CustomerBooking }`' },
          400: errorRef('Invalid bookingId'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role missing, or another role selected'),
          404: errorRef('Unknown, or another customer\'s booking', { success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' }),
        },
      },
    },
    '/api/customer/bookings/{bookingId}/cancel': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Cancel one of your bookings',
        description:
          'REQUESTED: any time. ACCEPTED: until `cancelCutoffMinutes` (default 60) before `scheduledAt` (see `cancelDeadline`). Cancelling an already cancelled booking returns 200 with `alreadyCancelled: true` and changes nothing. No fee or refund in this phase.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: false,
          content: { 'application/json': { schema: { type: 'object', additionalProperties: false, properties: { reason: { type: 'string', maxLength: 500 } } }, example: { reason: 'Plans changed' } } },
        },
        responses: {
          200: { description: '`{ booking: CustomerBooking, alreadyCancelled: boolean }`' },
          400: errorRef('Invalid bookingId or reason'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role missing, or another role selected'),
          404: errorRef('Unknown, or another customer\'s booking (BOOKING_NOT_FOUND)'),
          409: errorRef('CANCELLATION_WINDOW_CLOSED (details.cancelDeadline), INVALID_BOOKING_TRANSITION (rejected/completed) or BOOKING_STATUS_CHANGED (changed at the same moment)', {
            success: false,
            message: 'An accepted booking can be cancelled until 60 minutes before its start time',
            code: 'CANCELLATION_WINDOW_CLOSED',
            details: { cancelDeadline: '2026-12-20T04:00:00.000Z' },
          }),
        },
      },
    },
    '/api/provider/bookings': {
      get: {
        tags: ['Service Bookings'],
        summary: 'Bookings assigned to you (newest first)',
        security: [{ AppBearerAuth: [] }],
        parameters: [
          activeRoleHeaderParam,
          { name: 'group', in: 'query', schema: { type: 'string', enum: ['ongoing', 'completed', 'cancelled'] }, description: 'Tab of the booking list, instead of status. ongoing = REQUESTED, ACCEPTED, IN_PROGRESS, DISPUTED; cancelled = CANCELLED, REJECTED' },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['REQUESTED', 'ACCEPTED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED'] }, description: 'REQUESTED = incoming requests' },
          { name: 'scheduledFrom', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'scheduledTo', in: 'query', schema: { type: 'string', format: 'date-time' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        ],
        responses: {
          200: { description: '`{ items: ProviderBooking[], pagination: { page, pageSize, total } }`' },
          400: errorRef('Invalid filter or pageSize above 50'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role missing or not active, another role selected, or no provider profile'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}': {
      get: {
        tags: ['Service Bookings'],
        summary: 'One of your bookings',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: '`{ booking: ProviderBooking }`' },
          400: errorRef('Invalid bookingId'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('Unknown, or another provider\'s booking (BOOKING_NOT_FOUND)'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/accept': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Accept a REQUESTED booking',
        description:
          'Only a REQUESTED booking whose time has not passed, while your listing is still PUBLISHED and the service is still available. Records `respondedAt` and a BOOKING_ACCEPTED event. The body must be empty. Price and address cannot be changed.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', additionalProperties: false } } } },
        responses: {
          200: { description: '`{ booking: ProviderBooking }` with the full address' },
          400: errorRef('Invalid bookingId, or a non-empty body'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('Unknown, or another provider\'s booking (BOOKING_NOT_FOUND)'),
          409: errorRef('INVALID_BOOKING_TRANSITION (already decided / cancelled), BOOKING_EXPIRED, BOOKING_NO_LONGER_ELIGIBLE or BOOKING_STATUS_CHANGED', {
            success: false,
            message: 'This booking is ACCEPTED and cannot be changed with ACCEPT',
            code: 'INVALID_BOOKING_TRANSITION',
            details: { status: 'ACCEPTED', action: 'ACCEPT' },
          }),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/reject': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Reject a REQUESTED booking',
        description: 'Only a REQUESTED booking. The optional reason is shown to the customer. Records `respondedAt` and a BOOKING_REJECTED event.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: false,
          content: { 'application/json': { schema: { type: 'object', additionalProperties: false, properties: { reason: { type: 'string', maxLength: 500 } } }, example: { reason: 'Fully booked that day' } } },
        },
        responses: {
          200: { description: '`{ booking: ProviderBooking }`' },
          400: errorRef('Invalid bookingId or reason'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('Unknown, or another provider\'s booking (BOOKING_NOT_FOUND)'),
          409: errorRef('INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/start': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Start an ACCEPTED booking (ACCEPTED -> IN_PROGRESS)',
        description: 'Only an eligible approved provider owning the booking can start it. Records a BOOKING_STARTED event.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', additionalProperties: false }, example: {} } } },
        responses: {
          200: { description: '`{ booking: ProviderBooking }`' },
          400: errorRef('Invalid bookingId or unexpected body fields'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role / approved profile required'),
          404: errorRef('Unknown, or another provider\'s booking (BOOKING_NOT_FOUND)'),
          409: errorRef('INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/progress': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Add a progress update to an IN_PROGRESS booking',
        description: 'Appends a BOOKING_PROGRESS_UPDATED event with the required progress note.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', required: ['note'], additionalProperties: false, properties: { note: { type: 'string', minLength: 1, maxLength: 500 } } },
              example: { note: 'Arrived on site and started AC servicing' },
            },
          },
        },
        responses: {
          200: { description: '`{ booking: ProviderBooking }`' },
          400: errorRef('Invalid bookingId or missing/invalid note'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role / approved profile required'),
          404: errorRef('Unknown, or another provider\'s booking (BOOKING_NOT_FOUND)'),
          409: errorRef('INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/complete': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Complete an IN_PROGRESS booking with the final amount (IN_PROGRESS -> COMPLETED)',
        description:
          'The provider writes the total the customer pays in cash. For a QUOTE booking an accepted quote is needed (409 QUOTE_NOT_ACCEPTED); `finalAmount` can be left out (the quote) or be lower, not higher. Otherwise `finalAmount` must be more than 0, except for a FREE service (leave it out or send 0). Only an admin can correct it afterwards. Records a BOOKING_COMPLETED event and notifies the customer.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  finalAmount: { oneOf: [{ type: 'number', minimum: 0 }, { type: 'string' }], description: 'At most 2 decimals' },
                  note: { type: 'string', maxLength: 500 },
                },
              },
              example: { finalAmount: 650, note: 'Gas refilled' },
            },
          },
        },
        responses: {
          200: { description: '`{ booking: ProviderBooking }`' },
          400: errorRef('Invalid input, or INVALID_FINAL_AMOUNT'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role / approved profile required'),
          404: errorRef('Unknown, or another provider\'s booking (BOOKING_NOT_FOUND)'),
          409: errorRef('INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/cancel': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Provider cancels an ACCEPTED booking (ACCEPTED -> CANCELLED)',
        description: 'Before the work starts. The reason is required and shown to the customer, who is notified. A REQUESTED booking is rejected instead (`/reject`).',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', required: ['reason'], additionalProperties: false, properties: { reason: { type: 'string', minLength: 1, maxLength: 500 } } },
              example: { reason: 'My vehicle broke down' },
            },
          },
        },
        responses: {
          200: { description: '`{ booking: ProviderBooking }`' },
          400: errorRef('Invalid bookingId or missing reason'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('Unknown, or another provider\'s booking (BOOKING_NOT_FOUND)'),
          409: errorRef('INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/customer/bookings/{bookingId}/reschedule': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Move a booking to another time',
        description: 'REQUESTED any time, ACCEPTED until the cancellation cutoff. The booking returns to REQUESTED: the provider has to accept the new time and is notified.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['scheduledAt'], additionalProperties: false, properties: { scheduledAt: { type: 'string', format: 'date-time' } } }, example: { scheduledAt: '2026-12-21T10:30:00+05:30' } } },
        },
        responses: {
          200: { description: '`{ booking: CustomerBooking }`' },
          400: errorRef('Validation error, BOOKING_TIME_TOO_SOON, BOOKING_TIME_TOO_FAR or SAME_BOOKING_TIME'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role required'),
          404: errorRef('Not found'),
          409: errorRef('SLOT_UNAVAILABLE, DUPLICATE_BOOKING, CANCELLATION_WINDOW_CLOSED, INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/customer/bookings/{bookingId}/review': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Rate a COMPLETED booking (once)',
        description: 'Updates the provider rating shown in discovery. The provider is notified.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['rating'], additionalProperties: false, properties: { rating: { type: 'integer', minimum: 1, maximum: 5 }, comment: { type: 'string', maxLength: 1000, nullable: true } } }, example: { rating: 5, comment: 'Quick and clean work' } } },
        },
        responses: {
          201: { description: '`{ booking: CustomerBooking }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role required'),
          404: errorRef('Not found'),
          409: errorRef('REVIEW_EXISTS or INVALID_BOOKING_TRANSITION'),
        },
      },
    },
    '/api/customer/bookings/{bookingId}/dispute': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Report a problem with a COMPLETED booking (COMPLETED -> DISPUTED)',
        description: 'Once per booking, within 72 hours after completion. An admin settles it. The provider is notified and sees the reason.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['reason'], additionalProperties: false, properties: { reason: { type: 'string', minLength: 10, maxLength: 500 } } }, example: { reason: 'The AC stopped cooling again the same day' } } },
        },
        responses: {
          200: { description: '`{ booking: CustomerBooking }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role required'),
          404: errorRef('Not found'),
          409: errorRef('DISPUTE_NOT_ALLOWED or INVALID_BOOKING_TRANSITION'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/cash-received': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Record that the customer paid the final amount in cash',
        description: 'COMPLETED or DISPUTED bookings with a final amount above 0. Repeating it is safe (`alreadyReceived: true`). The customer is notified.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', additionalProperties: false }, example: {} } } },
        responses: {
          200: { description: '`{ booking: ProviderBooking, alreadyReceived }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('Not found'),
          409: errorRef('NOTHING_TO_PAY or INVALID_BOOKING_TRANSITION'),
        },
      },
    },
    '/api/provider/cash-summary': {
      get: {
        tags: ['Service Bookings'],
        summary: 'Cash received and still to collect',
        description: 'Completed bookings of this provider, optionally by scheduled time.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'scheduledFrom', in: 'query', schema: { type: 'string', format: 'date-time' } }, { name: 'scheduledTo', in: 'query', schema: { type: 'string', format: 'date-time' } }],
        responses: {
          200: { description: '`{ currency, received: { bookings, amount }, pending: { bookings, amount } }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('Not found'),
        },
      },
    },
    '/api/providers/{publicId}/reviews': {
      get: {
        tags: ['Service Bookings'],
        summary: 'Reviews of a provider, newest first',
        description: 'For any signed-in app user. Reviewers appear with their first name only (null for a deleted account).',
        security: [{ AppBearerAuth: [] }],
        parameters: [
          { name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        ],
        responses: {
          200: { description: '`{ items: [{ id, rating, comment, reviewerName, createdAt }], summary: { average, count }, pagination }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Account suspended or pending'),
          404: errorRef('Not found'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/quote': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Offer a price for a QUOTE booking',
        description: 'While ACCEPTED or IN_PROGRESS. A new quote withdraws the one still waiting. The customer is notified.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['amount'], additionalProperties: false, properties: { amount: { oneOf: [{ type: 'number' }, { type: 'string' }], description: 'More than 0' }, details: { type: 'string', maxLength: 500 } } }, example: { amount: 900, details: 'New pipe and labour' } } },
        },
        responses: {
          201: { description: '`{ booking: ProviderBooking }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('Not found'),
          409: errorRef('NOT_QUOTE_BOOKING or INVALID_BOOKING_TRANSITION'),
        },
      },
    },
    '/api/customer/bookings/{bookingId}/quote-decision': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Accept or refuse the offered price',
        description: 'Send the `quote.id` that was shown. Accepting sets `pricing.quotedAmount`, the most the provider can charge without a new quote.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['quoteId', 'decision'], additionalProperties: false, properties: { quoteId: { type: 'integer' }, decision: { type: 'string', enum: ['ACCEPT', 'REJECT'] } } }, example: { quoteId: 12, decision: 'ACCEPT' } } },
        },
        responses: {
          200: { description: '`{ booking: CustomerBooking }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role required'),
          404: errorRef('Not found'),
          409: errorRef('QUOTE_NOT_OPEN, NOT_QUOTE_BOOKING, INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/location': {
      put: {
        tags: ['Service Bookings'],
        summary: 'Send the current position while on the way',
        description: 'Only while `canShareLocation`: ACCEPTED, from 2 hours before until 4 hours after the booked time. Send every `updateEverySeconds`. Only the latest position is kept; the first one notifies the customer. Sharing ends by itself when the work starts or the booking is cancelled or moved.\n\nRate limit: 30 requests / minute per user, counted instead of the general limit.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['latitude', 'longitude'], additionalProperties: false, properties: { latitude: { type: 'number', minimum: -90, maximum: 90 }, longitude: { type: 'number', minimum: -180, maximum: 180 } } }, example: { latitude: 22.58, longitude: 88.37 } } },
        },
        responses: {
          200: { description: '`{ sharing: true, updateEverySeconds }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('BOOKING_NOT_FOUND'),
          409: errorRef('LOCATION_NOT_ALLOWED'),
          429: dedicatedLimitError('Too many location requests. Please wait a moment and try again.'),
        },
      },
      delete: {
        tags: ['Service Bookings'],
        summary: 'Stop sharing the position',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: '`{ sharing: false }`; the position is deleted' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('BOOKING_NOT_FOUND'),
        },
      },
    },
    '/api/customer/bookings/{bookingId}/provider-location': {
      get: {
        tags: ['Service Bookings'],
        summary: 'Where the provider is, on the way to the booking',
        description: '`location` is null while the provider is not sharing or was silent for 10 minutes. `isLive` is false when the position is older than 60 seconds. `distanceKm` is a straight line. `eta` is by road, recalculated every 2 minutes, and null without a live position or when the map service is off.\n\nRate limit: 30 requests / minute per user, counted instead of the general limit.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: '`{ canTrack, location: { latitude, longitude, updatedAt, isLive, distanceKm } | null, eta: { minutes, arrivesAt, roadDistanceKm, calculatedAt } | null, refreshAfterSeconds }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role required'),
          404: errorRef('BOOKING_NOT_FOUND'),
          429: dedicatedLimitError('Too many location requests. Please wait a moment and try again.'),
        },
      },
    },
    '/api/customer/bookings/{bookingId}/messages': {
      get: {
        tags: ['Service Bookings'],
        summary: 'Chat messages of a booking (customer)',
        description:
          'Oldest first. Without a cursor: the latest messages; `beforeId`: older ones; `afterId`: newer ones (poll with it every 5 seconds or more while the chat is open). `canSend` is true while ACCEPTED, IN_PROGRESS or DISPUTED and for 72 hours after completion. Own messages up to `otherLastReadAt` were read by the other side.\n\nRate limit: 60 requests / minute per user, together with `/messages/read`, counted instead of the general limit.',
        security: [{ AppBearerAuth: [] }],
        parameters: [
          activeRoleHeaderParam,
          { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
          { name: 'afterId', in: 'query', schema: { type: 'integer', minimum: 1 }, description: 'Not together with beforeId' },
          { name: 'beforeId', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        ],
        responses: {
          200: { description: '`{ items: [{ id, isMine, body, createdAt }], hasMore, canSend, unreadCount, otherLastReadAt }`. `body` is null when the sender deleted their account.' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role required'),
          404: errorRef('BOOKING_NOT_FOUND'),
          429: dedicatedLimitError('Too many chat requests. Please wait a moment and try again.'),
        },
      },
      post: {
        tags: ['Service Bookings'],
        summary: 'Send a chat message (customer)',
        description: 'Text only. The other side gets a push of type `BOOKING_MESSAGE` without the text.\n\nRate limit: 20 messages / minute per user, counted instead of the general limit.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['body'], additionalProperties: false, properties: { body: { type: 'string', minLength: 1, maxLength: 1000 } } }, example: { body: 'Which floor is it?' } } },
        },
        responses: {
          201: { description: '`{ message: { id, isMine, body, createdAt } }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role required'),
          404: errorRef('BOOKING_NOT_FOUND'),
          409: errorRef('CHAT_CLOSED'),
          429: dedicatedLimitError('You are sending messages too fast. Please wait a moment and try again.'),
        },
      },
    },
    '/api/customer/bookings/{bookingId}/messages/read': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Mark chat messages as read (customer)',
        description: 'Everything up to `messageId`, the newest message on the screen. Shares the limit of reading messages.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['messageId'], additionalProperties: false, properties: { messageId: { type: 'integer', minimum: 1 } } }, example: { messageId: 87 } } },
        },
        responses: {
          200: { description: '`{ unreadCount }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('CUSTOMER role required'),
          404: errorRef('BOOKING_NOT_FOUND or MESSAGE_NOT_FOUND'),
          429: dedicatedLimitError('Too many chat requests. Please wait a moment and try again.'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/messages': {
      get: {
        tags: ['Service Bookings'],
        summary: 'Chat messages of a booking (provider)',
        description:
          'Oldest first. Without a cursor: the latest messages; `beforeId`: older ones; `afterId`: newer ones (poll with it every 5 seconds or more while the chat is open). `canSend` is true while ACCEPTED, IN_PROGRESS or DISPUTED and for 72 hours after completion. Own messages up to `otherLastReadAt` were read by the other side.\n\nRate limit: 60 requests / minute per user, together with `/messages/read`, counted instead of the general limit.',
        security: [{ AppBearerAuth: [] }],
        parameters: [
          activeRoleHeaderParam,
          { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
          { name: 'afterId', in: 'query', schema: { type: 'integer', minimum: 1 }, description: 'Not together with beforeId' },
          { name: 'beforeId', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
        ],
        responses: {
          200: { description: '`{ items: [{ id, isMine, body, createdAt }], hasMore, canSend, unreadCount, otherLastReadAt }`. `body` is null when the sender deleted their account.' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('BOOKING_NOT_FOUND'),
          429: dedicatedLimitError('Too many chat requests. Please wait a moment and try again.'),
        },
      },
      post: {
        tags: ['Service Bookings'],
        summary: 'Send a chat message (provider)',
        description: 'Text only. The other side gets a push of type `BOOKING_MESSAGE` without the text.\n\nRate limit: 20 messages / minute per user, counted instead of the general limit.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['body'], additionalProperties: false, properties: { body: { type: 'string', minLength: 1, maxLength: 1000 } } }, example: { body: 'Which floor is it?' } } },
        },
        responses: {
          201: { description: '`{ message: { id, isMine, body, createdAt } }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('BOOKING_NOT_FOUND'),
          409: errorRef('CHAT_CLOSED'),
          429: dedicatedLimitError('You are sending messages too fast. Please wait a moment and try again.'),
        },
      },
    },
    '/api/provider/bookings/{bookingId}/messages/read': {
      post: {
        tags: ['Service Bookings'],
        summary: 'Mark chat messages as read (provider)',
        description: 'Everything up to `messageId`, the newest message on the screen. Shares the limit of reading messages.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam, { name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['messageId'], additionalProperties: false, properties: { messageId: { type: 'integer', minimum: 1 } } }, example: { messageId: 87 } } },
        },
        responses: {
          200: { description: '`{ unreadCount }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('BOOKING_NOT_FOUND or MESSAGE_NOT_FOUND'),
          429: dedicatedLimitError('Too many chat requests. Please wait a moment and try again.'),
        },
      },
    },
    '/api/provider/working-hours': {
      get: {
        tags: ['Service Bookings'],
        summary: 'Own weekly working hours',
        description: 'India time. `anyTime: true` when nothing is set.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        responses: {
          200: { description: '`{ timeZone, anyTime, days: [{ weekday, start, end }] }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('Not found'),
        },
      },
      put: {
        tags: ['Service Bookings'],
        summary: 'Replace the weekly working hours',
        description: 'The whole week is replaced: a weekday left out is a day off, an empty list means bookable at any time. Existing bookings are not changed.',
        security: [{ AppBearerAuth: [] }],
        parameters: [activeRoleHeaderParam],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['days'], additionalProperties: false, properties: { days: { type: 'array', maxItems: 7, items: { type: 'object', required: ['weekday', 'start', 'end'], properties: { weekday: { type: 'integer', minimum: 0, maximum: 6, description: '0 = Sunday' }, start: { type: 'string', example: '09:00' }, end: { type: 'string', example: '18:00' } } } } } }, example: { days: [{ weekday: 1, start: '09:00', end: '18:00' }] } } },
        },
        responses: {
          200: { description: 'The saved hours (as GET)' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('SERVICE_PROVIDER role required'),
          404: errorRef('Not found'),
        },
      },
    },
    '/api/providers/{publicId}/available-times': {
      get: {
        tags: ['Service Bookings'],
        summary: 'Free start times of a provider on one day',
        description: 'Within the working hours and the booking window, `slotMinutes` apart from accepted bookings. Another customer can still be faster: booking answers 409 SLOT_UNAVAILABLE then.',
        security: [{ AppBearerAuth: [] }],
        parameters: [
          { name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'date', in: 'query', required: true, schema: { type: 'string', format: 'date' }, description: 'India date' },
        ],
        responses: {
          200: { description: '`{ date, dayOff, times: [ISO date-time] }`' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Account suspended or pending'),
          404: errorRef('Not found'),
        },
      },
    },
    '/api/admin/settings/discovery': {
      get: {
        tags: ['Admin Discovery Settings'],
        summary: 'Current discovery settings, defaults and radius preview',
        security: [{ AdminBearerAuth: [] }],
        responses: {
          200: {
            description: 'Settings',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { success: { type: 'boolean' }, message: { type: 'string' }, data: { $ref: '#/components/schemas/DiscoverySettingsView' } },
                },
              },
            },
          },
          400: errorRef('Unknown query parameter'),
          ...commonAuthErrors,
          403: errorRef('services.approve permission required', { success: false, message: 'Permission denied', code: 'PERMISSION_DENIED' }),
        },
      },
      put: {
        tags: ['Admin Discovery Settings'],
        summary: 'Save all discovery settings (Super Admin)',
        description: 'Takes effect within 60 seconds (immediately on this API instance). Audited as DISCOVERY_SETTINGS_UPDATED with before/after values.',
        security: [{ AdminBearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/DiscoverySettings' } } } },
        responses: {
          200: { description: 'Saved (`DiscoverySettingsView` + `changed`)' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Super Admin required', { success: false, message: 'Super Admin access required', code: 'SUPER_ADMIN_REQUIRED' }),
        },
      },
    },
    '/api/admin/service-bookings': {
      get: {
        tags: ['Admin Service Bookings'],
        summary: 'List service bookings (read-only, services.approve)',
        description:
          'Server-side pagination (max 50 per page) with real per-status counts (`statusCounts`, same filters except `status`). `fromDate` / `toDate` filter the scheduled date: a calendar date covers that whole day in India time (+05:30); an ISO date-time with a time zone is also accepted.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
          { name: 'search', in: 'query', schema: { type: 'string', maxLength: 100 }, description: 'Booking code, customer name, provider name or provider display name' },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['REQUESTED', 'ACCEPTED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED'] } },
          { name: 'servicePublicId', in: 'query', schema: { type: 'string', format: 'uuid' }, description: 'Catalog service' },
          { name: 'fromDate', in: 'query', schema: { type: 'string', example: '2026-12-20' } },
          { name: 'toDate', in: 'query', schema: { type: 'string', example: '2026-12-31' }, description: 'Inclusive' },
          { name: 'sortBy', in: 'query', schema: { type: 'string', enum: ['createdAt', 'scheduledAt'], default: 'createdAt' } },
          { name: 'sortOrder', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' } },
        ],
        responses: {
          200: {
            description: 'Bookings',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    message: { type: 'string' },
                    data: {
                      type: 'object',
                      properties: {
                        items: { type: 'array', items: { $ref: '#/components/schemas/AdminBookingListItem' } },
                        statusCounts: { type: 'object', additionalProperties: { type: 'integer' }, example: { REQUESTED: 3, ACCEPTED: 1, REJECTED: 0, IN_PROGRESS: 0, COMPLETED: 0, CANCELLED: 2, DISPUTED: 0 } },
                        pagination: { $ref: '#/components/schemas/Pagination' },
                      },
                    },
                  },
                },
              },
            },
          },
          400: errorRef('Validation error (unknown parameter, pageSize > 50, bad date, toDate before fromDate)'),
          ...commonAuthErrors,
          403: errorRef('services.approve permission required', { success: false, message: 'You do not have permission to perform this action', code: 'PERMISSION_DENIED' }),
        },
      },
    },
    '/api/admin/service-bookings/{bookingId}': {
      get: {
        tags: ['Admin Service Bookings'],
        summary: 'Booking detail with snapshots and the event timeline (read-only, services.approve)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: {
            description: 'Booking',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { success: { type: 'boolean' }, message: { type: 'string' }, data: { $ref: '#/components/schemas/AdminBookingDetail' } },
                },
              },
            },
          },
          400: errorRef('Invalid booking id'),
          ...commonAuthErrors,
          403: errorRef('services.approve permission required', { success: false, message: 'You do not have permission to perform this action', code: 'PERMISSION_DENIED' }),
          404: errorRef('Booking not found', { success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' }),
        },
      },
    },
    '/api/admin/service-bookings/{bookingId}/cancel': {
      post: {
        tags: ['Admin Service Bookings'],
        summary: 'Cancel a REQUESTED, ACCEPTED or IN_PROGRESS booking (services.approve)',
        description: '`cancelledBy` becomes `ADMIN`. Audited as SERVICE_BOOKING_CANCELLED.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', required: ['reason'], additionalProperties: false, properties: { reason: { type: 'string', minLength: 5, maxLength: 500 } } },
              example: { reason: 'The provider did not arrive' },
            },
          },
        },
        responses: {
          200: { description: 'The updated booking detail (same data as GET /api/admin/service-bookings/{bookingId})' },
          400: errorRef('Invalid id or missing reason'),
          ...commonAuthErrors,
          403: errorRef('services.approve permission required', { success: false, message: 'You do not have permission to perform this action', code: 'PERMISSION_DENIED' }),
          404: errorRef('Booking not found', { success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' }),
          409: errorRef('INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/admin/service-bookings/{bookingId}/complete': {
      post: {
        tags: ['Admin Service Bookings'],
        summary: 'Complete an ACCEPTED or IN_PROGRESS booking with the final amount (services.approve)',
        description: 'For work that was done but not finished in the app. Audited as SERVICE_BOOKING_COMPLETED.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['reason'],
                additionalProperties: false,
                properties: {
                  finalAmount: { oneOf: [{ type: 'number', minimum: 0 }, { type: 'string' }], description: 'More than 0; for a FREE service 0 or left out' },
                  reason: { type: 'string', minLength: 5, maxLength: 500 },
                },
              },
              example: { finalAmount: 650, reason: 'Work done; the provider had no internet' },
            },
          },
        },
        responses: {
          200: { description: 'The updated booking detail (same data as GET /api/admin/service-bookings/{bookingId})' },
          400: errorRef('Invalid input, or INVALID_FINAL_AMOUNT'),
          ...commonAuthErrors,
          403: errorRef('services.approve permission required', { success: false, message: 'You do not have permission to perform this action', code: 'PERMISSION_DENIED' }),
          404: errorRef('Booking not found', { success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' }),
          409: errorRef('INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/admin/service-bookings/{bookingId}/final-amount': {
      patch: {
        tags: ['Admin Service Bookings'],
        summary: 'Correct the final amount of a COMPLETED booking (services.approve)',
        description: 'The old and new amounts are kept in the event and the audit log (SERVICE_BOOKING_AMOUNT_CORRECTED).',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['reason'],
                additionalProperties: false,
                properties: {
                  finalAmount: { oneOf: [{ type: 'number', minimum: 0 }, { type: 'string' }], description: 'More than 0; for a FREE service 0 or left out' },
                  reason: { type: 'string', minLength: 5, maxLength: 500 },
                },
              },
              example: { finalAmount: 560, reason: 'The provider typed 650 by mistake' },
            },
          },
        },
        responses: {
          200: { description: 'The updated booking detail (same data as GET /api/admin/service-bookings/{bookingId})' },
          400: errorRef('Invalid input, or INVALID_FINAL_AMOUNT'),
          ...commonAuthErrors,
          403: errorRef('services.approve permission required', { success: false, message: 'You do not have permission to perform this action', code: 'PERMISSION_DENIED' }),
          404: errorRef('Booking not found', { success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' }),
          409: errorRef('INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/admin/service-bookings/{bookingId}/resolve-dispute': {
      post: {
        tags: ['Admin Service Bookings'],
        summary: 'Settle a complaint (DISPUTED -> COMPLETED, services.approve)',
        description: '`finalAmount` is optional: leave it out to keep the amount; 0 is allowed. A recorded cash payment is not changed. Audited as SERVICE_BOOKING_DISPUTE_RESOLVED.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['reason'], additionalProperties: false, properties: { finalAmount: { oneOf: [{ type: 'number', minimum: 0 }, { type: 'string' }] }, reason: { type: 'string', minLength: 5, maxLength: 500 } } }, example: { reason: 'The provider repaired it again for free' } } },
        },
        responses: {
          200: { description: 'The updated booking detail' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('services.approve permission required'),
          404: errorRef('Not found'),
          409: errorRef('INVALID_BOOKING_TRANSITION or BOOKING_STATUS_CHANGED'),
        },
      },
    },
    '/api/admin/service-bookings/{bookingId}/review': {
      delete: {
        tags: ['Admin Service Bookings'],
        summary: 'Remove an abusive review (services.approve)',
        description: 'Deletes the review and recalculates the provider rating. The customer cannot review the booking again. The text is kept in the audit log (SERVICE_BOOKING_REVIEW_REMOVED).',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'bookingId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['reason'], additionalProperties: false, properties: { reason: { type: 'string', minLength: 5, maxLength: 500 } } }, example: { reason: 'Abusive language' } } },
        },
        responses: {
          200: { description: 'The updated booking detail' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('services.approve permission required'),
          404: errorRef('Not found'),
        },
      },
    },
    '/api/admin/settings/service-booking': {
      get: {
        tags: ['Admin Service Bookings'],
        summary: 'Effective booking settings, defaults and the save version (services.approve)',
        security: [{ AdminBearerAuth: [] }],
        responses: {
          200: {
            description: 'Settings',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { success: { type: 'boolean' }, message: { type: 'string' }, data: { $ref: '#/components/schemas/ServiceBookingSettingsView' } },
                },
              },
            },
          },
          400: errorRef('Unknown query parameter'),
          ...commonAuthErrors,
          403: errorRef('services.approve permission required', { success: false, message: 'You do not have permission to perform this action', code: 'PERMISSION_DENIED' }),
        },
      },
      put: {
        tags: ['Admin Service Bookings'],
        summary: 'Change the accepted-booking cancellation cutoff (Super Admin)',
        description:
          'Only `cancelCutoffMinutes` changes; every other stored booking setting is kept. Audited as SERVICE_BOOKING_SETTINGS_UPDATED (before/after). Saving the current value changes nothing.',
        security: [{ AdminBearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ServiceBookingSettingsUpdate' } } } },
        responses: {
          200: { description: 'Saved (`ServiceBookingSettingsView` + `changed`)' },
          400: errorRef('Validation error (0-10080 whole minutes, expectedVersion required, unknown fields rejected)'),
          ...commonAuthErrors,
          403: errorRef('Super Admin required', { success: false, message: 'Super Admin access required', code: 'SUPER_ADMIN_REQUIRED' }),
          409: errorRef('Changed by someone else since it was loaded', {
            success: false,
            message: 'These settings were changed by someone else after you opened them. Reload to see the current values, then save again.',
            code: 'SETTINGS_CHANGED',
          }),
        },
      },
    },
    '/api/admin/service-providers': {
      get: {
        tags: ['Admin Service Bookings'],
        summary: 'Service providers with rating, booking counts, complaints and commission (providers.manage or roles.review)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 }, description: 'Name or display name' },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'] } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['newest', 'rating', 'completed', 'complaints', 'cancelled'], default: 'newest' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 20 } },
        ],
        responses: {
          200: { description: '`{ items, statusCounts, pagination }`. `unanswered`: requests closed because the provider did not answer in time. `money` is null without payments.view.' },
          400: errorRef('Invalid query parameter'),
          ...commonAuthErrors,
          403: errorRef('providers.manage or roles.review permission required'),
        },
      },
    },
    '/api/admin/settings/commission': {
      get: {
        tags: ['Admin Service Bookings'],
        summary: 'Commission percentage of Local Service bookings, limits, last changes and the save version (commissions.manage)',
        security: [{ AdminBearerAuth: [] }],
        responses: {
          200: { description: '`{ commissionPercent (null: never set), limits, version, history }`' },
          400: errorRef('Unknown query parameter'),
          ...commonAuthErrors,
          403: errorRef('commissions.manage permission required'),
        },
      },
      put: {
        tags: ['Admin Service Bookings'],
        summary: 'Change the commission percentage (commissions.manage)',
        description:
          'Applies to cash payments the provider confirms from now on; recorded payments keep their rate. 0 means no commission. Audited as COMMISSION_UPDATED.',
        security: [{ AdminBearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['commissionPercent', 'expectedVersion'],
                properties: {
                  commissionPercent: { type: 'number', minimum: 0, maximum: 50, example: 10, description: 'At most 2 decimals' },
                  expectedVersion: { type: 'string', example: 'none', description: '`version` from the GET' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Saved (same view as GET, plus `changed`)' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('commissions.manage permission required'),
          409: errorRef('Changed by someone else since it was loaded (`SETTINGS_CHANGED`)'),
        },
      },
    },
    '/api/admin/settings/provider-coverage': {
      get: {
        tags: ['Admin Provider Coverage'],
        summary: 'Effective provider coverage settings, defaults, limits and the save version (services.approve)',
        security: [{ AdminBearerAuth: [] }],
        responses: {
          200: {
            description: 'Settings',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { success: { type: 'boolean' }, message: { type: 'string' }, data: { $ref: '#/components/schemas/ProviderCoverageSettingsView' } } },
              },
            },
          },
          400: errorRef('Unknown query parameter'),
          ...commonAuthErrors,
          403: errorRef('services.approve permission required', { success: false, message: 'You do not have permission to perform this action', code: 'PERMISSION_DENIED' }),
        },
      },
      put: {
        tags: ['Admin Provider Coverage'],
        summary: 'Save the provider coverage settings (Super Admin)',
        description:
          'Saves the complete settings object. Lowering maxRadiusKm or maxAreasPerListing never changes saved provider radii or areas: it blocks new saves above the limit, and provider / listing approval is refused while a saved radius is above it. Audited as PROVIDER_COVERAGE_SETTINGS_UPDATED (before/after). Takes effect within 60 seconds (immediately on this API instance; approval decisions always read the current value).',
        security: [{ AdminBearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ProviderCoverageSettingsUpdate' } } } },
        responses: {
          200: { description: 'Saved (`ProviderCoverageSettingsView` + `changed`)' },
          400: errorRef('Validation error (default above max, limits, decimals, expectedVersion required, unknown fields)'),
          ...commonAuthErrors,
          403: errorRef('Super Admin required', { success: false, message: 'Super Admin access required', code: 'SUPER_ADMIN_REQUIRED' }),
          409: errorRef('Changed by someone else since it was loaded', {
            success: false,
            message: 'These settings were changed by someone else after you opened them. Reload to see the current values, then save again.',
            code: 'SETTINGS_CHANGED',
          }),
        },
      },
    },
    '/api/admin/provider-coverage/{userPublicId}/services/{servicePublicId}': {
      patch: {
        tags: ['Admin Provider Coverage'],
        summary: 'Correct a provider\'s saved coverage radius for one service (roles.review)',
        description:
          'Needed before approving a provider whose saved radius is above the current maximum. Updates the radius saved for the requested service and the listing radius (whichever exist). The new radius must be within the current maximum. The provider\'s and the listing\'s status are not changed. Audited as PROVIDER_COVERAGE_RADIUS_CORRECTED.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'userPublicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' }, description: 'The provider\'s user public id' },
          { name: 'servicePublicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' }, description: 'Service Catalog public id' },
        ],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CoverageRadiusCorrectionRequest' } } } },
        responses: {
          200: {
            description:
              '`{ provider: { userPublicId, verificationStatus }, service: { publicId, name }, coverageRadiusKm, previous: { requestedServiceRadiusKm, listingRadiusKm }, updated: { requestedService, listing }, listingStatus, maxRadiusKm }`',
          },
          400: errorRef('Validation error, or above the current maximum (COVERAGE_RADIUS_ABOVE_MAXIMUM)'),
          ...commonAuthErrors,
          403: errorRef('roles.review permission required', { success: false, message: 'You do not have permission to perform this action', code: 'PERMISSION_DENIED' }),
          404: errorRef('PROVIDER_NOT_FOUND, SERVICE_NOT_FOUND, or COVERAGE_SERVICE_NOT_FOUND (the provider has not requested or listed this service)'),
        },
      },
    },
    '/api/admin/providers/{userPublicId}/coverage': {
      get: {
        tags: ['Admin Provider Coverage'],
        summary: 'One provider\'s complete coverage: Base Location, listings, Additional Service Areas and settings (read-only, roles.review)',
        description:
          'Phase 6.11. READ-ONLY: nothing is changed, and a saved radius above the current maximum is reported (`ABOVE_MAXIMUM`), never capped. ' +
          'Listings are paginated (`page`, `pageSize`, ordered by creation); each listing carries its own Additional Service Areas (service_areas of the same provider and catalog service) with the count, the limit and the remaining slots. ' +
          'Legacy provider-wide service areas (no service) are returned separately in `providerWideServiceAreas` and never counted as listing areas. ' +
          '`effectiveCentre`: the listing\'s own valid pin (LISTING_LOCATION), else the provider Base Location (PROVIDER_BASE_LOCATION), else NO_COVERAGE_CENTRE; (0, 0) is never a valid pin. ' +
          '`radiusStatus` compares with the CURRENT maximum (settings read fresh); USES_DEFAULT only for a requested service without a saved radius (a listing always stores its radius). ' +
          'Settings: no saved value, or an invalid saved value, falls back to the validated defaults (`settings.source = default`, `storedValueInvalid`). ' +
          'Not returned: email, phone, contact phone, documents, password data, or internal user / profile / catalog ids. Listing and area `id`s are the ids the existing listing and area APIs use. ' +
          'Permission roles.review: the admins who review providers (they already see the Base Location in the role request) and correct radii. A deleted account, a user without a provider profile or an unknown id is 404 PROVIDER_NOT_FOUND.',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'userPublicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' }, description: 'The provider\'s user public id' },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 }, description: 'Listings page' },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 }, description: 'Listings per page' },
        ],
        responses: {
          200: {
            description: 'Provider coverage',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { success: { type: 'boolean' }, message: { type: 'string', example: 'Provider coverage' }, data: { $ref: '#/components/schemas/AdminProviderCoverage' } },
                },
              },
            },
          },
          400: errorRef('Invalid userPublicId (not a UUID), page or pageSize, or an unknown query parameter', {
            success: false,
            message: 'Validation failed',
            code: 'VALIDATION_ERROR',
            details: [{ field: 'userPublicId', message: 'Invalid id' }],
          }),
          ...commonAuthErrors,
          403: errorRef('roles.review permission required', {
            success: false,
            message: 'You do not have permission to perform this action',
            code: 'PERMISSION_DENIED',
            details: { required: ['roles.review'] },
          }),
          404: errorRef('Unknown provider, a user without a provider profile, or a deleted account', {
            success: false,
            message: 'Service provider not found',
            code: 'PROVIDER_NOT_FOUND',
          }),
        },
      },
    },
    '/api/admin/job-categories': {
      get: {
        tags: ['Admin Job Categories'],
        summary: 'List JOB categories with their job counts (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 } },
          { name: 'isActive', in: 'query', schema: { type: 'string', enum: ['true', 'false'] } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: { description: 'Paginated JOB categories' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
        },
      },
      post: {
        tags: ['Admin Job Categories'],
        summary: 'Create a JOB category (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateJobCategoryRequest' } } } },
        responses: {
          201: { description: 'Job category created' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
          409: errorRef('Duplicate category slug', { success: false, message: 'A job category with this slug already exists', code: 'CATEGORY_SLUG_EXISTS' }),
        },
      },
    },
    '/api/admin/job-categories/defaults': {
      post: {
        tags: ['Admin Job Categories'],
        summary: 'Add the common local job categories that do not exist yet (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        responses: {
          200: { description: 'Number of categories added and skipped' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
        },
      },
    },
    '/api/admin/job-categories/{id}': {
      get: {
        tags: ['Admin Job Categories'],
        summary: 'Get a JOB category (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: 'Job category' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
          404: errorRef('Job category not found', { success: false, message: 'Job category not found', code: 'CATEGORY_NOT_FOUND' }),
        },
      },
      patch: {
        tags: ['Admin Job Categories'],
        summary: 'Update a JOB category (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateJobCategoryRequest' } } } },
        responses: {
          200: { description: 'Job category updated' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
          404: errorRef('Job category not found', { success: false, message: 'Job category not found', code: 'CATEGORY_NOT_FOUND' }),
          409: errorRef('Duplicate category slug'),
        },
      },
      delete: {
        tags: ['Admin Job Categories'],
        summary: 'Delete a JOB category that no job uses (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        responses: {
          200: { description: 'Job category deleted' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
          404: errorRef('Job category not found', { success: false, message: 'Job category not found', code: 'CATEGORY_NOT_FOUND' }),
          409: errorRef('Category has jobs', { success: false, message: 'Cannot delete a category that has jobs. Deactivate it instead.', code: 'CATEGORY_IN_USE' }),
        },
      },
    },
    '/api/admin/job-categories/{id}/status': {
      patch: {
        tags: ['Admin Job Categories'],
        summary: 'Activate or deactivate a JOB category (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CategoryStatusRequest' } } } },
        responses: {
          200: { description: 'Job category status updated' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
          404: errorRef('Job category not found', { success: false, message: 'Job category not found', code: 'CATEGORY_NOT_FOUND' }),
        },
      },
    },
    '/api/admin/jobs': {
      get: {
        tags: ['Admin Local Jobs'],
        summary: 'List, search and filter jobs, with counts per status (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 } },
          { name: 'categoryId', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['DRAFT', 'PENDING_APPROVAL', 'PUBLISHED', 'CLOSED', 'REJECTED'] } },
          { name: 'jobType', in: 'query', schema: { type: 'string', enum: ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'TEMPORARY', 'INTERNSHIP'] } },
          { name: 'city', in: 'query', schema: { type: 'string', maxLength: 100 } },
          { name: 'source', in: 'query', schema: { type: 'string', enum: ['ADMIN', 'EMPLOYER', 'USER'] } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['newest', 'oldest', 'deadline', 'title_asc'], default: 'newest' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
        ],
        responses: {
          200: { description: 'Paginated jobs and statusCounts' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
        },
      },
      post: {
        tags: ['Admin Local Jobs'],
        summary: 'Post a local job (saved as DRAFT or PUBLISHED) (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateJobRequest' } } } },
        responses: {
          201: { description: 'Job created' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
        },
      },
    },
    '/api/admin/jobs/{publicId}': {
      get: {
        tags: ['Admin Local Jobs'],
        summary: 'Get a job (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: { description: 'Job details' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
          404: errorRef('Job not found', { success: false, message: 'Job not found', code: 'JOB_NOT_FOUND' }),
        },
      },
      patch: {
        tags: ['Admin Local Jobs'],
        summary: 'Edit a job (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/UpdateJobRequest' } } } },
        responses: {
          200: { description: 'Job updated' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
          404: errorRef('Job not found', { success: false, message: 'Job not found', code: 'JOB_NOT_FOUND' }),
        },
      },
      delete: {
        tags: ['Admin Local Jobs'],
        summary: 'Delete a job that has no applications (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: { description: 'Job deleted' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
          404: errorRef('Job not found', { success: false, message: 'Job not found', code: 'JOB_NOT_FOUND' }),
          409: errorRef('Job has applications', { success: false, message: 'This job has applications and cannot be deleted. Close it instead.', code: 'JOB_HAS_APPLICATIONS' }),
        },
      },
    },
    '/api/admin/jobs/{publicId}/status': {
      patch: {
        tags: ['Admin Local Jobs'],
        summary: 'Publish/approve, reject, close or unpublish a job (requires jobs.manage)',
        security: [{ AdminBearerAuth: [] }],
        parameters: [{ name: 'publicId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/JobStatusRequest' } } } },
        responses: {
          200: { description: 'Job status changed' },
          400: errorRef('Validation error'),
          ...commonAuthErrors,
          403: errorRef('Missing jobs.manage permission'),
          404: errorRef('Job not found', { success: false, message: 'Job not found', code: 'JOB_NOT_FOUND' }),
          409: errorRef('Status change not allowed', { success: false, message: 'A CLOSED job cannot be changed to REJECTED', code: 'INVALID_STATUS_TRANSITION' }),
        },
      },
    },
  },
});

// Local Jobs for the mobile app (/api/jobs, /api/notifications) + admin Government notices.
const buildOpenApiSpec = () => {
  const spec = buildBaseSpec();
  const localJobs = buildLocalJobsDocs({ errorRef, commonAuthErrors, activeRoleHeaderParam });
  spec.tags.push(...localJobs.tags);
  Object.assign(spec.components.schemas, localJobs.schemas);
  for (const [path, item] of Object.entries(localJobs.paths)) spec.paths[path] = { ...(spec.paths[path] || {}), ...item };
  const account = buildAccountDocs({ errorRef, commonAuthErrors });
  spec.tags.push(...account.tags);
  Object.assign(spec.paths, account.paths);
  const maps = buildMapsDocs({ errorRef, commonAuthErrors });
  spec.tags.push(...maps.tags);
  Object.assign(spec.paths, maps.paths);
  Object.assign(spec.paths, buildLocalServicesAppDocs({ errorRef, commonAuthErrors, activeRoleHeaderParam }).paths);
  const legal = buildLegalDocs({ errorRef, commonAuthErrors, activeRoleHeaderParam });
  spec.tags.push(...legal.tags);
  Object.assign(spec.paths, legal.paths);
  return spec;
};

module.exports = { buildOpenApiSpec };

