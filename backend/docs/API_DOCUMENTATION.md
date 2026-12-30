# PARA BANDHU SEVA — Backend API Documentation & Testing Guide

> **Flutter Service Module Developers:** See [SERVICE_API_INTEGRATION.md](./SERVICE_API_INTEGRATION.md) for the complete Customer & Provider Service API contract, business rules, and integration flows.

## 1. Backend Setup Instructions

### Prerequisites
- Node.js `>=22.12.0` (or `>=24.0.0`)
- XAMPP / MariaDB `10.4.x` running on `localhost:3306`

### Install & Configure
```powershell
cd backend
npm install
copy .env.example .env
```

Edit `backend/.env` and set at least:
- `JWT_ACCESS_SECRET` — random secret of at least 32 characters (generate via `node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`)
- `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` (defaults: `localhost`, `3306`, `root`, empty, `parabandhu_seva`)
- `CORS_ORIGINS=http://localhost:3000`
- `ADMIN_COOKIE_SECURE=false` (local HTTP development only; production requires `true`)

### Run Migrations & Seed Super Admin
```powershell
cd backend
npm run migrate
npm run seed:super-admin -- --email admin@yourdomain.com --name "Your Name" --phone 9876543210
```

### Start the Server
```powershell
cd backend
npm run dev
```

---

## 2. Base URL & Swagger UI

- **Base URL:** `http://localhost:5000` (uses `PORT` from `backend/.env`)
- **Swagger UI:** `http://localhost:5000/api-docs`
- **Raw OpenAPI 3.0.3 JSON:** `http://localhost:5000/api-docs.json`

---

## 3. Postman Import & Environment Configuration

Files included in `backend/docs/postman/`:
- **Collection (v2.1):** `backend/docs/postman/PARA_BANDHU_SEVA.postman_collection.json`
- **Environment:** `backend/docs/postman/PARA_BANDHU_SEVA.postman_environment.json`

### Import Steps
1. Open Postman → **Import**.
2. Select both `PARA_BANDHU_SEVA.postman_collection.json` and `PARA_BANDHU_SEVA.postman_environment.json`.
3. Select the **PARA BANDHU SEVA - Local Development / Test** environment in the top-right dropdown.
4. Set `base_url` (default `http://localhost:5000`), `admin_email`, and `admin_password` (if testing against a seeded Super Admin).

---

## 4. Authentication & Token Usage

PARA BANDHU SEVA uses **two strictly isolated authentication flows**:

### A. Mobile App / Customer Authentication (`/api/auth/*`, `/api/users/*`)
1. Call `POST /api/auth/register` or `POST /api/auth/login`.
2. Every new account is automatically assigned the `CUSTOMER` role (`ACTIVE`).
3. Response includes `data.tokens.accessToken` (JWT, `aud: pbs-app`, 15 min TTL) and `data.tokens.refreshToken` (opaque, 30 days TTL).
4. Send `Authorization: Bearer <accessToken>` on protected app endpoints.
5. Refresh tokens rotate on every `POST /api/auth/refresh` call. Reusing an old refresh token revokes the entire session (`401 REFRESH_TOKEN_REUSED`).
6. Optional `X-Active-Role` header: selects one of the user's `ACTIVE` roles (e.g. `X-Active-Role: SELLER`). Never grants a role.

### B. Admin Panel Authentication (`/api/admin/*`)
1. Call `POST /api/admin/auth/login` with an account that has an `ACTIVE` row in `admin_users` and at least one role in `admin_user_roles`.
2. Response includes `data.tokens.accessToken` (JWT, `aud: pbs-admin`, 15 min TTL) in JSON and sets the `pbs_admin_rt` `HttpOnly; SameSite=Strict` refresh cookie (path `/api/admin/auth`, 12h TTL).
3. Send `Authorization: Bearer <adminAccessToken>` on protected `/api/admin/*` endpoints.
4. `POST /api/admin/auth/refresh` reads only the `pbs_admin_rt` cookie and requires a CSRF check (`Origin` in `CORS_ORIGINS` or `X-Requested-With` header).
5. App tokens are rejected on `/api/admin/*` routes and admin tokens are rejected on `/api/auth/*` and `/api/users/*` routes (`401 INVALID_TOKEN`).

---

## 5. API Module Index

The OpenAPI spec (`/api-docs`) is the complete list: **109 documented operations** (Phase 6.4, Local Jobs, Phase 6.7 Customer Addresses, Phase 6.8 Service Bookings, Phase 6.8A Admin Service Bookings and Phase 6.9 Provider Coverage).

### Public Endpoints (7)
| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | API root pointer |
| `GET` | `/api/health` | Process liveness check |
| `GET` | `/api/health/db` | MariaDB connectivity check (`200` / `503`) |
| `GET` | `/api/roles` | Live application role catalog & profile field schemas |
| `POST` | `/api/auth/register` | Register a new customer account |
| `POST` | `/api/auth/login` | Mobile-app user login |
| `POST` | `/api/auth/refresh` | Refresh mobile-app access & refresh tokens |

### Authenticated App / Customer Endpoints (9)
| Method | Path | Role / Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/auth/logout` | App Bearer | Revoke current app session |
| `POST` | `/api/auth/logout-all` | App Bearer | Revoke all app sessions |
| `GET` | `/api/auth/me` | App Bearer | Current user, roles, `activeRoles`, `selectedRole` |
| `GET` | `/api/users/me` | App Bearer | Get own user profile & roles |
| `PATCH` | `/api/users/me` | App Bearer | Update own profile fields |
| `POST` | `/api/users/me/password` | App Bearer | Change password & revoke other app sessions |
| `GET` | `/api/users/me/deletion-check` | App Bearer | Can the account be deleted now, and how to confirm |
| `POST` | `/api/users/me/delete-account` | App Bearer | Delete own account (see `ACCOUNT_AND_PRIVACY_API.md`) |
| `GET` | `/api/privacy-policy` | Public | Current privacy policy |
| `GET` | `/api/users/me/role-requests` | App Bearer | List own roles & pending requests |
| `POST` | `/api/users/me/role-requests` | App Bearer | Request a marketplace role (+ profile) |
| `GET` | `/api/users/me/roles/:roleKey` | App Bearer + `requireRole(:roleKey)` | Access role workspace / profile |

### Admin Panel Endpoints (14)
| Method | Path | Auth / Permission | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/admin/auth/login` | Public (Admin account) | Admin login + `pbs_admin_rt` cookie |
| `POST` | `/api/admin/auth/refresh` | `pbs_admin_rt` cookie + CSRF | Rotate admin refresh cookie & issue access token |
| `POST` | `/api/admin/auth/logout` | Admin Bearer and/or cookie | End admin session & clear cookie |
| `GET` | `/api/admin/auth/me` | Admin Bearer | Current admin profile & RBAC context |
| `GET` | `/api/admin/dashboard/summary` | Admin Bearer | Permission-filtered summary metrics |
| `GET` | `/api/admin/dashboard/trends` | Admin Bearer | Permission-filtered daily trends (`?days=7\|30\|90`) |
| `GET` | `/api/admin/users` | Admin Bearer + `users.view` | Search & paginate users |
| `GET` | `/api/admin/users/:publicId` | Admin Bearer + `users.view` | User detail & role profiles |
| `POST` | `/api/admin/users/:publicId/status` | Admin Bearer + `users.manage` | Suspend or reactivate a non-admin user |
| `GET` | `/api/admin/role-requests` | Admin Bearer + `roles.review` | List marketplace role requests |
| `GET` | `/api/admin/role-requests/:userPublicId/:roleKey` | Admin Bearer + `roles.review` | Role request detail |
| `POST` | `/api/admin/role-requests/:userPublicId/:roleKey/decision` | Admin Bearer + `roles.review` | `APPROVE`, `REJECT`, or `SUSPEND` a role request |
| `GET` | `/api/admin/audit-logs` | Admin Bearer + `audit_logs.view` | Paginated admin audit logs |
| `GET` | `/api/admin/rbac/permissions` | Admin Bearer + `SUPER_ADMIN` | Full admin roles & permissions catalog |
| `GET` | `/api/admin/service-categories` | Admin Bearer + `services.approve` | List/search `SERVICE` categories (`q`, `isActive`, `parentId`, `page`, `pageSize`) |
| `POST` | `/api/admin/service-categories` | Admin Bearer + `services.approve` | Create a `SERVICE` category |
| `GET` | `/api/admin/service-categories/:id` | Admin Bearer + `services.approve` | Get `SERVICE` category details |
| `PATCH` | `/api/admin/service-categories/:id` | Admin Bearer + `services.approve` | Update `SERVICE` category (blocks cycles & non-`SERVICE` parents) |
| `PATCH` | `/api/admin/service-categories/:id/status` | Admin Bearer + `services.approve` | Activate/deactivate category (deactivating unpublishes its catalog services) |
| `DELETE` | `/api/admin/service-categories/:id` | Admin Bearer + `services.approve` | Delete unused `SERVICE` category (`409 CATEGORY_IN_USE` if referenced) |
| `GET` | `/api/admin/services` | Admin Bearer + `services.approve` | List/search/filter Service Catalog (`q`, `categoryId`, `status`, `isPublished`, `sort`, `page`, `pageSize`) |
| `POST` | `/api/admin/services` | Admin Bearer + `services.approve` | Create Service Catalog entry (`publicId` generated server-side) |
| `GET` | `/api/admin/services/:publicId` | Admin Bearer + `services.approve` | Get Service Catalog entry by UUID |
| `PATCH` | `/api/admin/services/:publicId` | Admin Bearer + `services.approve` | Update Service Catalog entry |
| `PATCH` | `/api/admin/services/:publicId/status` | Admin Bearer + `services.approve` | Activate/deactivate service (`INACTIVE` clears `isPublished` & `publishedAt`) |
| `PATCH` | `/api/admin/services/:publicId/publish` | Admin Bearer + `services.approve` | Publish/unpublish service (sets/clears `publishedAt`) |
| `GET` | `/api/admin/job-categories` | Admin Bearer + `jobs.manage` | List/search `JOB` categories with `jobCount` (`q`, `isActive`, `page`, `pageSize`) |
| `POST` | `/api/admin/job-categories` | Admin Bearer + `jobs.manage` | Create a `JOB` category (slug derived from the name if omitted) |
| `POST` | `/api/admin/job-categories/defaults` | Admin Bearer + `jobs.manage` | Add the built-in common job categories that are missing (safe to repeat; returns `added`, `skipped`) |
| `GET` | `/api/admin/job-categories/:id` | Admin Bearer + `jobs.manage` | Get `JOB` category details |
| `PATCH` | `/api/admin/job-categories/:id` | Admin Bearer + `jobs.manage` | Update `JOB` category |
| `PATCH` | `/api/admin/job-categories/:id/status` | Admin Bearer + `jobs.manage` | Activate/deactivate a job category |
| `DELETE` | `/api/admin/job-categories/:id` | Admin Bearer + `jobs.manage` | Delete an unused job category (`409 CATEGORY_IN_USE` if jobs use it) |
| `GET` | `/api/admin/jobs` | Admin Bearer + `jobs.manage` | List/search local jobs (`q`, `categoryId`, `status`, `jobType`, `city`, `source`, `sort`, `page`, `pageSize`); includes `statusCounts` |
| `POST` | `/api/admin/jobs` | Admin Bearer + `jobs.manage` | Post a job as admin (`DRAFT` or `PUBLISHED`; `publicId` generated server-side) |
| `GET` | `/api/admin/jobs/:publicId` | Admin Bearer + `jobs.manage` | Get a job by UUID (with application count) |
| `PATCH` | `/api/admin/jobs/:publicId` | Admin Bearer + `jobs.manage` | Update job details |
| `PATCH` | `/api/admin/jobs/:publicId/status` | Admin Bearer + `jobs.manage` | Publish, approve, reject (`reason` required), close, reopen or unpublish |
| `DELETE` | `/api/admin/jobs/:publicId` | Admin Bearer + `jobs.manage` | Delete a job without applications (`409 JOB_HAS_APPLICATIONS` otherwise) |

### Service Module Examples (`services.approve`)
- **Create Category (`POST /api/admin/service-categories`):** `{ "name": "Home Cleaning", "sortOrder": 1, "isActive": true }` → `201 { "success": true, "message": "Service category created", "data": { "category": { ... } } }`
- **Create Service (`POST /api/admin/services`):** `{ "name": "AC Repair", "categoryId": 1, "pricingType": "FIXED", "price": "499.00", "currency": "INR", "status": "ACTIVE", "isPublished": false }` → `201 { "success": true, "message": "Service created", "data": { "service": { ... } } }`

### Provider Service Listings (Phase 6.3)
Requires App Bearer + an ACTIVE `SERVICE_PROVIDER` role (`requireRole('SERVICE_PROVIDER')`); admin routes require `services.approve`.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/provider/service-catalog` | Provider | Catalog services a provider can list (ACTIVE, published, active SERVICE category) |
| `GET` | `/api/provider/services` | Provider | Own listings (`status`, `page`, `pageSize`) |
| `POST` | `/api/provider/services` | Provider | Create a listing for a catalog service with the provider's OWN pricing → `PENDING_APPROVAL` |
| `GET` | `/api/provider/services/:serviceId` | Provider | One own listing |
| `PATCH` | `/api/provider/services/:serviceId` | Provider | Edit own listing (re-sent for approval when it was live) |
| `POST` | `/api/provider/services/:serviceId/status` | Provider | `PAUSE` / `RESUME` / `SUBMIT` / `ARCHIVE` |
| `GET` | `/api/admin/services/:publicId/listings` | Admin + `services.approve` | Provider listings of one catalog service |
| `POST` | `/api/admin/service-listings/:id/decision` | Admin + `services.approve` | `APPROVE` / `REJECT` (note required) |

### Public Service Catalog (Phase 6.4 Stage B) — Public, no token
Only services that are `ACTIVE`, published, and in an active `SERVICE` category are visible; anything else answers `404 SERVICE_NOT_FOUND`. Responses never contain provider data or the Admin catalog default price (customers only see each provider's own price). `pageSize` max **50**; unknown query parameters answer `400`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/services/categories` | Active SERVICE categories with `serviceCount` |
| `GET` | `/api/files/avatars/:userPublicId/:fileName` | Public: a profile photo (the `avatarUrl` of a user). Needs `PUBLIC_API_URL` |
| `GET` | `/api/files/service-images/:fileName`, `/api/files/notice-files/:fileName` | Public: a service picture (`imageUrl`), the PDF or picture of a notice (`attachmentUrl`) |
| `POST` | `/api/admin/uploads/service-image` (`services.approve`), `/api/admin/uploads/notice-file` (`jobs.manage`) | Admin panel: the body is the file (≤ 15 MB) → `201 { url }`, then saved as `imageUrl` / `attachmentUrl` |
| `GET` | `/api/maps/search` | App login: address suggestions (`q`, `sessionToken`, `lat`, `lng`, `language`) |
| `GET` | `/api/maps/places/:placeId` | App login: the chosen suggestion as address fields |
| `GET` | `/api/maps/reverse` | App login: address of a map pin (`lat`, `lng`, `language`) |
| `GET` | `/api/services/popular` | Popular services chosen in the Admin panel, else the most booked (`limit`) |
| `GET` | `/api/services/trust` | Text of the app's Trust page |
| `GET` | `/api/services/help` | Support contacts and common questions |
| `GET` | `/api/services` | Browse/search (`q`, `categoryId`, `page`, `pageSize`) |
| `GET` | `/api/services/:publicId` | One discoverable service |

Example: `GET /api/services?q=ac&page=1&pageSize=20` → `200 { "success": true, "data": { "items": [ { "publicId": "…", "name": "AC Repair & Servicing", "slug": "…", "description": null, "imageUrl": null, "category": { "id": 2, "name": "AC Repair", "slug": "ac-repair" } } ], "pagination": { "page": 1, "pageSize": 20, "total": 1 } } }`

### Provider Service Areas (Phase 6.4 Stage E)
Requires App Bearer + an ACTIVE `SERVICE_PROVIDER` role. A service area is a circle (centre + radius) where the provider works; customer discovery uses it for listings that have no listing-specific circle. Every query is scoped to the caller's own provider profile — another provider's `areaId` answers `404 SERVICE_AREA_NOT_FOUND`. Coordinates are returned only to the owning provider.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/provider/service-areas` | Own areas → `{ items, limit: 20 }` |
| `POST` | `/api/provider/service-areas` | Create (`201`) |
| `PATCH` | `/api/provider/service-areas/:areaId` | Edit (at least one field) |
| `DELETE` | `/api/provider/service-areas/:areaId` | Delete → `{ id, deleted: true }` |

Body: `{ "label": "Home", "city": "Kolkata", "postalCode": "700001", "latitude": 22.5726, "longitude": 88.3639, "radiusKm": 15 }`
- `latitude` −90…90, `longitude` −180…180, at most 7 decimals, JSON numbers only; `(0, 0)` is rejected.
- `radiusKm` > 0 and ≤ 200, at most 2 decimals. `label` ≤ 120, `city` ≤ 100 characters; `postalCode` 2–12 letters/digits/space/hyphen.
- Errors: `409 SERVICE_AREA_DUPLICATE` (same centre + radius as another of your areas), `409 SERVICE_AREA_LIMIT` (max 20), `403 PROVIDER_PROFILE_REQUIRED`.
- **Phase 6.9:** these are the legacy **provider-wide** areas (`service_catalog_id` NULL). In discovery they apply to all of the provider's listings, combined (OR) with each listing's effective circle and its Additional Service Areas. This API never sees or changes service-specific Additional Service Areas (see Provider Coverage below), and it follows the provider coverage settings: `403 COVERAGE_UPDATES_DISABLED` when post-approval updates are off, `400 COVERAGE_RADIUS_ABOVE_MAXIMUM` for a radius above the Admin maximum.

### Provider Coverage (Phase 6.9) — App Bearer + ACTIVE `SERVICE_PROVIDER` role
Base Location, a coverage radius per listing / service, and Additional Service Areas per listing. Everything is scoped to the caller's own provider profile (another provider's listing or area → `404`). Full integration contract: [SERVICE_PROVIDER_COVERAGE_API.md](SERVICE_PROVIDER_COVERAGE_API.md).

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/provider/coverage` | Overview: Base Location, each listing's radius / effective centre / area count, provider-wide area count, current limits |
| `GET` | `/api/provider/coverage/base-location` | Base Location → `{ baseLocation, updatesAllowed }` |
| `PUT` | `/api/provider/coverage/base-location` | Replace the Base Location (`latitude` + `longitude` required) |
| `GET` | `/api/provider/services/:serviceId/coverage` | One listing: radius, `radiusAboveCurrentMaximum`, listing pin, `effectiveCentre`, areas, limits |
| `PATCH` | `/api/provider/services/:serviceId/coverage` | `{ "coverageRadiusKm": 15 }` — listing + requested service; no re-review |
| `GET` | `/api/provider/services/:serviceId/service-areas` | That listing's Additional Service Areas → `{ items, limit, maxRadiusKm }` |
| `POST` | `/api/provider/services/:serviceId/service-areas` | Add an area (`201 { area }`) |
| `PATCH` | `/api/provider/services/:serviceId/service-areas/:areaId` | Edit an area (partial) |
| `DELETE` | `/api/provider/services/:serviceId/service-areas/:areaId` | Delete → `{ id, deleted: true }` |

- `:serviceId` is the listing id from `/api/provider/services`.
- **Base Location** body: `{ "latitude": 22.5726, "longitude": 88.3639, "locality": "Salt Lake Sector V", "city": "Kolkata", "district": "North 24 Parganas", "state": "West Bengal", "postalCode": "700091", "countryCode": "IN" }`. Coordinates: same rules as service areas, `(0, 0)` rejected. PUT replaces everything (omitted text fields become empty).
- **Area** body: `{ "areaType": "PIN_CODE", "postalCode": "700091", "label": "Salt Lake", "latitude": 22.58, "longitude": 88.42, "radiusKm": 3 }`. `areaType` `LOCALITY` needs `label`, `PIN_CODE` needs `postalCode`, `CITY` needs `city`. These are **labels only**: every area is a circle, never a real locality or PIN-code boundary.
- **Limits** (Admin settings): radius ≤ `maxRadiusKm` (`400 COVERAGE_RADIUS_ABOVE_MAXIMUM`, never capped); at most `maxAreasPerListing` areas per listing (`409 SERVICE_AREA_LIMIT`, details `{ maxAreasPerListing, areasUsed }`; checked under a row lock so parallel requests cannot exceed it); same centre + radius twice → `409 SERVICE_AREA_DUPLICATE`. ARCHIVED listing radius → `409 LISTING_ARCHIVED`.
- **Post-approval switch:** with `allowProviderCoverageUpdatesAfterApproval = false` every change answers `403 COVERAGE_UPDATES_DISABLED` (reads still work). These routes need an APPROVED provider, so the switch applies to all of them.
- A radius saved before the Admin lowered the maximum is **kept** (`radiusAboveCurrentMaximum: true`) until it is changed; a kept area radius is not re-checked when other fields of that area change.
- **Application form:** `POST /api/users/me/role-requests` for `SERVICE_PROVIDER` also accepts `baseLatitude`, `baseLongitude`, `baseLocality`, `baseCity`, `baseDistrict`, `baseState`, `basePostalCode`, `baseCountryCode` and `serviceCoverage: [{ "servicePublicId": "…", "coverageRadiusKm": 12.5 }]` (each one of the selected `servicePublicIds`, at most once, ≤ the current maximum).

### Provider Availability (Phase 6.4 Stage D)
Requires App Bearer + an ACTIVE `SERVICE_PROVIDER` role. Table `provider_availability` (one row per provider).

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/provider/availability` | Own state → `{ isOnline, availabilityStatus, effectiveStatus, lastSeenAt, onlineTtlSeconds, heartbeatIntervalSeconds }` |
| `PATCH` | `/api/provider/availability` | `{ "isOnline": true }` and/or `{ "availabilityStatus": "AVAILABLE" \| "BUSY" }` (creates the row on first use, default `AVAILABLE`) |
| `POST` | `/api/provider/availability/heartbeat` | Empty body. Keeps an ONLINE provider online; an offline provider is not switched on (`accepted: false`, nothing written) |

Customers see **OFFLINE** when there is no row, the provider is offline, or no heartbeat/change arrived within `onlineTtlSeconds` (default 300). The app should send the heartbeat every `heartbeatIntervalSeconds` (half the TTL, max 120 s). `last_seen_at` always uses the API server clock.

Rate limits (per provider, counted **instead of** the general limit; see [Rate Limits](#rate-limits)): `GET` 30 / minute, `PATCH` 10 / minute, heartbeat 6 / minute. Over the limit → `429 RATE_LIMITED`.

### Customer Addresses (Phase 6.7) — App Bearer + `CUSTOMER` role
The signed-in customer's saved addresses (table `user_addresses`, no schema change). Every account has the `CUSTOMER` role; an app request acting as another role (`X-Active-Role: SERVICE_PROVIDER`) gets `403 ACTIVE_ROLE_MISMATCH`, and admin tokens get `401`. Every query is scoped to the caller: another customer's `addressId` answers `404 ADDRESS_NOT_FOUND`, exactly like an unknown id. Counted by the general rate limit. Full Flutter integration contract: [CUSTOMER_ADDRESSES_API.md](CUSTOMER_ADDRESSES_API.md).

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/customer/addresses` | Own addresses → `{ items, defaultAddressId, limit: 20 }` (default first, then newest) |
| `POST` | `/api/customer/addresses` | Save an address (`201 { address }`) |
| `GET` | `/api/customer/addresses/:addressId` | One own address → `{ address }` |
| `PATCH` | `/api/customer/addresses/:addressId` | Partial update (at least one field; `isDefault` not accepted) |
| `PATCH` | `/api/customer/addresses/:addressId/default` | Make it the only default (empty body) |
| `DELETE` | `/api/customer/addresses/:addressId` | Delete → `{ id, deleted: true, defaultAddressId }` |

Body: `{ "label": "HOME", "recipientName": "Ramesh Das", "phone": "9876543210", "addressLine1": "12, MG Road", "addressLine2": "Salt Lake Sector V", "landmark": "City Centre", "city": "Kolkata", "district": "North 24 Parganas", "state": "West Bengal", "postalCode": "700091", "countryCode": "IN", "latitude": 22.5726, "longitude": 88.3639, "isDefault": true }`
- Required: `addressLine1` (house/building + street), `city`, `state` — never empty or whitespace only. `label` `HOME` | `WORK` | `OTHER` (default `OTHER`). `countryCode` default `IN`.
- `postalCode`: for `IN` a 6-digit PIN code not starting with 0; other countries 2–12 letters/digits/space/hyphen.
- `latitude` −90…90 and `longitude` −180…180 are optional but always sent **together** (both numbers, or both `null` to remove the location); JSON numbers only, at most 7 decimals, `(0, 0)` rejected. The server stores what the app sends (GPS, map pin or search result); it does not geocode.
- `userId`, `customerId` or any other unknown field → `400`. The owner always comes from the access token.
- **Default rule:** a customer with addresses always has exactly one default. A new address becomes the default when `isDefault: true`, when it is the first address, or when there is no default yet. Deleting the default makes the most recently added remaining address the default (`defaultAddressId` in the response; `null` when none is left). Every change runs in one transaction that locks the customer's row.
- Responses add `hasLocation` and a read-only `formattedAddress` built from the fields. Errors: `409 ADDRESS_LIMIT` (max 20), `404 ADDRESS_NOT_FOUND`, `400 VALIDATION_ERROR`.

### Service Bookings (Phase 6.8) — App Bearer + `CUSTOMER` / `SERVICE_PROVIDER` role
Tables `service_bookings` + `service_booking_events` (migration `20261216084436_service_booking_lifecycle`). Counted by the general rate limit. Admin tokens get `401`; the wrong role or `X-Active-Role` gets `403` (`ROLE_REQUIRED` / `ACTIVE_ROLE_MISMATCH`). Another user's booking answers `404 BOOKING_NOT_FOUND`, exactly like an unknown id.

| Method | Path | Role | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/services/:publicId/bookings` | CUSTOMER | Book a provider → `201 { booking, created: true }` (idempotent replay → `200`, `created: false`) |
| `GET` | `/api/customer/bookings` | CUSTOMER | Own bookings, newest first → `{ items, pagination }` |
| `GET` | `/api/customer/bookings/:bookingId` | CUSTOMER | One own booking → `{ booking }` |
| `POST` | `/api/customer/bookings/:bookingId/cancel` | CUSTOMER | Cancel (`{ "reason"?: string ≤ 500 }`) → `{ booking, alreadyCancelled }` |
| `GET` | `/api/provider/bookings` | SERVICE_PROVIDER | Bookings assigned to me (`status=REQUESTED` = incoming requests) |
| `GET` | `/api/provider/bookings/:bookingId` | SERVICE_PROVIDER | One of my bookings |
| `POST` | `/api/provider/bookings/:bookingId/accept` | SERVICE_PROVIDER | `REQUESTED` → `ACCEPTED` (empty body) |
| `POST` | `/api/provider/bookings/:bookingId/reject` | SERVICE_PROVIDER | `REQUESTED` → `REJECTED` (`{ "reason"?: string ≤ 500 }`) |
| `POST` | `/api/provider/bookings/:bookingId/start` | SERVICE_PROVIDER | `ACCEPTED` → `IN_PROGRESS` (empty body) |
| `POST` | `/api/provider/bookings/:bookingId/progress` | SERVICE_PROVIDER | Progress note while `IN_PROGRESS` (`{ "note": string ≤ 500 }`) |
| `POST` | `/api/provider/bookings/:bookingId/complete` | SERVICE_PROVIDER | `IN_PROGRESS` → `COMPLETED` (`{ "finalAmount": 650, "note"?: string ≤ 500 }`) |
| `POST` | `/api/provider/bookings/:bookingId/cancel` | SERVICE_PROVIDER | `ACCEPTED` → `CANCELLED` (`{ "reason": string 1–500 }`, required) |
| `POST` | `/api/customer/bookings/:bookingId/reschedule` | CUSTOMER | Another time (`{ "scheduledAt" }`) → back to `REQUESTED` |
| `POST` | `/api/customer/bookings/:bookingId/review` | CUSTOMER | Rate a `COMPLETED` booking once (`{ "rating": 1–5, "comment"?: string ≤ 1000 }`) → `201` |
| `POST` | `/api/customer/bookings/:bookingId/dispute` | CUSTOMER | `COMPLETED` → `DISPUTED` (`{ "reason": string 10–500 }`), once, within 72 hours |
| `POST` | `/api/provider/bookings/:bookingId/cash-received` | SERVICE_PROVIDER | Record the cash payment → `{ booking, alreadyReceived }` |
| `POST` | `/api/provider/bookings/:bookingId/quote` | SERVICE_PROVIDER | Offer a price for a `QUOTE` booking (`{ "amount", "details"? }`) → `201` |
| `POST` | `/api/customer/bookings/:bookingId/quote-decision` | CUSTOMER | `{ "quoteId", "decision": "ACCEPT" \| "REJECT" }` |
| `PUT` / `DELETE` | `/api/provider/bookings/:bookingId/location` | SERVICE_PROVIDER | On the way: send the position (`{ "latitude", "longitude" }`) / stop |
| `GET` | `/api/customer/bookings/:bookingId/provider-location` | CUSTOMER | `{ canTrack, location: { latitude, longitude, updatedAt, isLive, distanceKm } \| null, refreshAfterSeconds }` |
| `GET` / `POST` | `/api/customer/bookings/:bookingId/messages`, `/api/provider/bookings/:bookingId/messages` | CUSTOMER / SERVICE_PROVIDER | Chat: read (`afterId?` or `beforeId?`, `limit?` ≤ 100) or send (`{ "body": string 1–1000 }`) |
| `POST` | `/api/customer/bookings/:bookingId/messages/read`, `/api/provider/bookings/:bookingId/messages/read` | CUSTOMER / SERVICE_PROVIDER | `{ "messageId" }` → everything up to it is read; `{ unreadCount }` |
| `GET` / `PUT` | `/api/provider/working-hours` | SERVICE_PROVIDER | Weekly hours in India time (`{ "days": [{ "weekday": 1, "start": "09:00", "end": "18:00" }] }`, 0 = Sunday) |
| `GET` | `/api/providers/:publicId/available-times?date=YYYY-MM-DD` | any app user | `{ date, dayOff, times }` |
| `GET` | `/api/provider/cash-summary` | SERVICE_PROVIDER | `{ currency, received: { bookings, amount }, pending: { bookings, amount } }`; `scheduledFrom?`, `scheduledTo?` |
| `GET` | `/api/providers/:publicId/reviews` | any app user | `{ items, summary: { average, count }, pagination }` |
| `PUT` / `DELETE` | `/api/users/me/avatar` | any app user | Profile photo; the body is the image file (JPEG, PNG, WebP, ≤ 5 MB) → `{ avatarUrl }` |
| `GET` | `/api/users/me/provider-documents` | provider or applicant | `{ documentTypes, items: [{ id, documentType, status, uploadedAt, reviewedAt }] }` |
| `PUT` | `/api/users/me/provider-documents/:documentType` | provider or applicant | `ID_FRONT` `ID_BACK` `SELFIE` `CERTIFICATE`; the body is the image file → `{ document }` (`PENDING`). Private files; admins review them in the role request. Storage: one private Cloudflare R2 bucket (`R2_*`), else `503 UPLOADS_NOT_CONFIGURED` |
| `POST` | `/api/users/me/devices` | any app user | Register this device for push (`{ "deviceToken", "deviceType": "ANDROID" \| "IOS" \| "WEB" }`) → `{ device: { id, deviceType, lastSeenAt } }` |
| `DELETE` | `/api/users/me/devices/:deviceId` | any app user | Remove the device; call before logout (`404 DEVICE_NOT_FOUND`) |

List query (both lists): `status` (`REQUESTED` `ACCEPTED` `REJECTED` `IN_PROGRESS` `COMPLETED` `CANCELLED` `DISPUTED`), `scheduledFrom` / `scheduledTo` (ISO date-time with zone, filter on `scheduledAt`), `page` (default 1), `pageSize` (default 20, **max 50**).

Create body: `{ "providerPublicId": "<provider.publicId from discovery>", "addressId": 12, "scheduledAt": "2026-12-20T10:30:00+05:30", "customerNote": "AC is not cooling", "idempotencyKey": "c1f0e2b4-booking-01" }`
- **The server decides** the customer (access token), the provider's listing for this service, the price and the status. `customerId`, `userId`, `listingId`, `price`, `listedPrice`, `currency`, `status` or any other field → `400 VALIDATION_ERROR`.
- **Eligibility, checked at booking time:** service ACTIVE + published in an active SERVICE category (`404 SERVICE_NOT_FOUND`); provider known (`404 PROVIDER_NOT_FOUND`); provider account active, profile APPROVED, `SERVICE_PROVIDER` role, own PUBLISHED and Admin-approved listing for this service (`409 PROVIDER_NOT_AVAILABLE`; the reason is not shown); address yours (`404 ADDRESS_NOT_FOUND`) with a map location (`400 ADDRESS_LOCATION_MISSING`); the provider's coverage — the same rule and SQL as discovery — includes the address (`409 OUTSIDE_SERVICE_AREA`); not your own listing (`409 CANNOT_BOOK_OWN_SERVICE`).
- **Time:** `scheduledAt` needs a time zone; stored in UTC. 30 minutes to 30 days ahead (`400 BOOKING_TIME_TOO_SOON` / `BOOKING_TIME_TOO_FAR`). The provider's Online/Busy state is not required (the booking is for later). Working hours (table `provider_working_hours`): with hours set, a start outside them → `409 OUTSIDE_WORKING_HOURS`; without any, every time is allowed. A booking has no duration, so only start times are compared: accepted bookings of one provider start at least `slotMinutes` (default 60) apart, else `409 SLOT_UNAVAILABLE` when booking, rescheduling or accepting.
- **Repeats:** same provider + same time while an earlier booking is `REQUESTED`/`ACCEPTED` → `409 DUPLICATE_BOOKING`; same `idempotencyKey` + same request → the existing booking (`200`); same key + different request → `409 IDEMPOTENCY_KEY_REUSED`. At most 10 `REQUESTED` bookings per customer (`409 BOOKING_LIMIT`). Creation runs in one transaction that locks the customer's row.
- **Pricing (`pricing`):** from the approved listing at booking time, stored as `listedPrice` + `currency`: FIXED → price; HOURLY → hourly rate (the total comes with execution/payment phases); FREE → `0.00`; QUOTE → `null`; the provider offers a price while the booking is `ACCEPTED` or `IN_PROGRESS`, and `quotedAmount` is the price the customer accepted. Without an accepted quote the provider cannot complete (`409 QUOTE_NOT_ACCEPTED`), and the final amount cannot be higher than the quote. `finalAmount` is written by the provider on completion: more than 0, or `0.00` for FREE (`400 INVALID_FINAL_AMOUNT`). The customer pays it in cash; there is no online payment, commission or refund.

**Lifecycle** (`REQUESTED` is the pending state):

| From | Action | To | Who / rule |
| --- | --- | --- | --- |
| — | create | `REQUESTED` | customer |
| `REQUESTED` | accept | `ACCEPTED` | the booking's provider; time not passed (`409 BOOKING_EXPIRED`); listing still PUBLISHED and service still available (`409 BOOKING_NO_LONGER_ELIGIBLE`) |
| `REQUESTED` | reject | `REJECTED` | the booking's provider; optional reason |
| `REQUESTED` | cancel | `CANCELLED` | the customer, any time |
| `ACCEPTED` | cancel | `CANCELLED` | the customer, until 60 minutes before `scheduledAt` (`cancelDeadline`; later → `409 CANCELLATION_WINDOW_CLOSED`) |
| `ACCEPTED` | cancel | `CANCELLED` | the booking's provider, before the work starts; reason required; `cancelledBy: PROVIDER` |
| `ACCEPTED` | start | `IN_PROGRESS` | the booking's provider |
| `IN_PROGRESS` | complete | `COMPLETED` | the booking's provider, with `finalAmount` |
| `REQUESTED` / `ACCEPTED` | reschedule | `REQUESTED` | the customer, same time limit as cancel; the provider accepts again |
| `COMPLETED` | dispute | `DISPUTED` | the customer, once, within 72 hours (`409 DISPUTE_NOT_ALLOWED`) |
| `DISPUTED` | settle | `COMPLETED` | an admin |

Any other change → `409 INVALID_BOOKING_TRANSITION` (e.g. accepting twice). Two simultaneous changes (accept + reject, accept + cancel): exactly one succeeds; the other gets `409 BOOKING_STATUS_CHANGED` or `INVALID_BOOKING_TRANSITION`. Cancelling an already cancelled booking → `200`, `alreadyCancelled: true`, nothing changes. Every change is recorded in `service_booking_events` (event type, from/to status, actor user and role, reason, time).

**After completion:** `payment` is `null` until there is something to pay, then `{ method: "CASH", status: "PENDING" | "PAID", amount, paidAt }` (table `payments`, gateway `CASH`, one row per booking). A review is stored in `reviews` and linked through the `BOOKING_REVIEWED` event; the provider's average is recalculated in the same transaction. `canReview`, `canDispute` and `review` are in the detail response only.

**Live location:** `canShareLocation` / `canTrackProvider`: while `ACCEPTED`, from 2 hours before until 4 hours after `scheduledAt` (else `409 LOCATION_NOT_ALLOWED`). Table `service_booking_locations` holds one row per booking, the latest position only; it is deleted when the provider stops, starts the work, or the booking is cancelled or moved. The first position after each acceptance writes `BOOKING_ON_THE_WAY` and notifies the customer.

**Chat:** opens when the provider accepts. Messages can be sent while `ACCEPTED`, `IN_PROGRESS` or `DISPUTED` and for 72 hours after completion (`canChat`, detail only); afterwards, after a cancellation, and while a moved booking waits to be accepted again, it can only be read (`409 CHAT_CLOSED`). Text only. Tables `conversations`, `conversation_participants`, `messages`; the first message creates the conversation, linked through the `BOOKING_CHAT_STARTED` event. The other side gets a push (`BOOKING_MESSAGE`, without the text) and no `/api/notifications` entry. Admins cannot read chats. Deleting an account empties the messages that user sent.

**Accepting:** send the shown time as `{ "scheduledAt" }`; if the customer moved the booking since, the answer is `409 BOOKING_STATUS_CHANGED` instead of accepting an unseen time.

**Notifications:** each step except progress notes tells the other side, in the app (`GET /api/notifications`) and by push to their registered devices. Types: `BOOKING_REQUESTED`, `BOOKING_RESCHEDULED`, `BOOKING_QUOTE_ACCEPTED`, `BOOKING_QUOTE_REJECTED`, `BOOKING_REVIEWED`, `BOOKING_DISPUTED` and `BOOKING_CANCELLED_BY_CUSTOMER` (to the provider); `BOOKING_REMINDER` (within the hour before an accepted booking) and `BOOKING_UNANSWERED` (request closed by the system at its booked time) to both; `BOOKING_ACCEPTED`, `BOOKING_REJECTED`, `BOOKING_STARTED`, `BOOKING_QUOTE_SENT`, `BOOKING_COMPLETED`, `BOOKING_CASH_RECEIVED`, `BOOKING_CANCELLED_BY_PROVIDER` (to the customer); `BOOKING_CANCELLED_BY_ADMIN`, `BOOKING_COMPLETED_BY_ADMIN`, `BOOKING_AMOUNT_CORRECTED`, `BOOKING_DISPUTE_RESOLVED` (to both, after a support action). `data`: `bookingId`, `bookingCode`, `status`, `recipient` (`CUSTOMER` or `PROVIDER`: which booking screen to open); a push also has `type`, and all its values are strings. The Android channel id is `bookings`. Sending is best effort and never fails the booking action.

**Snapshots:** the booking stores a copy of the address (`address`: label, contact name/phone — the address's recipient, else the account —, lines, city, district, state, PIN, country, coordinates, `formattedAddress`) and of the service (`service`: catalog name and public id, category, listing title; `provider`: public id + name; pricing). Editing or deleting the saved address, or pausing/repricing the listing, never changes an existing booking.

**Who sees what:** the customer sees their full address snapshot and the provider's public name; `provider.phone` is `null` until the booking is accepted and is shown from `ACCEPTED` on (not after a cancellation). The provider sees `area` (locality, city, district, state, PIN) and the customer's first name until they accept; from `ACCEPTED` on, the full `address` (with map location) and `customer: { name, phone }`. Neither side sees internal ids of the other.

Settings (optional `platform_settings` row `service_booking`, no admin screen yet; defaults apply when absent or invalid): `minLeadMinutes` 30, `maxAdvanceDays` 30, `cancelCutoffMinutes` 60, `maxOpenRequests` 10, `slotMinutes` 60 (0 = no check).

### Provider Discovery (Phase 6.4 Stage F) — App Bearer (any signed-in user)
`GET /api/services/:publicId/providers` — approved providers near a location for one discoverable catalog service. Rate limit: 60 / minute per signed-in user (`RATE_LIMIT_DISCOVERY_WINDOW_MS`, `RATE_LIMIT_DISCOVERY_MAX`), counted **instead of** the general limit, so searching does not use up a customer's 100 / 15 minutes. Over the limit → `429 RATE_LIMITED`. Requests without a valid app token stay on the general per-IP limit (and get `401`).

| Query | Rules |
| --- | --- |
| `lat` + `lng` | Together; at most 7 decimals; `(0, 0)` rejected |
| `addressId` | The `id` of one of YOUR saved addresses (`GET /api/customer/addresses`), instead of lat/lng (never both). The search uses the coordinates saved on that address. Not yours or unknown → `404 ADDRESS_NOT_FOUND`; no coordinates → `400 ADDRESS_LOCATION_MISSING`. The response shows only `location.source: "ADDRESS"`, never the address |
| `radiusKm` | Optional. Omitted = automatic. Snapped up to an allowed radius, capped at the configured maximum |
| `minDistanceKm` | Optional, needs `radiusKm`, must be smaller: returns only the ring `minDistanceKm < d ≤ radiusKm` |
| `sort` | `DISTANCE` (default), `PRICE_LOW_TO_HIGH`, `PRICE_HIGH_TO_LOW`, `RATING`, `EXPERIENCE` |
| `page`, `pageSize` | `pageSize` max 50 |

- **Who is shown:** listing `PUBLISHED` and Admin-approved; provider profile `APPROVED` with an ACTIVE `SERVICE_PROVIDER` role; user `ACTIVE`, not deleted; never your own listing; the provider covers your location.
- **Coverage (Phase 6.9):** Customer Discovery Radius **AND** (effective listing circle **OR** an applicable Additional Service Area circle). Effective centre = the listing's own coordinates when both are set, otherwise the provider's Base Location; effective radius = the listing's `serviceRadiusKm`. Applicable areas = the provider's Additional Service Areas for this service plus the legacy provider-wide service areas; they apply also when the listing has its own coordinates. No effective centre and no covering area → not shown. Each listing (and so each provider) appears once.
- **Distance shown:** measured from the effective centre (the same centre coverage uses); only a listing with no effective centre shows the distance to the nearest covering area centre. That distance must be within the search radius.
- **Distance:** MariaDB `ST_Distance_Sphere`, with a bounding-box prefilter. Returned rounded to `distancePrecisionKm` (default 0.5 km) and never 0.
- **Automatic radius:** with the defaults the radii are 30 → 40 → 50 → 60 km; the smallest radius with at least `minResultsBeforeExpand` providers is used. `search.nextRadiusKm` tells the app what to send next (`radiusKm=next&minDistanceKm=current`) to load more without duplicates.
- **Ordering:** `DISTANCE` = nearest first, then AVAILABLE → BUSY → OFFLINE (with `distanceBandKm` > 0, availability decides inside each band). Price sorts treat `FREE` as 0 and put `QUOTE` after priced listings. `RATING` puts unrated providers last.
- **Privacy:** no coordinates (listing, area or customer), no internal ids, no email/phone, no verification details. Each item: `provider { publicId, displayName, avatarUrl, headline, experienceYears, rating }`, `listing { title, slug, summary, pricing }`, `availability`, `distanceKm`. Pricing is the provider's own, never the catalog default.

### Admin Discovery Settings (Phase 6.4 Stage D) — admin page "Service Provider Search Configuration"
| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/admin/settings/discovery` | Admin + `services.approve` | Settings, defaults, radius preview, last editor, `canEdit` |
| `PUT` | `/api/admin/settings/discovery` | Admin + `SUPER_ADMIN` | Save all 10 settings (audited as `DISCOVERY_SETTINGS_UPDATED`) |

Body (the defaults): `{ "initialRadiusKm": 30, "radiusStepKm": 10, "maxRadiusKm": 60, "technicalMaxRadiusKm": 200, "minResultsBeforeExpand": 1, "onlineTtlSeconds": 300, "hideOfflineProviders": false, "hideBusyProviders": false, "distanceBandKm": 0, "distancePrecisionKm": 0.5 }`
- Rules: `maxRadiusKm ≥ initialRadiusKm`; `initialRadiusKm`, `maxRadiusKm ≤ technicalMaxRadiusKm ≤ 500`; at most 50 radius steps; km values at most 2 decimals; `onlineTtlSeconds` 60–3600; `minResultsBeforeExpand` 1–50.
- Two radius ceilings: `technicalMaxRadiusKm` is a **setting** (default 200 km) that the initial and maximum radius can never exceed; the **system limit** of 500 km (`SYSTEM_RADIUS_LIMIT_KM` in `src/services/discovery/settings.js`, reported as `limits.systemRadiusLimitKm`) is fixed in code and caps `technicalMaxRadiusKm` itself. Raising 500 needs a code change and review.
- Stored in `platform_settings` (`setting_key = 'discovery'`). No row = defaults. An invalid stored value is never used (defaults apply and the GET reports it).
- Runtime reads are cached for 60 seconds; a save clears the cache on that API instance immediately.
- Admin panel page: **Service Provider Search Configuration** at `/dashboard/service-discovery-settings` (URL and API paths unchanged by the rename).

### Admin Service Bookings (Phase 6.8A) — admin pages "Service Bookings" and "Service Booking Settings"
| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/admin/service-bookings` | Admin + `services.approve` | Bookings list (read-only), real `statusCounts`, pagination |
| `GET` | `/api/admin/service-bookings/:bookingId` | Admin + `services.approve` | Booking detail: service + address snapshots, customer / provider summary, event timeline |
| `POST` | `/api/admin/service-bookings/:bookingId/cancel` | Admin + `services.approve` | `REQUESTED` / `ACCEPTED` / `IN_PROGRESS` → `CANCELLED`, `cancelledBy: ADMIN` (`{ "reason" }`) |
| `POST` | `/api/admin/service-bookings/:bookingId/complete` | Admin + `services.approve` | `ACCEPTED` / `IN_PROGRESS` → `COMPLETED` (`{ "finalAmount", "reason" }`) |
| `PATCH` | `/api/admin/service-bookings/:bookingId/final-amount` | Admin + `services.approve` | Correct the amount of a `COMPLETED` booking, and of its cash record (`{ "finalAmount", "reason" }`) |
| `POST` | `/api/admin/service-bookings/:bookingId/resolve-dispute` | Admin + `services.approve` | `DISPUTED` → `COMPLETED` (`{ "reason", "finalAmount"? }`, 0 allowed) |
| `DELETE` | `/api/admin/service-bookings/:bookingId/review` | Admin + `services.approve` | Remove an abusive review (`{ "reason" }`; `404 REVIEW_NOT_FOUND`) |
| `GET` | `/api/admin/settings/service-booking` | Admin + `services.approve` | Effective booking settings, defaults, `version`, last editor, `canEdit` |
| `PUT` | `/api/admin/settings/service-booking` | Admin + `SUPER_ADMIN` | Change `cancelCutoffMinutes` (audited as `SERVICE_BOOKING_SETTINGS_UPDATED`) |
| `GET` | `/api/admin/service-providers` | Admin + `providers.manage` or `roles.review` | Providers with rating, booking counts, complaints; amounts only with `payments.view` |
| `GET` | `/api/admin/settings/commission` | Admin + `commissions.manage` | Commission percentage of Local Service bookings, last changes, `version` |
| `PUT` | `/api/admin/settings/commission` | Admin + `commissions.manage` | Change it (`{ "commissionPercent": 0-50, "expectedVersion" }`, audited as `COMMISSION_UPDATED`); used for cash confirmed from then on |
| `GET` | `/api/admin/settings/local-services-app` | Admin + `services.approve` | Popular services, Trust page and Help page of the app, `version` |
| `PUT` | `/api/admin/settings/local-services-app` | Super Admin | Save them (`popularServiceIds`, `trust`, `help`, `expectedVersion`; `null` = not published; audited as `LOCAL_SERVICES_APP_UPDATED`) |

- **List query:** `page`, `pageSize` (1–50, default 20), `search` (booking code, customer name, provider name / display name), `status` (`REQUESTED` = "Pending", `ACCEPTED`, `REJECTED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `DISPUTED`), `servicePublicId` (catalog service), `fromDate` / `toDate` (scheduled date; `YYYY-MM-DD` covers that whole day in India time, `toDate` inclusive), `sortBy` (`createdAt` | `scheduledAt`), `sortOrder` (`asc` | `desc`). Unknown parameters → `400`.
- **Support actions:** `reason` is required (5–500 characters) and is shown to the customer and the provider. Each action writes an event (actor role `ADMIN`) and an audit entry (`SERVICE_BOOKING_CANCELLED`, `SERVICE_BOOKING_COMPLETED`, `SERVICE_BOOKING_AMOUNT_CORRECTED`, `SERVICE_BOOKING_DISPUTE_RESOLVED`, `SERVICE_BOOKING_REVIEW_REMOVED`), notifies both sides (except a review removal), and answers with the updated detail. Wrong status → `409 INVALID_BOOKING_TRANSITION`; changed by someone else at the same moment → `409 BOOKING_STATUS_CHANGED`. No admin endpoint accepts, rejects or re-assigns a booking; snapshots are never rewritten.
- **Privacy:** customer and provider appear with public id and name only (no account phone or email); the address snapshot carries the visit contact name and phone. Deleted accounts: `deleted: true`, no name. Raw event metadata and the idempotency key are not returned.
- **Settings save:** `{ "cancelCutoffMinutes": 90, "expectedVersion": "<version from the GET>" }`. Range 0–10080 whole minutes (default 60). Only this key changes; other stored booking settings are kept. A save based on an older view → `409 SETTINGS_CHANGED` (the stored row is locked for the check-and-write). A pending (`REQUESTED`) booking can always be cancelled by the customer (fixed rule). Stored in `platform_settings` (`setting_key = 'service_booking'`); no row = defaults. Takes effect within 60 seconds (immediately on the saving API instance).

### Admin Provider Coverage (Phase 6.9) — part of "Service Provider Search Configuration", separate settings row
| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/admin/settings/provider-coverage` | Admin + `services.approve` | Settings, defaults, limits, rules, `version`, last editor, `canEdit` |
| `PUT` | `/api/admin/settings/provider-coverage` | Admin + `SUPER_ADMIN` | Save all 4 settings (audited as `PROVIDER_COVERAGE_SETTINGS_UPDATED`) |
| `PATCH` | `/api/admin/provider-coverage/:userPublicId/services/:servicePublicId` | Admin + `roles.review` | Correct a provider's saved radius for one service (audited as `PROVIDER_COVERAGE_RADIUS_CORRECTED`) |
| `GET` | `/api/admin/providers/:userPublicId/coverage` | Admin + `roles.review` | Phase 6.11, **read-only**: one provider's complete coverage (Base Location, paginated listings with `radiusStatus` and `effectiveCentre`, each listing's Additional Service Areas with count / limit / remaining, requested-service radii, legacy provider-wide areas in a separate section, the settings in force) |
| `GET` | `/api/admin/service-listings?providerPublicId=…` | Admin + `services.approve` | Phase 6.11: the existing Admin listings list filtered to one provider (combines with every existing filter, sort and pagination) |

- **Body (the defaults):** `{ "defaultRadiusKm": 10, "maxRadiusKm": 50, "maxAreasPerListing": 5, "allowProviderCoverageUpdatesAfterApproval": true, "expectedVersion": "<version from the GET>" }`. `defaultRadiusKm ≤ maxRadiusKm`; radii > 0, ≤ 200, at most 2 decimals; `maxAreasPerListing` 0–20. A stale `expectedVersion` → `409 SETTINGS_CHANGED`.
- Stored in `platform_settings` (`setting_key = 'provider_coverage'`), **not** in the customer `discovery` row. No row = defaults; an invalid stored value is never used. Runtime reads are cached 60 seconds; approval decisions always read the current value.
- **Lowering the maximum never changes saved radii.** Provider approval / re-approval (`POST /api/admin/role-requests/:userPublicId/SERVICE_PROVIDER/decision` `APPROVE`) and listing approval are refused with `409 COVERAGE_RADIUS_ABOVE_MAXIMUM` while a saved radius is above the current maximum; `details.services[]` gives `serviceName`, `savedRadiusKm`, `maxRadiusKm` and `source` (`REQUESTED_SERVICE` / `SERVICE_LISTING`). The Admin corrects it with the PATCH above (`{ "coverageRadiusKm": 25, "note": "…" }`, must be ≤ the current maximum; status is not changed), then approves again.
- **Coverage overview (Phase 6.11):** read-only, with no write of any kind. A radius above the current maximum is reported (`radiusStatus: ABOVE_MAXIMUM`), never capped. `effectiveCentre` is `LISTING_LOCATION` (the listing's own valid pin), `PROVIDER_BASE_LOCATION` or `NO_COVERAGE_CENTRE`; `(0, 0)` is never a valid pin. Legacy provider-wide areas (no service) are returned in `providerWideServiceAreas` (`source: LEGACY_PROVIDER_WIDE`), never as listing areas. No email, phone or internal user / profile / catalog id is returned; listing and area `id`s are the ids the existing APIs use. An unknown provider, a user without a provider profile, or a deleted account is `404 PROVIDER_NOT_FOUND`. Contract and a synthetic example: [SERVICE_PROVIDER_COVERAGE_API.md](./SERVICE_PROVIDER_COVERAGE_API.md) §6.4–6.5.

### Local Jobs Examples (`jobs.manage`)
- **Add common categories (`POST /api/admin/job-categories/defaults`):** no body → `200 { "success": true, "message": "20 common job categories added", "data": { "added": 20, "skipped": 0 } }`
- **Post a job (`POST /api/admin/jobs`):** `{ "title": "Delivery boy", "description": "Deliver groceries within 3 km.", "categoryId": 4, "companyName": "Maa Tara Stores", "contactPhone": "9876543210", "jobType": "FULL_TIME", "vacancies": 2, "salaryMin": "9000", "salaryMax": "12000", "salaryPeriod": "MONTHLY", "city": "Kolkata", "status": "PUBLISHED" }` → `201 { "success": true, "message": "Job created", "data": { "job": { ... } } }`
- **Status flow (`PATCH /api/admin/jobs/:publicId/status`):** `DRAFT → PUBLISHED`, `PENDING_APPROVAL → PUBLISHED | REJECTED`, `PUBLISHED → CLOSED | DRAFT`, `CLOSED → PUBLISHED`, `REJECTED → PUBLISHED`. Other changes return `409 INVALID_STATUS_TRANSITION`; publishing needs an active category and a deadline that has not passed (`JOB_DEADLINE_PASSED`).

> **Note on Marketplace Feature Modules:** Dedicated CRUD endpoints for bookings, doctor/advocate appointments, rider deliveries, seller products/orders, restaurants, ads, payments, wallets, OTP verification, and self-service password reset are **not implemented yet**. Currently, marketplace roles are managed through `/api/roles`, `/api/users/me/role-requests`, `/api/users/me/roles/:roleKey`, and `/api/admin/role-requests/*`.

---

### Rate Limits

Every `/api` request is counted by **exactly one** of these limiters, chosen in `src/middleware/rateLimiters.js` (`apiRateLimiter`, mounted in `app.js` before body parsing and before every route):

| Endpoint / category | Limit | Window | Key | Environment variables |
| --- | ---: | ---: | --- | --- |
| General API (everything not listed below) | 100 | 15 minutes | Signed-in user, otherwise client IP | `RATE_LIMIT_GLOBAL_MAX`, `RATE_LIMIT_GLOBAL_WINDOW_MS` |
| `GET /api/services/:publicId/providers` (discovery) | 60 | 1 minute | Signed-in user | `RATE_LIMIT_DISCOVERY_MAX`, `RATE_LIMIT_DISCOVERY_WINDOW_MS` |
| `GET /api/provider/availability` | 30 | 1 minute | Signed-in user | `RATE_LIMIT_AVAILABILITY_READ_MAX`, `RATE_LIMIT_AVAILABILITY_READ_WINDOW_MS` |
| `PATCH /api/provider/availability` | 10 | 1 minute | Signed-in user | `RATE_LIMIT_AVAILABILITY_WRITE_MAX`, `RATE_LIMIT_AVAILABILITY_WRITE_WINDOW_MS` |
| `POST /api/provider/availability/heartbeat` | 6 | 1 minute | Signed-in user | `RATE_LIMIT_HEARTBEAT_MAX`, `RATE_LIMIT_HEARTBEAT_WINDOW_MS` |
| `PUT /api/provider/bookings/:id/location`, `GET /api/customer/bookings/:id/provider-location` | 30 | 1 minute | Signed-in user | `RATE_LIMIT_LOCATION_MAX`, `RATE_LIMIT_LOCATION_WINDOW_MS` |
| `GET /api/{customer,provider}/bookings/:id/messages` and `POST .../messages/read` | 60 | 1 minute | Signed-in user | `RATE_LIMIT_CHAT_READ_MAX`, `RATE_LIMIT_CHAT_READ_WINDOW_MS` |
| `POST /api/{customer,provider}/bookings/:id/messages` | 20 | 1 minute | Signed-in user | `RATE_LIMIT_CHAT_SEND_MAX`, `RATE_LIMIT_CHAT_SEND_WINDOW_MS` |
| Admin API (`/api/admin/*` with a valid admin token) | 600 | 15 minutes | Admin | `RATE_LIMIT_ADMIN_API_*` (unchanged) |

- **Dedicated limits** apply only to those exact method + path pairs, and only when the request carries a correctly signed, unexpired **app** access token. Anonymous, expired, forged or admin-audience tokens on those paths are counted by the general per-IP limit (and are then rejected with `401` by the route). Authentication is still checked on every route as before.
- **Authentication endpoints** keep their own limits on top of the general limit (unchanged): login (failed attempts: 5 / 15 min per IP + email, 20 per email, 30 per IP), registration (5 / hour per IP), Google sign-in (failed: 30 / 15 min per IP), token refresh (30 / 15 min per IP).
- **Client IP** comes from `req.ip`, which honours `TRUST_PROXY` only. `X-Forwarded-For` is ignored unless a proxy hop is trusted, so changing headers does not reset a counter.
- **Response** over a limit: `429` `{ "success": false, "message": "...", "code": "RATE_LIMITED", "retryAfterSeconds": 42 }` plus `RateLimit` / `RateLimit-Policy` headers.
- **Configuration:** whole numbers only; requests 1–100000 and windows 1000–86400000 ms for the variables above. Invalid values stop the API at startup with the variable's name (never its value).

---

## 6. Role & Permission Requirements

- **Application Roles:** `CUSTOMER` (auto-assigned), `JOB_SEEKER` & `RESTAURANT_OWNER` (immediate `ACTIVE` on request), `SERVICE_PROVIDER`, `SELLER`, `EMPLOYER`, `DOCTOR`, `ADVOCATE`, `RIDER` (require profile data and admin approval).
- **Admin Permissions:** Defined in `backend/src/constants/adminPermissions.js` (22 permissions; `SUPER_ADMIN` holds all of them).

---

## 7. Common Error Responses

All errors follow `{ "success": false, "message": "...", "code": "MACHINE_CODE", "details"?: [...] }`:
- `400 VALIDATION_ERROR` / `INVALID_JSON` / `INVALID_CURRENT_PASSWORD` / `ROLE_HAS_NO_APPROVAL`
- `401 AUTH_REQUIRED` / `INVALID_TOKEN` / `TOKEN_EXPIRED` / `SESSION_REVOKED` / `INVALID_CREDENTIALS` / `REFRESH_TOKEN_MISSING` / `REFRESH_TOKEN_REUSED`
- `403 ACCOUNT_SUSPENDED` / `ROLE_REQUIRED` / `ROLE_NOT_GRANTED` / `ACTIVE_ROLE_MISMATCH` / `CSRF_CHECK_FAILED` / `ADMIN_ACCESS_DENIED` / `PERMISSION_DENIED` / `SUPER_ADMIN_REQUIRED`
- `404 NOT_FOUND` / `USER_NOT_FOUND` / `ROLE_NOT_FOUND` / `ROLE_REQUEST_NOT_FOUND` / `SERVICE_NOT_FOUND` / `SERVICE_AREA_NOT_FOUND`
- `409 SERVICE_AREA_DUPLICATE` / `SERVICE_AREA_LIMIT`
- `404 BOOKING_NOT_FOUND`, `409 SETTINGS_CHANGED` (admin service bookings / booking settings)
- `400 ADDRESS_LOCATION_MISSING`, `404 ADDRESS_NOT_FOUND` (provider discovery)
- `400 COVERAGE_RADIUS_ABOVE_MAXIMUM` (provider coverage save), `409 COVERAGE_RADIUS_ABOVE_MAXIMUM` (approval refused), `403 COVERAGE_UPDATES_DISABLED`, `409 LISTING_ARCHIVED`, `404 PROVIDER_NOT_FOUND` / `COVERAGE_SERVICE_NOT_FOUND` (provider coverage)
- `409 ACCOUNT_EXISTS` / `ROLE_ALREADY_ACTIVE` / `ROLE_REQUEST_PENDING` / `PROFESSIONAL_ID_IN_USE` / `INVALID_STATUS_TRANSITION`
- `413 PAYLOAD_TOO_LARGE`
- `429 RATE_LIMITED` / `LOGIN_RATE_LIMITED` / `PASSWORD_CHANGE_RATE_LIMITED`
- `500 DATABASE_ERROR` / `INTERNAL_ERROR`
- `503` on `/api/health/db` when MariaDB is unreachable

---

## 8. Running Tests (single-database policy)

`parabandhu_seva` is the only permitted database, and tests may not access it. There is no separate test database. See `backend/PRISMA_MIGRATION_WORKFLOW.md`, section 5.

- **Backend tests that need no database:**
  ```powershell
  cd backend
  npm run test:safe
  ```
- **Admin panel unit tests** (mocked API): `cd admin-panel; npm test`
- `npm test`, `npm run test:db` (backend) and `npm run test:e2e` (admin panel) needed the old test database. They now stop with a `[database-policy]` refusal.

---

## 9. Service Provider Application → Service Listing & Dashboard Rules

- **Provider application → Service Listing relationship:** When an Admin approves a `SERVICE_PROVIDER` role request (`POST /api/admin/role-requests/:userPublicId/SERVICE_PROVIDER/decision` with `APPROVE`), `syncApprovedProviderListings` runs in the same database transaction and creates a `service_listings` record for each eligible catalog service recorded in `provider_requested_services`. Submitted `visit_charge` (> 0) is preserved as `pricing_model = 'FIXED'` (`0` becomes `'FREE'`; `null` falls back to catalog pricing) and `bio`/`headline` is preserved as `description`.
- **When a listing becomes active/published:** Initial listings created from an approved application start with `status = 'PENDING_APPROVAL'` (`approved_at = NULL`). They do not bypass explicit listing approval and become `PUBLISHED` and customer-discoverable only after Admin listing approval (`PATCH /api/admin/service-listings/:id/decision` with `APPROVE`, which sets `approved_by` and `approved_at`).
- **Duplicate prevention:** `service_listings` enforces `UNIQUE (provider_id, service_catalog_id)` (`uq_service_listings_provider_catalog`). `syncApprovedProviderListings` also checks for an existing `(provider_id, service_catalog_id)` pair and uses `INSERT IGNORE`, so repeated approvals or retries never create duplicate listings.
- **Coverage radius of a new listing (Phase 6.9):** the radius the provider chose for that service in the application (`provider_requested_services.coverage_radius_km`), otherwise the Admin `defaultRadiusKm`. An EXISTING listing is never changed by approval, re-approval or reconciliation, so a saved radius is never overwritten. Before anything changes, approval checks every saved radius (requested services and non-archived listings) against the CURRENT Admin maximum and refuses with `409 COVERAGE_RADIUS_ABOVE_MAXIMUM` instead of capping. `reconcileApprovedProviderListings` reports such providers in `blocked` and creates nothing for them.
- **Dashboard counting rules (`GET /api/admin/dashboard/summary` → `sections.services`):**
  - `activeCategories`: `categories` where `category_type = 'SERVICE'` and `is_active = 1`.
  - `activeServices` (and `active`): `service_catalog` entries where `status = 'ACTIVE'` and `is_published = 1` under an active `SERVICE` category.
  - `activeProviderListings`: `service_listings` where `status = 'PUBLISHED'`, `approved_at IS NOT NULL`, the provider profile is `APPROVED`, the user is `ACTIVE` (not deleted) with the `SERVICE_PROVIDER` role, and the catalog service & category are active/published.
  - `pendingApproval`: `service_listings` with `status = 'PENDING_APPROVAL'`.

---

## 10. Service Details Management (Phase 6.14)

- **Admin Service Catalog (`POST /api/admin/services`, `PATCH /api/admin/services/:publicId`, `GET /api/admin/services`, `GET /api/admin/services/:publicId`):**
  - Supports `includedServices` (`string[]`), `excludedServices` (`string[]`), `additionalCharges` (`[{ title, description? }]`), `termsAndConditions` (`string | null`), and `serviceInstructions` (`string | null`).
  - Protected by `requirePermission('services.approve')`; providers cannot modify Admin-managed catalog details.
- **Customer Service Details (`GET /api/services/:publicId`):**
  - Returns `includedServices`, `excludedServices`, `additionalCharges` (`[]` when empty), `termsAndConditions`, `serviceInstructions` (`null` when empty), `pricingType`, `status`, `isPublished`, `category`, and `description`.
  - Admin default `price` is never exposed to customers; inactive/unpublished services return `404 SERVICE_NOT_FOUND`.
- **Booking Snapshot:** `POST /api/services/:publicId/bookings` captures all 5 service-detail fields in `service_bookings.service_snapshot.details` at booking creation time without altering historical bookings.
