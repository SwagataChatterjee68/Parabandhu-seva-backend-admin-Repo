# PARA BANDHU SEVA: Backend API Requirements

> **Status:** audit and specification only. No endpoint in §4 is implemented. Wait for approval before implementing.
> **Audit date:** 2026-12-09 · **Scope inspected:** `backend/` (Express API), `admin-panel/` (Next.js, JS), `database/` (schema.sql + migrations 001–002), `Para-Bandhu-App/` (Flutter customer + partner app), *Blueprint of Para Bandhu APP* (PDF), `README.md`, `backend/docs/*`.
> **Companion docs (same IDs everywhere):** [EXISTING_API_INVENTORY.md](EXISTING_API_INVENTORY.md) · [MISSING_API_CHECKLIST.md](MISSING_API_CHECKLIST.md) · [BACKEND_IMPLEMENTATION_ROADMAP.md](BACKEND_IMPLEMENTATION_ROADMAP.md)

**Evidence levels used throughout**

| Level | Meaning |
|---|---|
| **Documented** | Described in the PDF blueprint, README or backend docs |
| **UI exists** | A Flutter screen or admin page exists (may run on bundled or in-memory data) |
| **Contract** | A Flutter `*Repository` interface method exists; today it is a `NotConnected*` stub that throws `BackendNotConnectedException` |
| **Schema** | Tables exist in `database/schema.sql` |
| **Implemented** | An Express route is registered |
| **Tested** | A test in `backend/tests/` calls the route |
| **Integrated** | A client (admin panel or Flutter) actually calls the route |

---

## 1. Architecture

### 1.1 Current backend (verified)

| Concern | Implementation | Evidence |
|---|---|---|
| Runtime | Node.js, Express 5, CommonJS, **JavaScript only** | `backend/package.json`, `src/app.js` |
| DB access | `mysql2` raw SQL with `?` placeholders against MariaDB `parabandhu_seva`. Prisma 7 schema and baseline exist but are **not used by any route** | `src/config/db.js`, `prisma/` |
| Layering | `routes → validate(Zod) → controller → service → db`; `ApiError` → `errorHandler` | `src/middleware/validate.js`, `errorHandler.js` |
| Validation | Zod 4 `strictObject` (blocks mass assignment); parsed input in `req.validated` | `src/validators/*` |
| App auth | Email + password (bcrypt). JWT HS256 access token, 15 min, aud `pbs-app`. Opaque refresh token, 30 days, stored as SHA-256 in `auth_sessions`, rotated with reuse detection | `services/auth/*`, migration 001 |
| Admin auth | Same users table + `admin_users`. JWT aud `pbs-admin`. Refresh in an HttpOnly cookie. CSRF check (`X-Requested-With` + trusted Origin) | `middleware/csrf.js`, `routes/admin.routes.js` |
| Per-request checks | Session, account status, roles and admin permissions are re-read from the DB on every request | `middleware/auth.js` |
| App roles | `CUSTOMER` auto-assigned. `JOB_SEEKER` and `RESTAURANT_OWNER` are self-assigned. `SERVICE_PROVIDER`, `SELLER`, `EMPLOYER`, `DOCTOR`, `ADVOCATE` and `RIDER` need a profile row and admin approval (`*_profiles.verification_status`). Optional `X-Active-Role` header | `constants/rolePolicy.js` |
| Admin RBAC | admin_users → admin_user_roles → admin_roles → admin_role_permissions → admin_permissions (22 keys). `SUPER_ADMIN` has all of them | `constants/adminPermissions.js` |
| Hardening | helmet, CORS allow-list, express-rate-limit (optional Redis store), body size limit, audit log for admin actions | `src/app.js`, `middleware/rateLimiters.js`, `services/audit.service.js` |
| Docs | Swagger UI `/api-docs`, OpenAPI `/api-docs.json`, `backend/docs/API.md`, Postman collection | `src/docs/openapi.js` |

**Account model (preserved; required by the brief):** one `users` row per person. Every user is a CUSTOMER first. Additional marketplace roles are added to the same account, each with its own approval lifecycle (`PENDING → APPROVED / REJECTED`, `APPROVED → SUSPENDED`). Separate accounts per role are never created. Super Admin has full control.

### 1.2 Clients

| Client | Tech | Backend integration today |
|---|---|---|
| Admin panel | Next.js (JSX), `src/lib/api/*.js` | 14 endpoints (auth, dashboard, users, role requests, health). 22 navigation items are `available:false` ([navigation.js](../admin-panel/src/constants/navigation.js)) |
| Customer / partner app | **Flutter/Dart** (not JS) | **None of the existing endpoints.** `ApiClient` is GET-only, sends no auth, and calls `/v1/app/home-header`, `/v1/areas` and `/v1/notifications/unread-count`, which do not exist. 15 feature repositories are `NotConnected*` stubs. Local Shop keeps all its state in memory (`local_shop_controller.dart`). The app has no login or registration screen |

### 1.3 Target architecture for new modules (keeps the current architecture)

```
backend/src/
  routes/<module>.routes.js          # one router per module, mounted in routes/index.js
  validators/<module>.validators.js  # Zod strictObject per body/query/params
  controllers/<module>.controller.js # thin: read req.validated, call service, send envelope
  services/<module>/*.service.js     # business rules, transactions (FOR UPDATE), audit, notifications
  services/payments/*                # gateway adapter, webhook verifier, ledger/commission writer
  services/storage/*                 # upload adapter (Q8)
  services/notify/*                  # notifications table writer + push adapter (Q10)
```

- Do not restructure the existing auth, user, role or admin code. New modules sit beside it.
- Raw SQL with mysql2 stays the default until Q20 decides on Prisma. Never mix both inside one transaction.

### 1.4 API conventions for every new endpoint

| Topic | Rule |
|---|---|
| Prefix | `/api` (existing). Flutter's `/v1` must be reconciled (Q2). Never register both. |
| Namespaces | Public catalog: `/api/<resource>`. Signed-in user's own sub-resources: `/api/users/me/<resource>`. Customer transactions: `/api/<resource>`, owner-scoped. **Partner workspace:** `/api/<role>/...` (`/api/provider`, `/api/doctor`, `/api/advocate`, `/api/seller`, `/api/restaurant`, `/api/rider`, `/api/employer`) guarded by `requireRole`. Admin: `/api/admin/...` + `requirePermission` |
| Verbs | GET reads; POST creates **and** performs state transitions (`…/status`, `…/decision`, `…/cancel`), matching existing EX-24/EX-27; PATCH partial update; PUT full replacement of a set (availability, hours, inventory); DELETE removes |
| Identifiers | Users and partners: `publicId` (UUID). Transactions: existing unique codes (`booking_code`, `order_code`, `ride_code`, `appointment_code`, `payment_code`, `task_code`, `settlement_code`). Public catalog rows (services, products, restaurants, jobs, listings) may expose the numeric `id`, **always with an ownership check on writes** |
| Envelope | `{success:true, message, data}` / `{success:false, message, code, details?}` |
| Lists | `?page=1&pageSize=20` (max 100) → `data: {items, pagination:{page,pageSize,total}}`. Sort is a whitelisted enum, never raw column names |
| Money | DECIMAL serialized as a **string** (`"250.00"`) with `currency`. **The server computes every total**; client prices are ignored |
| Time | ISO-8601 UTC in and out; slots are computed in `Asia/Kolkata` and returned as UTC |
| Geo | `lat` (−90..90), `lng` (−180..180), `radiusKm` (0.5..50, default 10). Bounding-box prefilter on indexed lat/lng, then Haversine (schema note in schema.sql:1056) |
| Language | Honour `Accept-Language` (`bn`, `en`, `hi`; Flutter sends it) for admin-managed content |
| Idempotency | `Idempotency-Key` header required on POST /api/orders, /api/food-orders, /api/rides, /api/payments, wallet and refund writes. Stored in the existing `idempotency_key` columns where present |
| Admin writes | Every admin state change writes `admin_audit_logs` in the **same transaction** (existing pattern in roleRequests.service.js) |
| Permissions | `requirePermission` today means **ALL** of the listed keys. The admin navigation uses **ANY** semantics. Add `requireAnyPermission` before endpoints such as E-41 |

---

## 2. Feature Inventory

Status per module: ✅ present · 🟡 partial · ❌ absent. "Contract" counts the Flutter repository methods waiting for a backend.

| # | Module (PDF) | PDF | App UI | App contract (NotConnected) | DB schema | Backend API | Admin UI |
|---|---|---|---|---|---|---|---|
| 0 | Identity, profile, multi-role | ✅ | 🟡 profile and partner registration screens; **no login screen** | profile_repository (6 methods) | ✅ users, user_profiles, user_roles, user_addresses, user_devices, auth_sessions; ❌ emergency contacts | ✅ 13 app endpoints (not integrated) | ✅ users, role requests |
| 1 | Local Services | ✅ | ✅ home, provider list/profile, booking, my requests | local_services_repositories (7 + ServiceInfo) | ✅ categories, provider_*, service_listings, service_bookings, service_quotes, service_time_logs; ❌ provider availability | ❌ | ❌ (`available:false`) |
| 2 | Ride Booking | ✅ | ✅ customer + rider registration, verification, dashboard, requests, earnings | ride_repositories (14) | 🟡 rides, ride_tracking, rider_*; ❌ fare rules, ride offers | ❌ (only RIDER role request) | 🟡 role requests only |
| 3 | Food Delivery | ✅ | ✅ customer, restaurant owner, delivery partner | food_repositories (21) | 🟡 restaurants, food_*, delivery_tasks; ❌ delivery-partner role (Q4) | ❌ | ❌ |
| 4 | Doctor Directory | ✅ | ✅ search, profile, booking, appointments | doctor_repositories (8) | 🟡 doctor_profiles, availability, appointments; ❌ location, clinics, documents | ❌ (only DOCTOR role request) | 🟡 role requests only |
| 5 | Local Shop | ✅ | ✅ shops, products, cart, payment, tracking, owner screens (**in-memory**) | none (no repository) | ❌ no shop entity (Q5) | ❌ | ❌ |
| 6 | Online Shopping | ✅ | ✅ catalog, cart, wishlist, checkout, seller screens | shopping_repositories (17) | 🟡 products, carts, orders, seller_profiles; ❌ wishlist, per-seller order status | ❌ (only SELLER role request) | 🟡 role requests only |
| 7 | Buy & Sell | ✅ | ✅ listings, detail, sell item | listing_repository (3) | ❌ no classifieds table (`advertisements` is banner ads) | ❌ | ❌ |
| 8 | Emergency Help | ✅ | ✅ SOS, ambulance, facilities, blood | emergency_repositories (5) | ❌ none | ❌ | ❌ |
| 9 | Local Jobs | ✅ | ✅ search, detail, apply, my applications, post job | job_listing / application / posting (5) | ✅ jobs, job_applications, saved_jobs, employer_profiles | ❌ (only role requests) | 🟡 role requests only |
| 10 | Legal Services | ✅ | ✅ lawyer search, profile, consultation | lawyer_repository (4) | 🟡 advocate_*; ❌ chat/audio/video modes, documents | ❌ (only ADVOCATE role request) | 🟡 role requests only |
| X | Chat | ✅ | ✅ chat screens | chat_repository (6) | 🟡 conversations, messages, reads; ❌ reports, blocks | ❌ | ❌ |
| X | Notifications | ✅ | ✅ unread badge | notification_repository (calls `/v1/...`) | ✅ notifications, user_devices | ❌ | ❌ |
| X | Payments, wallet, commission | ✅ | ✅ payment screens per module | `walletBalance`, `verifyPayment`, `confirmPayment` | ✅ payments, payment_events, wallets, commissions, refunds, settlements, ledger_* | ❌ | ❌ (`available:false`) |
| X | Super Admin (RBAC, admins) | ✅ | n/a | n/a | ✅ admin_* tables; migration 002 role columns | 🟡 read-only RBAC catalog | ❌ (`available:false`) |
| X | Areas and home content | implied | ✅ area picker, home header | area_repository, home_header_repository (`/v1`) | ❌ | ❌ | ❌ |

**Summary:** the schema covers about 80% of the blueprint. The backend implements only the identity, role and approval layer. None of the 10 business modules has an API, and the mobile app is not connected to the backend at all.

---

## 3. Existing API Inventory

The full table (method, purpose, auth, permission, params, body, response, tables, route line, tests and integration per endpoint) is in **[EXISTING_API_INVENTORY.md](EXISTING_API_INVENTORY.md)**.

| Area | Endpoints | IDs | Tested | Admin UI | Mobile |
|---|---|---|---|---|---|
| Health | 2 | EX-01 – 02 | ✅ | ✅ | ❌ |
| App auth | 6 | EX-03 – 08 | ✅ | n/a | ❌ |
| App profile and roles | 7 | EX-09 – 15 | ✅ | n/a | ❌ |
| Admin | 14 | EX-16 – 29 | ✅ | 12 of 14 | n/a |
| **Total** | **29** | | **29** | **14** | **0** |

Verdict: **23 correct**, **6 partial** (EX-13, EX-15, EX-26, EX-27, EX-28, EX-29; see §5). No endpoint uses the wrong HTTP method or is a true duplicate. `/api/auth/me` and `/api/users/me` overlap by design (D1).

---

## 4. Missing APIs

245 endpoints in 13 groups. The checklist with priority and source per ID is in [MISSING_API_CHECKLIST.md](MISSING_API_CHECKLIST.md).

**How to read a spec.** Endpoints that share one resource are specified together:
- a header line gives module, user type, guard, tables and shared validation and business rules
- a table gives each endpoint's own method, path, request, response and errors
- one example request/response is given per family

**Defaults that apply to every endpoint unless stated:**
- `400 VALIDATION_ERROR` for a Zod failure
- `401 UNAUTHORIZED` / `401 TOKEN_EXPIRED` when unauthenticated
- `403 ACCOUNT_SUSPENDED`
- `403 ROLE_REQUIRED` (from `requireRole`) or `403 FORBIDDEN` (missing permission)
- `404 NOT_FOUND` when the resource is missing **or not owned by the caller**: never 403, to avoid leaking existence
- `409` on an invalid state transition
- `429 RATE_LIMITED`

### 4.A Auth

#### A-01 / A-02 · Password reset · P1
- **Module:** Auth · **User:** guest · **Auth:** none · **Limiter:** new `passwordResetLimiter` using the reserved env `RATE_LIMIT_PASSWORD_RESET_*`
- **Tables:** users (R/W `password_hash`), auth_sessions (W revoke all), **password_reset_tokens (NEW, §6)**
- **Validation:** `email` trimmed, lower-cased, ≤191 chars. `token` 43-char base64url. `newPassword` uses the same policy as `registerBody`
- **Business logic:**
  - forgot-password always returns 200, so it cannot be used to discover accounts; DELETED and SUSPENDED users are skipped silently
  - each new request invalidates earlier tokens; tokens are 32 random bytes stored as a SHA-256 hash, live 30 minutes and are single-use
  - a successful reset updates `password_hash`, **revokes every session** (as EX-11 does) and sends a confirmation e-mail
- **Prerequisite:** an e-mail sender service (none exists yet; Q8 / §7)

| ID | Method · Path | Request | Response | Errors |
|---|---|---|---|---|
| A-01 | `POST /api/auth/forgot-password` | `{ "email": "priya@example.com" }` | 200 `{success:true, message:"If an account exists, a reset link has been sent.", data:null}` | 400, 429 |
| A-02 | `POST /api/auth/reset-password` | `{ "token": "q3V…", "newPassword": "N3w-Secret!" }` | 200 `{success:true, message:"Password updated. Please sign in again.", data:null}` | 400 `RESET_TOKEN_INVALID` (unknown, used or expired), 429 |

#### A-03 / A-04 · E-mail verification · P2
- **User:** signed-in user (request), guest via link (confirm) · **Tables:** users (`email_verified_at`), user_verifications (`verification_type='EMAIL'`; needs a `token_hash` column, §6)
- **Logic:** request → 202 and send a link (rate-limited, max 5 a day). Confirm → set `email_verified_at` and mark the verification row APPROVED. Re-verification is required after an e-mail change (EX-10 does not allow e-mail changes today).

| ID | Method · Path | Request | Response | Errors |
|---|---|---|---|---|
| A-03 | `POST /api/auth/email-verification/request` | none (Bearer) | 202 `data:null` | 409 `EMAIL_ALREADY_VERIFIED`, 429 |
| A-04 | `POST /api/auth/email-verification/confirm` | `{ "token": "…" }` | 200 `data:{ emailVerifiedAt }` | 400 `VERIFICATION_TOKEN_INVALID` |

#### A-05 / A-06 · Mobile OTP · P3 · **Blocked by Q1**
The PDF specifies "Mobile OTP"; the implementation and the brief specify email + password. Do not build until Q1 is answered. If approved:
- OTP is an **additional** factor for phone verification (`users.phone_verified_at`) or login. It must not replace the account model.
- 6 digits, 5-minute TTL, max 5 attempts, stored hashed, using the reserved `RATE_LIMIT_OTP_*` limiters. Needs an SMS provider and a `user_otps` table.

| ID | Method · Path | Request | Response |
|---|---|---|---|
| A-05 | `POST /api/auth/otp/request` | `{ "phone": "+919800000000", "purpose": "VERIFY_PHONE" }` | 202 |
| A-06 | `POST /api/auth/otp/verify` | `{ "phone": "…", "code": "123456", "purpose": "VERIFY_PHONE" }` | 200 `{ phoneVerifiedAt }` |

### 4.B Customer

#### B-01 – B-04 · Saved addresses · P0 (B-03 P2)
- **Module:** Customer · **User:** any signed-in user · **Guard:** `authenticateUser`, owner-scoped (`WHERE user_id = req.user.id`)
- **Tables:** user_addresses (exists)
- **Validation:**
  - `label` ≤50; `recipientName` ≤150; `phone` E.164 ≤20; `addressLine1` 1–255; `addressLine2` ≤255; `landmark` ≤150
  - `city` and `state` 1–100; `district` ≤100; `postalCode` `^\d{6}$`; `countryCode` default `IN`
  - `latitude` / `longitude` optional, as §1.4; `isDefault` boolean
- **Logic:**
  - max 20 addresses per user
  - setting `isDefault=true` clears the other defaults in the same transaction
  - deleting the default address promotes the newest remaining one
  - bookings and orders store `address_snapshot` JSON, so deleting an address never breaks history (FKs are `ON DELETE SET NULL`)

| ID | Method · Path | Request | Response | Errors |
|---|---|---|---|---|
| B-01 | `GET /api/users/me/addresses` | none | 200 `data:{ items:[Address] }` (≤20, unpaginated) | none |
| B-02 | `POST /api/users/me/addresses` | `{ "label":"Home", "addressLine1":"12 Station Rd", "city":"Bankura", "state":"West Bengal", "postalCode":"722101", "latitude":23.2324, "longitude":87.0716, "isDefault":true }` | 201 `data:{ address:{ id, label, …, isDefault:true, createdAt } }` | 409 `ADDRESS_LIMIT_REACHED` |
| B-03 | `PATCH /api/users/me/addresses/:addressId` | any subset of the B-02 fields | 200 `data:{ address }` | 404 |
| B-04 | `DELETE /api/users/me/addresses/:addressId` | none | 200 `data:null` | 404 |

#### B-05 – B-07 · Emergency contacts · P2
- **Source:** Flutter `CustomerProfileRepository.addEmergencyContact/deleteEmergencyContact`. Also used by SOS (E-31).
- **Tables:** **user_emergency_contacts (NEW)**: `id, user_id, name, phone, relation, created_at`
- **Validation:** `name` 1–150, `phone` E.164, `relation` ≤40. Max 5 per user.

| ID | Method · Path | Request | Response | Errors |
|---|---|---|---|---|
| B-05 | `GET /api/users/me/emergency-contacts` | none | 200 `data:{ items }` | none |
| B-06 | `POST /api/users/me/emergency-contacts` | `{ "name":"Rahul Das", "phone":"+919800000001", "relation":"Brother" }` | 201 `data:{ contact }` | 409 `CONTACT_LIMIT_REACHED` |
| B-07 | `DELETE /api/users/me/emergency-contacts/:contactId` | none | 200 | 404 |

#### B-08 / B-09 · Push device registration · P1
- **Tables:** user_devices (exists; `device_token` is globally unique)
- **Logic:** upsert by token. If the token belongs to another user, move it to the caller (same physical device, new login). Update `last_seen_at`. EX-06 / EX-07 (logout) should also delete the session's device; that is a small extension of existing code, made at implementation time.
- **Validation:** `deviceToken` 1–512, `deviceType` ∈ `ANDROID|IOS|WEB`

| ID | Method · Path | Request | Response |
|---|---|---|---|
| B-08 | `POST /api/users/me/devices` | `{ "deviceToken":"fcm:…", "deviceType":"ANDROID" }` | 200 `data:{ device:{ id, deviceType, lastSeenAt } }` |
| B-09 | `DELETE /api/users/me/devices/:deviceId` | none | 200 / 404 |

### 4.C Role Profile (self-service)

#### C-01 · `PATCH /api/users/me/roles/:roleKey/profile` · P1
- **User:** a user who holds a profile for `roleKey`, in any status except SUSPENDED · **Guard:** `authenticateUser` (not `requireRole`, because PENDING applicants must be able to edit)
- **Tables:** the profile table from `rolePolicy.PROFILE_ROLES[roleKey]`; `user_role_profiles` for dynamic roles (Q3)
- **Validation:** reuse `validators/roleProfile.validators.js` (same field rules as EX-13), partial
- **Logic:**
  - PENDING: update in place
  - REJECTED: update and move back to PENDING. This is the same as resubmitting through EX-13; document both and keep one service function.
  - APPROVED: only non-verified fields can change directly (e.g. `bio`, `clinicName`, `consultationFee`). Verified fields (`registrationNo`, `barRegistrationNo`, `vehicleNumber`, `businessName`, `companyName`) return `409 FIELD_REQUIRES_REVERIFICATION`, pending Q13 on re-review.
  - SUSPENDED → `403 ROLE_SUSPENDED`
- **Example:** `PATCH /api/users/me/roles/DOCTOR/profile` `{ "clinicName":"Sebika Clinic", "consultationFee":"300.00" }` → 200 `data:{ roleKey:"DOCTOR", status:"APPROVED", profile:{…} }`
- **Errors:** 404 `ROLE_PROFILE_NOT_FOUND`, 409 `DUPLICATE_REGISTRATION_NO`, 409 `FIELD_REQUIRES_REVERIFICATION`, 403 `ROLE_SUSPENDED`

#### C-02 – C-04 · Verification documents · P0 (C-04 P2)
- **Source:** the PDF partner flow (register → upload documents → admin verifies); Flutter rider and seller verification screens; `provider_documents` and `rider_documents` exist but are unused
- **Tables:** **user_role_documents (NEW, recommended generic; §6, Q13)**: `id, user_id, role_id, document_type, storage_key, mime_type, size_bytes, status PENDING|APPROVED|REJECTED, review_note, reviewed_by (admin_users.id), reviewed_at, created_at`
- **Flow:** upload the file with M-01 (returns an `uploadId`), then attach it with C-03
- **Validation:**
  - `documentType` must be in the per-role allow-list:

    | Role | Allowed document types |
    |---|---|
    | RIDER | DRIVING_LICENCE, VEHICLE_RC, INSURANCE, ID_PROOF, PHOTO |
    | DOCTOR | MEDICAL_REGISTRATION, DEGREE, ID_PROOF |
    | ADVOCATE | BAR_COUNCIL_ID, ID_PROOF |
    | SELLER | GSTIN, TRADE_LICENCE, ID_PROOF |
    | SERVICE_PROVIDER | ID_PROOF, SKILL_CERTIFICATE |
    | EMPLOYER | COMPANY_REGISTRATION, ID_PROOF |

    (the exact lists are confirmed in Q13)
  - `uploadId` must be owned by the caller and unattached
  - max 10 documents per role
- **Logic:**
  - documents can be added or deleted only while the role is PENDING or REJECTED; adding one to a REJECTED role does not resubmit it (C-01 or EX-13 does that)
  - the response **never** contains a public file URL; admins use D-02

| ID | Method · Path | Request | Response | Errors |
|---|---|---|---|---|
| C-02 | `GET /api/users/me/roles/:roleKey/documents` | none | 200 `data:{ items:[{ id, documentType, status, reviewNote, createdAt }] }` | 404 `ROLE_PROFILE_NOT_FOUND` |
| C-03 | `POST /api/users/me/roles/:roleKey/documents` | `{ "documentType":"DRIVING_LICENCE", "uploadId":"upl_7f…" }` | 201 `data:{ document }` | 409 `ROLE_NOT_EDITABLE`, 409 `DOCUMENT_LIMIT_REACHED`, 400 `UPLOAD_INVALID` |
| C-04 | `DELETE /api/users/me/roles/:roleKey/documents/:documentId` | none | 200 | 409 `ROLE_NOT_EDITABLE`, 404 |

### 4.D Role Approval (admin)

#### D-01 · `POST /api/admin/role-requests/:userPublicId/:roleKey/documents/:documentId/decision` · P0
- **Admin permission:** `roles.review` · **Tables:** user_role_documents, admin_audit_logs
- **Request:** `{ "decision":"REJECT", "note":"Licence photo is blurred" }`. `decision` ∈ `APPROVE|REJECT`; `note` is required for REJECT (3–500 chars)
- **Response:** 200 `data:{ document:{ id, status:"REJECTED", reviewNote, reviewedAt } }`
- **Logic:**
  - only while the role request is PENDING
  - audit action `ROLE_DOCUMENT_APPROVED` / `ROLE_DOCUMENT_REJECTED`
  - EX-27 APPROVE should then **require** every mandatory document type to be APPROVED (`409 DOCUMENTS_INCOMPLETE`). That is a behaviour change to existing code, flagged as PA-04 and to be approved separately.
  - also extend EX-26 (detail) to list the documents (PA-03); no new list endpoint is needed
- **Errors:** 404, 409 `ROLE_NOT_PENDING`

#### D-02 · `GET /api/admin/role-documents/:documentId/file` · P0
- **Admin permission:** `roles.review` · **Response:** 302 to a signed URL that expires in 60 s, or a streamed file with `Content-Disposition: inline` and `Cache-Control: no-store`. Depends on Q8.
- **Logic:** KYC files are stored privately and are never public. Each view writes `ROLE_DOCUMENT_VIEWED` to the audit log.

### 4.E Service: Local Services, Doctors, Legal, Emergency

#### E-01 – E-05 · Local services discovery (public) · P1
- **User:** guest or customer · **Auth:** none · **Tables:** service_listings, service_listing_images, categories, provider_profiles, users (name, avatar), service_areas, reviews; **provider_availability (NEW)** for E-04
- **Visibility:** only `service_listings.status='PUBLISHED'`, whose provider has `verification_status='APPROVED'` and whose user is `ACTIVE`
- **E-01 query:**

  | Parameter | Rule |
  |---|---|
  | `q` | ≤100 chars |
  | `categoryId` | category of type SERVICE |
  | `serviceType` | `LOCAL` (default) or `LEGAL` |
  | `lat`, `lng`, `radiusKm` | geo search, §1.4 |
  | `pricingModel` | pricing-model filter |
  | `minPrice`, `maxPrice` | price range |
  | `sort` | `RELEVANCE`, `DISTANCE`, `RATING`, `PRICE_ASC` or `PRICE_DESC` |
  | `page`, `pageSize` | pagination |

  A listing matches a location when the point is within `service_radius_km` of the listing or inside one of the provider's `service_areas`.
- **E-04 logic:** time windows are the provider's weekly availability for `date`, minus slots already held by REQUESTED, ACCEPTED or IN_PROGRESS bookings. `date` must be today to today+30.

| ID | Method · Path | Request | Response | Errors |
|---|---|---|---|---|
| E-01 | `GET /api/services` | `?categoryId=12&lat=23.23&lng=87.07&radiusKm=10&sort=DISTANCE&page=1&pageSize=20` | 200 `{items:[{ id, title, pricingModel, basePrice:"350.00", currency, distanceKm:2.4, coverImageUrl, provider:{ publicId, fullName, avatarUrl, averageRating:"4.60", ratingCount:38 }, category:{ id, name } }], pagination}` | none |
| E-02 | `GET /api/services/:serviceId` | none | 200 `{ service:{ …, description, images[], serviceRadiusKm, provider:{…} } }` | 404 |
| E-03 | `GET /api/providers/:providerPublicId` | none | 200 `{ provider:{ publicId, fullName, avatarUrl, headline, bio, experienceYears, averageRating, ratingCount, services:[…], serviceAreas:[{label, city}] } }` | 404 |
| E-04 | `GET /api/providers/:providerPublicId/time-windows` | `?date=2026-12-15` | 200 `{ date, windows:[{ start:"2026-12-15T04:30:00Z", end:"…" }] }` | 404, 400 `DATE_OUT_OF_RANGE` |
| E-05 | `GET /api/providers/:providerPublicId/reviews` | `?page&pageSize` | 200 `{ items:[{ rating, comment, reviewer:{ fullName }, createdAt }], pagination, summary:{ average, count } }` | 404 |

#### E-06 – E-15 · Provider workspace · P1 (E-09 – E-13 P2)
- **User:** approved SERVICE_PROVIDER · **Guard:** `authenticateUser` + `requireRole('SERVICE_PROVIDER')`; every query is scoped to `provider_profiles.user_id = req.user.id`
- **Tables:** service_listings, service_listing_images, service_areas, categories, **provider_availability (NEW)**
- **Validation (E-07 / E-08):**

  | Field | Rule |
  |---|---|
  | `categoryId` | active category of type SERVICE |
  | `serviceType` | LOCAL or LEGAL (LEGAL only if the user also holds ADVOCATE, Q15) |
  | `title` | 5–180 |
  | `description` | 20–5000 |
  | `pricingModel` | pricing-model enum |
  | `basePrice` | required unless `pricingModel` is QUOTE or FREE; ≥0 |
  | `latitude`, `longitude` | geo, §1.4 |
  | `serviceRadiusKm` | 0.5–100 |

  `slug` is generated by the server.
- **Logic:**
  - create → `PENDING_APPROVAL`
  - editing a PUBLISHED listing's title, description, category or price sends it back to `PENDING_APPROVAL`
  - E-09 transitions:

    | Change | From |
    |---|---|
    | PAUSE | PUBLISHED |
    | RESUME | PAUSED → PUBLISHED |
    | ARCHIVE | any state |
    | SUBMIT | DRAFT or REJECTED → PENDING_APPROVAL |

  - max 8 images per listing
  - availability (E-15) is a full weekly replacement: `[{ weekday 0–6, startTime "09:00", endTime "18:00", slotMinutes 30–240 }]`, with no overlaps on a weekday

| ID | Method · Path | Request | Response |
|---|---|---|---|
| E-06 | `GET /api/provider/services` | `?status&page&pageSize` | 200 list including `approvalNote` |
| E-07 | `POST /api/provider/services` | `{ "categoryId":12, "serviceType":"LOCAL", "title":"AC repair and gas refill", "description":"…", "pricingModel":"FIXED", "basePrice":"499.00", "latitude":23.23, "longitude":87.07, "serviceRadiusKm":8 }` | 201 `{ service:{ id, status:"PENDING_APPROVAL" } }` |
| E-08 | `PATCH /api/provider/services/:serviceId` | partial E-07 | 200 `{ service }` · 409 `SERVICE_ARCHIVED` |
| E-09 | `POST /api/provider/services/:serviceId/status` | `{ "action":"PAUSE" }` | 200 · 409 `INVALID_TRANSITION` |
| E-10 | `POST /api/provider/services/:serviceId/images` | `{ "uploadId":"upl_…", "sortOrder":0 }` | 201 `{ image }` · 409 `IMAGE_LIMIT_REACHED` |
| E-11 | `DELETE /api/provider/services/:serviceId/images/:imageId` | none | 200 |
| E-12 | `GET /api/provider/service-areas` | none | 200 `{ items }` |
| E-13 | `PUT /api/provider/service-areas` | `{ "areas":[{ "label":"Bankura town", "city":"Bankura", "postalCode":"722101", "latitude":23.23, "longitude":87.07, "radiusKm":5 }] }` (max 10) | 200 `{ items }` |
| E-14 | `GET /api/provider/availability` | none | 200 `{ items }` |
| E-15 | `PUT /api/provider/availability` | `{ "slots":[{ "weekday":1, "startTime":"09:00", "endTime":"18:00", "slotMinutes":60 }] }` | 200 · 400 `AVAILABILITY_OVERLAP` |

#### E-16 – E-18 · Admin service-listing approval · P1
- **Permission:** `services.approve` · **Tables:** service_listings (`status`, `approval_note`, `approved_by`, `approved_at`), admin_audit_logs, notifications
- **Logic:**
  - APPROVE: PENDING_APPROVAL → PUBLISHED
  - REJECT: PENDING_APPROVAL → REJECTED; `note` is required
  - UNPUBLISH: PUBLISHED → PAUSED; `note` is required
  - each decision notifies the provider (I-group writer) and writes an audit log entry
- **Schema conflict to fix:** `service_listings.approved_by` references `users(id)` (schema.sql:173), while `ad_approvals` and `admin_audit_logs` use `admin_users`. Store `req.admin.userId` here, consistent with the FK.

| ID | Method · Path | Request | Response |
|---|---|---|---|
| E-16 | `GET /api/admin/services` | `?status=PENDING_APPROVAL&categoryId&q&page&pageSize` | 200 list with provider and category |
| E-17 | `GET /api/admin/services/:serviceId` | none | 200 `{ service, provider, images, history }` |
| E-18 | `POST /api/admin/services/:serviceId/decision` | `{ "decision":"REJECT", "note":"Price missing" }` | 200 `{ service:{ id, status:"REJECTED" } }` · 409 `INVALID_TRANSITION` |

#### E-19 – E-25 · Doctor directory and doctor workspace · P1 (E-21 P2, E-23 P3)
- **Tables:** doctor_profiles, doctor_availability, doctor_appointments, users, reviews (target_user_id = the doctor's user)
- **Gaps:** doctor_profiles has **no address, city, coordinates, experience, languages or rating** columns. The Flutter `Doctor` model shows them. The §6 columns are needed before E-19 can filter by location.
- **E-19 query:** `q, specialization, city, lat, lng, radiusKm, consultMode (IN_PERSON|ONLINE), maxFee, sort (RELEVANCE|DISTANCE|FEE_ASC|RATING), page, pageSize`. Only APPROVED doctors with ACTIVE users are listed.
- **E-22 logic:** slots come from doctor_availability for the weekday, split into `slot_minutes` steps. Remove slots that have a non-cancelled appointment, and past slots. `mode` filters by the consultation type the doctor offers (Q15).
- **E-23:** blocked. No clinics entity exists, so either derive clinics from the doctor address columns or add a `clinics` table (Q-list).
- **E-24 / E-25:** same shape as E-14 / E-15, on doctor_availability.

| ID | Method · Path | Request | Response |
|---|---|---|---|
| E-19 | `GET /api/doctors` | `?specialization=Cardiology&city=Bankura&page=1&pageSize=20` | 200 `{ items:[{ publicId, fullName, avatarUrl, specialization, qualification, clinicName, consultationFee:"400.00", averageRating, distanceKm }], pagination }` |
| E-20 | `GET /api/doctors/:doctorPublicId` | none | 200 `{ doctor:{ …, registrationNoMasked:"WB-****21", availabilitySummary } }`. **Never expose the full registration number.** |
| E-21 | `GET /api/doctors/:doctorPublicId/reviews` | `?page&pageSize` | 200 list + summary |
| E-22 | `GET /api/doctors/:doctorPublicId/slots` | `?date=2026-12-15&mode=IN_PERSON` | 200 `{ date, slots:["2026-12-15T04:30:00Z", …] }` |
| E-23 | `GET /api/doctors/nearby-clinics` | `?lat&lng&radiusKm` | 200 `{ items:[{ name, address, distanceKm, doctorsCount }] }` |
| E-24 | `GET /api/doctor/availability` | `R:DOCTOR` | 200 `{ items }` |
| E-25 | `PUT /api/doctor/availability` | `R:DOCTOR` `{ "slots":[…] }` | 200 · 400 `AVAILABILITY_OVERLAP` |

#### E-26 – E-30 · Advocate directory and advocate workspace · P1
The same rules as E-19 – E-25, on advocate_profiles, advocate_availability and advocate_appointments.
- **E-26 query:** `q, practiceArea, courtName, city, maxFee, sort, page, pageSize`
- **Mask** `barRegistrationNo` in public responses
- The Flutter `ConsultMode` offers chat, audio and video, but the DB enum is `IN_PERSON|ONLINE` (Q15)

| ID | Method · Path | Response |
|---|---|---|
| E-26 | `GET /api/advocates` | paginated `{ publicId, fullName, practiceArea, courtName, consultationFee, averageRating }` |
| E-27 | `GET /api/advocates/:advocatePublicId` | `{ advocate }` |
| E-28 | `GET /api/advocates/:advocatePublicId/slots?date=` | `{ date, slots }` |
| E-29 | `GET /api/advocate/availability` (`R:ADVOCATE`) | `{ items }` |
| E-30 | `PUT /api/advocate/availability` (`R:ADVOCATE`) | `{ items }` |

#### E-31 – E-40 · Emergency Help · P2 · **Blocked by Q9 (who responds)**
- **Source:** Flutter `EmergencyRepository` (`sendSos`, `facilities`, `requestAmbulance`, `donors`, `requestBlood`) and the PDF Emergency module. **There are no tables** (§6: emergency_sos_alerts, emergency_facilities, ambulance_requests, blood_donors, blood_requests).
- **Safety requirement:** the app must always offer a direct dial to 112, 108 and 102 without the backend. The API **records and relays**; it is not the primary emergency channel.
- **Logic:**
  - **E-31 (SOS):** store the alert with location, then fan out notifications (SMS/push) to the user's emergency contacts (B-05) and the admin queue
  - **E-31 rate limit:** at most 3 a minute per user. Throttle duplicates, **never** hard-block: return 202 with the same alert.
  - **E-34 (donors):** return only users who opted in as donors, with masked phone numbers and contact through the app
  - **E-35 (blood requests):** notify matching donors in the area
- **Permission:** new `emergency.manage` (seed, NE-04)

| ID | Method · Path | Request | Response |
|---|---|---|---|
| E-31 | `POST /api/emergency/sos` | `{ "latitude":23.23, "longitude":87.07, "note":"Accident near bus stand" }` | 202 `{ alert:{ id, status:"OPEN", notifiedContacts:2 } }` |
| E-32 | `GET /api/emergency/facilities` | `?type=HOSPITAL\|AMBULANCE\|BLOOD_BANK\|POLICE\|FIRE&lat&lng&radiusKm&page&pageSize` | paginated `{ name, type, phone, address, distanceKm, is24x7 }` |
| E-33 | `POST /api/emergency/ambulance-requests` | `{ "ambulanceType":"BASIC", "pickup":{ "latitude":…, "longitude":…, "address":"…" }, "patientNote":"…" }` | 201 `{ request:{ id, status:"REQUESTED" } }` |
| E-34 | `GET /api/emergency/blood-donors` | `?bloodGroup=O_POS&areaId=…` | `{ items:[{ donorId, firstName, area, lastDonatedAt }] }` (no raw phone numbers) |
| E-35 | `POST /api/emergency/blood-requests` | `{ "bloodGroup":"O_POS", "units":2, "hospitalName":"…", "neededBy":"…", "contactPhone":"+91…" }` | 201 `{ request }` |
| E-36 | `GET /api/admin/emergency/sos-alerts` | `?status=OPEN&page` | paginated alerts |
| E-37 | `POST /api/admin/emergency/sos-alerts/:alertId/status` | `{ "status":"ACKNOWLEDGED\|RESOLVED\|FALSE_ALARM", "note":"…" }` | 200, audited |
| E-38 – E-40 | `GET` / `POST` / `PATCH /api/admin/emergency/facilities[/:facilityId]` | facility CRUD (`name, type, phone, address, city, latitude, longitude, is24x7, isActive`) | 200 / 201, audited |

#### E-41 · `GET /api/admin/appointments` · P2
- **Permission:** `doctors.manage` for `type=DOCTOR`, `advocates.manage` for `type=ADVOCATE` (checked per request, after validating `type`)
- **Query:** `type (required), status, from, to, q, page, pageSize`
- **Response:** paginated `{ appointmentCode, type, professional:{ publicId, fullName }, client:{ publicId, fullName }, appointmentAt, fee, status }`
- **Note:** for the admin "Doctors" and "Advocates" pages, **reuse EX-25** with `roleKey=DOCTOR` or `ADVOCATE`. Do not add duplicate professional-list endpoints.

### 4.F Booking: service bookings, appointments, rides, deliveries

#### F-01 – F-09 · Service bookings · P1 (F-05, F-08 P2, F-09 P3)
- **Tables:** service_bookings, service_quotes, service_time_logs, service_listings, user_addresses, notifications, payments (when paid online)
- **State machine** (`service_bookings.status`):

  | Status | Next status | Changed by |
  |---|---|---|
  | REQUESTED | ACCEPTED or REJECTED | provider |
  | REQUESTED | CANCELLED | customer |
  | ACCEPTED | IN_PROGRESS | provider |
  | ACCEPTED | CANCELLED | customer, before `scheduled_at − 2h` (Q7 cancellation policy) |
  | IN_PROGRESS | COMPLETED | provider |
  | COMPLETED | DISPUTED | customer, within 72 h |

- **F-01 validation:**

  | Field | Rule |
  |---|---|
  | `serviceId` | PUBLISHED listing whose provider is APPROVED |
  | `scheduledAt` | future, ≤30 days ahead, inside an E-04 window |
  | `addressId` | owned by the caller, **or** an inline `address` object |
  | `customerNote` | ≤1000 |

  The customer cannot book their own listing (`409 CANNOT_BOOK_OWN_SERVICE`).
- **F-01 logic:**
  - one transaction: lock the provider's slot (`SELECT … FOR UPDATE` on overlapping bookings), then insert
  - `booking_code` is `SB` + yyMMdd + 6 base32 characters
  - copy `pricing_model` from the listing; `quoted_amount` = `base_price` for FIXED
  - `address_snapshot` is a frozen copy of the address
  - notify the provider
- **Quotes (F-05 / F-08):** for QUOTE pricing, the provider posts an amount; the customer then ACCEPTs (sets `quoted_amount`, keeps the status) or REJECTs.
- **Time logs (F-09):** for HOURLY pricing. The provider sends `start` or `stop`; `stop` computes `total_minutes` and `amount`, and the customer approves before payment.
- **Commission and earnings:** written on COMPLETED + PAID (H-group), using `commission_rules.service_key='SERVICE_BOOKING'`.

| ID | Method · Path | Request | Response | Errors |
|---|---|---|---|---|
| F-01 | `POST /api/service-bookings` | `{ "serviceId":42, "scheduledAt":"2026-12-15T04:30:00Z", "addressId":7, "customerNote":"Gate code 1234" }` | 201 `{ booking:{ bookingCode:"SB261215K3J9QZ", status:"REQUESTED", pricingModel:"FIXED", quotedAmount:"499.00", scheduledAt, service:{ id, title }, provider:{ publicId, fullName } } }` | 409 `SLOT_UNAVAILABLE`, 409 `CANNOT_BOOK_OWN_SERVICE`, 404 |
| F-02 | `GET /api/service-bookings` | `?status&page&pageSize` (caller = customer) | paginated bookings | none |
| F-03 | `GET /api/service-bookings/:bookingCode` | none | `{ booking, quotes[], timeLogs[], payment }` | 404 (not a participant) |
| F-04 | `POST /api/service-bookings/:bookingCode/cancel` | `{ "reason":"Plans changed" }` | 200 `{ booking:{ status:"CANCELLED" } }` | 409 `INVALID_TRANSITION`, 409 `CANCELLATION_WINDOW_CLOSED` |
| F-05 | `POST /api/service-bookings/:bookingCode/quotes/:quoteId/decision` | `{ "decision":"ACCEPT" }` | 200 `{ quote, booking }` | 409 `QUOTE_EXPIRED` |
| F-06 | `GET /api/provider/bookings` | `R:SERVICE_PROVIDER` `?status&from&to&page` | paginated | none |
| F-07 | `POST /api/provider/bookings/:bookingCode/status` | `{ "status":"ACCEPTED" }` or `{ "status":"REJECTED", "reason":"…" }`, or `IN_PROGRESS`, or `COMPLETED` with `finalAmount` | 200 `{ booking }` | 409 `INVALID_TRANSITION` |
| F-08 | `POST /api/provider/bookings/:bookingCode/quotes` | `{ "amount":"1200.00", "details":"…", "expiresAt":"…" }` | 201 `{ quote }` | 409 `NOT_QUOTE_BOOKING` |
| F-09 | `POST /api/provider/bookings/:bookingCode/time-logs` | `{ "action":"start" }` or `{ "action":"stop" }` | 200 `{ timeLog }` | 409 `TIMER_ALREADY_RUNNING` |

#### F-10 – F-20 · Doctor and advocate appointments · P1 (F-13, F-18 P2)
- **Tables:** doctor_appointments / advocate_appointments, *_availability, payments (Q7), notifications
- **State machine:**

  | Status | Next status | Changed by |
  |---|---|---|
  | PENDING | CONFIRMED | professional |
  | PENDING or CONFIRMED | CANCELLED | either party |
  | CONFIRMED | COMPLETED or NO_SHOW | professional, after `appointment_at` |

- **F-10 validation:**

  | Field | Rule |
  |---|---|
  | `doctorPublicId` | an APPROVED doctor |
  | `appointmentAt` | must be a slot returned by E-22 |
  | `consultationType` | IN_PERSON or ONLINE |
  | `patientNote` | ≤1000 |

  Patients cannot book themselves.
- **Logic:**
  - lock the slot `FOR UPDATE` on (`doctor_id`, `appointment_at`) where the status is not CANCELLED (schema note, schema.sql:1060)
  - `fee` is copied from `consultation_fee`
  - reschedule (F-13) = atomic cancel and re-book of the slot, allowed up to 2 h before the appointment
  - advocate requests (F-16) map Flutter `ConsultationRequest`; modes beyond IN_PERSON / ONLINE wait on Q15

| ID | Method · Path | Request / response (abridged) |
|---|---|---|
| F-10 | `POST /api/doctor-appointments` | `{ "doctorPublicId":"…", "appointmentAt":"2026-12-15T05:00:00Z", "consultationType":"IN_PERSON", "patientNote":"Chest pain for 2 days" }` → 201 `{ appointment:{ appointmentCode:"DA…", status:"PENDING", fee:"400.00" } }` · 409 `SLOT_UNAVAILABLE` |
| F-11 | `GET /api/doctor-appointments` | `?status&upcoming=true&page` → paginated |
| F-12 | `POST /api/doctor-appointments/:appointmentCode/cancel` | `{ "reason":"…" }` → 200 · 409 `INVALID_TRANSITION` |
| F-13 | `POST /api/doctor-appointments/:appointmentCode/reschedule` | `{ "appointmentAt":"…" }` → 200 · 409 `SLOT_UNAVAILABLE`, 409 `RESCHEDULE_WINDOW_CLOSED` |
| F-14 | `GET /api/doctor/appointments` | `R:DOCTOR` `?date&status&page` → paginated with the patient's name and note |
| F-15 | `POST /api/doctor/appointments/:appointmentCode/status` | `R:DOCTOR` `{ "status":"CONFIRMED\|COMPLETED\|NO_SHOW\|CANCELLED", "reason"? }` → 200 |
| F-16 | `POST /api/advocate-appointments` | `{ "advocatePublicId", "appointmentAt", "consultationType", "clientNote" }` → 201 |
| F-17 | `GET /api/advocate-appointments` | paginated |
| F-18 | `POST /api/advocate-appointments/:appointmentCode/cancel` | 200 |
| F-19 | `GET /api/advocate/appointments` | `R:ADVOCATE` paginated |
| F-20 | `POST /api/advocate/appointments/:appointmentCode/status` | `R:ADVOCATE` same as F-15 |

#### F-21 – F-33 · Rides · P1 (F-26, F-28, F-33 P2)
- **Tables:** rides, ride_tracking, rider_profiles, rider_availability, payments; **ride_fare_rules (NEW)**, **ride_offers (NEW)**, plus new rides columns `vehicle_type, payment_method, distance_km, cancelled_by, cancel_reason, accepted_at` (§6)
- **State machine:**

  | Status | Next status | Changed by |
  |---|---|---|
  | REQUESTED | ACCEPTED | rider (F-30) |
  | REQUESTED | CANCELLED | customer, or the system after 3 minutes with no rider |
  | ACCEPTED | ARRIVING | rider |
  | ARRIVING | IN_PROGRESS | rider; a 4-digit OTP shown to the customer is recommended, Q-list |
  | IN_PROGRESS | COMPLETED | rider |
  | ACCEPTED or ARRIVING | CANCELLED | either party, with a reason |

- **F-21 (estimate):** for each active vehicle type, fare = base + per_km × straight-line km × 1.3 road factor + per_min × estimated minutes, rounded to ₹1. Returns `estimateId`, valid 5 minutes and signed with an HMAC, so F-22 cannot use a fare the client tampered with.
- **F-22 (request):** needs `estimateId` and `vehicleType`; one active ride per customer (`409 ACTIVE_RIDE_EXISTS`). Insert the ride, then create `ride_offers` for up to 5 available APPROVED riders of that vehicle type within 5 km (`rider_availability.is_available` with a fresh `last_location_at` < 2 min) and push to them.
- **F-30 (accept):** a race-safe single winner: `UPDATE rides SET rider_id=?, status='ACCEPTED' WHERE id=? AND status='REQUESTED'`. Affected rows = 0 → `409 RIDE_ALREADY_TAKEN`. The other offers expire.
- **F-31 (reject):** sets the offer to REJECTED and offers the ride to the next rider.
- **F-27:** `{ "online":true, "latitude", "longitude" }`. Going online requires the RIDER role to be APPROVED and no SUSPENDED profile. Heartbeat every 30 s.
- **F-28 (tracking):** max 1 point every 3 s, only while ACCEPTED, ARRIVING or IN_PROGRESS. F-26 returns the latest point and the route for the participants only.
- **Real-time:** polling F-24 / F-26 works for the MVP; WebSocket or SSE is Q10.

| ID | Method · Path | Request / response (abridged) |
|---|---|---|
| F-21 | `POST /api/rides/estimate` | `{ "pickup":{ "latitude":23.23, "longitude":87.07, "address":"…" }, "destination":{…} }` → 200 `{ estimateId, distanceKm:"6.4", options:[{ vehicleType:"MOTORCYCLE", fare:"62.00", etaMinutes:4 }, { vehicleType:"CAR", fare:"148.00", etaMinutes:7 }] }` |
| F-22 | `POST /api/rides` | `Idempotency-Key` + `{ "estimateId":"est_…", "vehicleType":"MOTORCYCLE", "paymentMethod":"CASH\|ONLINE\|WALLET" }` → 201 `{ ride:{ rideCode:"RD…", status:"REQUESTED", estimatedFare:"62.00" } }` · 409 `ACTIVE_RIDE_EXISTS`, 410 `ESTIMATE_EXPIRED` |
| F-23 | `GET /api/rides` | paginated history |
| F-24 | `GET /api/rides/:rideCode` | `{ ride, rider:{ fullName, avatarUrl, vehicleType, vehicleNumber }, lastLocation }` |
| F-25 | `POST /api/rides/:rideCode/cancel` | `{ "reason":"…" }` → 200 · 409 `INVALID_TRANSITION` |
| F-26 | `GET /api/rides/:rideCode/tracking` | `?since=ISO` → `{ points:[{ latitude, longitude, recordedAt }] }` |
| F-27 | `PUT /api/rider/availability` | `R:RIDER` → 200 `{ online:true }` · 409 `RIDER_HAS_ACTIVE_RIDE` (when going offline) |
| F-28 | `POST /api/rider/rides/:rideCode/tracking` | `R:RIDER` `{ "latitude", "longitude", "speedKmh"?, "headingDegrees"? }` → 204 |
| F-29 | `GET /api/rider/ride-requests` | `R:RIDER` → `{ items:[{ rideCode, pickup, destination, distanceKm, fare, expiresAt }] }` |
| F-30 | `POST /api/rider/ride-requests/:rideCode/accept` | `R:RIDER` → 200 `{ ride }` · 409 `RIDE_ALREADY_TAKEN`, 410 `OFFER_EXPIRED` |
| F-31 | `POST /api/rider/ride-requests/:rideCode/reject` | `R:RIDER` → 204 |
| F-32 | `POST /api/rider/rides/:rideCode/status` | `R:RIDER` `{ "status":"ARRIVING\|IN_PROGRESS\|COMPLETED", "otp"? }` → 200. COMPLETED sets `final_fare` and triggers payment capture or cash settlement |
| F-33 | `GET /api/rider/rides` | `R:RIDER` paginated history |

#### F-34 – F-37 · Delivery tasks (food and shopping) · P1 · **Q4 decides the role**
- **Tables:** delivery_tasks (FK → rider_profiles, so the schema assumes **RIDER** delivers), food_orders, orders; **delivery_task_offers (NEW)**, or a generalised `ride_offers` (§6)
- **Conflict:** Flutter has a separate "delivery partner" registration (`registerDeliveryPartner`, `deliveryAccount`), but no DELIVERY_PARTNER role exists. The recommendation is to reuse the RIDER role with a capability flag, without creating a second account or role (Q4).
- **Logic:**
  - a task is created when the restaurant marks the order READY, or when the seller marks the order PACKING (for local delivery)
  - offer → accept works like F-30
  - status flow: ASSIGNED → PICKED_UP → DELIVERED (or FAILED with a reason)
  - status changes update the parent order's status (`PICKED_UP`, `DELIVERED`)
  - delivery earnings are recorded in provider_earnings (`source_type='DELIVERY_TASK'`)

| ID | Method · Path | Request / response |
|---|---|---|
| F-34 | `GET /api/rider/delivery-requests` | `{ items:[{ taskCode, taskType, pickup, drop, payout, expiresAt }] }` |
| F-35 | `POST /api/rider/delivery-requests/:taskCode/accept` | 200 `{ task }` · 409 `TASK_ALREADY_TAKEN` |
| F-36 | `POST /api/rider/delivery-requests/:taskCode/reject` | 204 |
| F-37 | `POST /api/rider/deliveries/:taskCode/status` | `{ "status":"PICKED_UP\|DELIVERED\|FAILED", "reason"? }` → 200 |

#### F-38 – F-40 · Admin oversight (read-only) · P2
| ID | Method · Path | Permission | Query |
|---|---|---|---|
| F-38 | `GET /api/admin/service-bookings` | `providers.manage` | `status, from, to, q (bookingCode / customer / provider), page` |
| F-39 | `GET /api/admin/rides` | `riders.manage` | `status, from, to, q, page` |
| F-40 | `GET /api/admin/delivery-tasks` | `riders.manage` | `status, taskType, from, to, page` |

### 4.G Marketplace

#### G-01 – G-14 · Online shopping (customer) · P1 (G-03, G-08 – G-10, G-14 P2)
- **Tables:** products, product_images, product_inventory, categories, seller_profiles, carts, cart_items, orders, order_items, payments, reviews; **wishlists (NEW)**
- **Visibility:** `products.status='ACTIVE'` and the seller is APPROVED
- **G-01 query:** `q, categoryId, sellerId, minPrice, maxPrice, inStock, sort (RELEVANCE|PRICE_ASC|PRICE_DESC|NEWEST|RATING), page, pageSize`
- **Cart:**
  - one cart per user (`carts.user_id` UNIQUE), max 50 lines
  - quantity 1–20 and ≤ available stock (`quantity − reserved_quantity`)
  - `unit_price_snapshot` is refreshed on every read; the response flags price changes
- **G-11 checkout:** one transaction, requires `Idempotency-Key`:
  1. Lock the inventory rows `FOR UPDATE` and re-check stock.
  2. Recompute every price on the server; take the delivery fee from config (Q7).
  3. Insert `orders` and `order_items` with name/SKU snapshots and an `address_snapshot`.
  4. Increase `reserved_quantity`, then clear the cart.
  5. Create a `payments` row (`purpose='SHOPPING_ORDER'`) when `paymentMethod=ONLINE`, and return the gateway order (H-01 shape).
  6. Release the reservation if payment fails or expires (job: 15 min).
- **G-14 cancel:** allowed while PLACED or CONFIRMED. Releases the reservation and creates a refund request if paid.
- **Multi-seller orders:** `orders.order_status` is one value, but one order can contain several sellers' items. This is a DB gap (§6: `order_items.fulfilment_status`, or split orders per seller, Q-list).

| ID | Method · Path | Request / response (abridged) | Errors |
|---|---|---|---|
| G-01 | `GET /api/products` | `?categoryId=5&sort=PRICE_ASC&page=1` → paginated `{ id, name, price:"299.00", compareAtPrice, currency, coverImageUrl, inStock, seller:{ id, businessName } }` | none |
| G-02 | `GET /api/products/:productId` | `{ product:{ …, description, images[], stock:{ available }, rating } }` | 404 |
| G-03 | `GET /api/products/:productId/reviews` | paginated + summary | 404 |
| G-04 | `GET /api/cart` | `{ items:[{ productId, name, quantity, unitPrice, lineTotal, priceChanged, available }], subtotal, itemCount }` | none |
| G-05 | `POST /api/cart/items` | `{ "productId":101, "quantity":2 }` (variant per Q12) → 200 cart | 409 `OUT_OF_STOCK`, 404 |
| G-06 | `PATCH /api/cart/items/:productId` | `{ "quantity":3 }` → 200 cart | 409 `OUT_OF_STOCK` |
| G-07 | `DELETE /api/cart/items/:productId` | → 200 cart | none |
| G-08 | `GET /api/wishlist` | paginated products | none |
| G-09 | `PUT /api/wishlist/:productId` | → 204 (idempotent add) | 404 |
| G-10 | `DELETE /api/wishlist/:productId` | → 204 (idempotent) | none |
| G-11 | `POST /api/orders` | `Idempotency-Key` + `{ "addressId":7, "paymentMethod":"ONLINE\|COD", "note"? }` → 201 `{ order:{ orderCode:"OR…", totalAmount:"648.00", paymentStatus:"PENDING", orderStatus:"PLACED" }, payment:{ paymentCode, gateway, gatewayOrderId, amount } }` | 409 `CART_EMPTY`, 409 `OUT_OF_STOCK` (with `details.items`), 409 `PRICE_CHANGED` |
| G-12 | `GET /api/orders` | `?status&page` → paginated | none |
| G-13 | `GET /api/orders/:orderCode` | `{ order, items[], payment, delivery }` | 404 |
| G-14 | `POST /api/orders/:orderCode/cancel` | `{ "reason":"…" }` → 200 | 409 `INVALID_TRANSITION` |

#### G-15 – G-23 · Seller workspace · P1 (G-15, G-20, G-21 P2)
- **Guard:** `requireRole('SELLER')`; scope `products.seller_id = own seller_profiles.id`
- **Product validation:**

  | Field | Rule |
  |---|---|
  | `categoryId` | an active PRODUCT category |
  | `name` | 3–180 |
  | `description` | ≤10000 |
  | `sku` | ≤80, unique per seller |
  | `price` | >0 |
  | `compareAtPrice` | ≥ `price` |
  | `quantity` | 0–100000 |

- **Logic:**
  - create → PENDING_APPROVAL
  - editing the name, price, category or description of an ACTIVE product sends it back to PENDING_APPROVAL (the same rule as E-08)
  - the seller can set INACTIVE / ACTIVE only on approved products
  - images: max 8
- **G-22 / G-23:**
  - list the orders that contain the seller's items, showing **only that seller's lines**
  - allowed status changes for the seller's lines: CONFIRMED → PACKING → SHIPPED (DELIVERED is set by the delivery flow, or by the seller for self-delivery, Q5)
  - the parent `order_status` is derived from all of its lines

| ID | Method · Path | Request / response |
|---|---|---|
| G-15 | `GET /api/seller/dashboard` | `{ products:{ active, pending, rejected }, orders:{ new, packing, shipped }, revenue:{ last30Days:"…" } }` |
| G-16 | `GET /api/seller/products` | `?status&q&page` → paginated, including `approvalNote` |
| G-17 | `POST /api/seller/products` | `{ "categoryId":5, "name":"Cotton saree", "price":"899.00", "sku":"SR-001", "quantity":25, "description":"…" }` → 201 `{ product:{ id, status:"PENDING_APPROVAL" } }` · 409 `DUPLICATE_SKU` |
| G-18 | `PATCH /api/seller/products/:productId` | partial G-17 (+ `status: ACTIVE\|INACTIVE`) → 200 |
| G-19 | `PUT /api/seller/products/:productId/inventory` | `{ "quantity":40 }` → 200 `{ quantity, reservedQuantity }` · 409 `BELOW_RESERVED` |
| G-20 | `POST /api/seller/products/:productId/images` | `{ "uploadId", "sortOrder" }` → 201 |
| G-21 | `DELETE /api/seller/products/:productId/images/:imageId` | 200 |
| G-22 | `GET /api/seller/orders` | `?status&page` → paginated seller view |
| G-23 | `POST /api/seller/orders/:orderCode/status` | `{ "status":"CONFIRMED\|PACKING\|SHIPPED\|CANCELLED", "reason"? }` → 200 · 409 `INVALID_TRANSITION` |

#### G-24 – G-27 · Admin products and orders · P1 / P2
| ID | Method · Path | Permission | Notes |
|---|---|---|---|
| G-24 | `GET /api/admin/products` | `products.approve` | `?status=PENDING_APPROVAL&sellerId&categoryId&q&page` |
| G-25 | `POST /api/admin/products/:productId/decision` | `products.approve` | `{ decision: APPROVE\|REJECT\|DEACTIVATE, note }`. A note is required for REJECT and DEACTIVATE. Audited, and the seller is notified. **There is no `approval_note` column on products** (§6). |
| G-26 | `GET /api/admin/orders` | **`orders.view` (NEW)** | No permission exists for shopping orders (only `food_orders.view`) |
| G-27 | `GET /api/admin/orders/:orderCode` | `orders.view` | Full order, lines, payment, delivery |

#### G-28 – G-35 · Food (customer) · P1 (G-31 P2)
- **Tables:** restaurants, restaurant_hours, food_categories, food_items, food_orders, food_order_items, reviews, payments
- **Visibility:** `approval_status='APPROVED'`. `is_open` and the current `restaurant_hours` decide whether the restaurant is orderable.
- **G-32 quote:** the server prices `{ restaurantId, items:[{ foodItemId, quantity }], addressId }`. Returns subtotal, delivery fee (distance-based, Q7), tax and total, plus `quoteId` (HMAC-signed, 10 min). Never trust client prices.
- **G-33 create:**
  - needs `quoteId` (re-validates availability and open status) and an `Idempotency-Key`
  - all items must belong to one restaurant
  - inserts the order and its items with snapshots; payment follows the H-01 / H-02 flow (Flutter `verifyPayment`)
- **Status flow:**

  | Status | Next status | Changed by |
  |---|---|---|
  | PLACED | ACCEPTED or CANCELLED | restaurant |
  | ACCEPTED | PREPARING → READY | restaurant |
  | READY | PICKED_UP → DELIVERED | delivery task (F-37) |
  | PLACED (before ACCEPTED) | CANCELLED | customer |

- **Schema gap:** `food_orders` has no `payment_method`, `cancel_reason` or `customer_note` columns (§6)

| ID | Method · Path | Request / response |
|---|---|---|
| G-28 | `GET /api/restaurants` | `?q&city&lat&lng&radiusKm&isOpen&veg&sort&page` → paginated `{ id, name, city, isOpenNow, averageRating, distanceKm, deliveryEtaMinutes }` |
| G-29 | `GET /api/restaurants/:restaurantId` | `{ restaurant:{ …, hours[] } }` |
| G-30 | `GET /api/restaurants/:restaurantId/menu` | `{ categories:[{ id, name, items:[{ id, name, price, isVegetarian, isAvailable, imageUrl }] }] }` |
| G-31 | `GET /api/restaurants/:restaurantId/reviews` | paginated |
| G-32 | `POST /api/food-orders/quote` | `{ "restaurantId":3, "addressId":7, "items":[{ "foodItemId":55, "quantity":2 }] }` → `{ quoteId, subtotal:"360.00", deliveryFee:"30.00", taxAmount:"18.00", totalAmount:"408.00", walletUsable:"…" }` · 409 `ITEM_UNAVAILABLE`, 409 `RESTAURANT_CLOSED`, 409 `OUT_OF_DELIVERY_AREA` |
| G-33 | `POST /api/food-orders` | `{ "quoteId":"fq_…", "paymentMethod":"ONLINE\|COD\|WALLET" }` → 201 `{ order:{ orderCode:"FO…", status:"PLACED" }, payment? }` · 410 `QUOTE_EXPIRED` |
| G-34 | `GET /api/food-orders` | paginated |
| G-35 | `GET /api/food-orders/:orderCode` | `{ order, items, payment, delivery:{ status, rider? } }` |

#### G-36 – G-48 · Restaurant-owner workspace · P1 (G-38, G-39, G-43, G-46 P2)
- **Role:** RESTAURANT_OWNER is self-assigned (no profile); approval is **per restaurant** (`restaurants.approval_status`). `owner_id` allows several restaurants per user, but the Flutter app assumes one (Q6). This spec assumes **one**, so the `/api/restaurant` paths are singular.
- **G-36:** works **without** the role, so the app can show "not registered", "pending" or "approved": `{ hasRole, restaurant:{ id, name, approvalStatus, isOpen } | null }`
- **G-37 (register):** grants RESTAURANT_OWNER if missing (same transaction as `requestRole`) and inserts `restaurants` as PENDING.
  - **Validation:** `name` 2–180, `phone`, `address`, `city`, `latitude`, `longitude`, `description` ≤2000
  - Documents use the C-02 / C-03 pattern (Q13, e.g. FSSAI licence).
- **Menu:** categories are per restaurant; items have `price` > 0, `isVegetarian`, `isAvailable` and `imageUrl` (from an upload). G-45 with `{ "isAvailable": false }` covers Flutter `setMenuItemAvailability`.
- **Orders (G-48):** owner transitions follow the food status flow above; READY creates a delivery task (F-34).
- **G-40:** `{ "isOpen": true }`; only APPROVED restaurants can open.

| ID | Method · Path | Request / response |
|---|---|---|
| G-36 | `GET /api/restaurant/account` | see above |
| G-37 | `POST /api/restaurant` | `{ "name":"Maa Tara Hotel", "address":"…", "city":"Bankura", "phone":"+91…", "latitude":23.2, "longitude":87.0 }` → 201 `{ restaurant:{ id, approvalStatus:"PENDING" } }` · 409 `RESTAURANT_EXISTS` |
| G-38 | `PATCH /api/restaurant` | partial G-37 → 200 |
| G-39 | `PUT /api/restaurant/hours` | `{ "hours":[{ "weekday":0, "opensAt":"10:00", "closesAt":"22:00", "isClosed":false }] }` → 200 |
| G-40 | `POST /api/restaurant/open-status` | `{ "isOpen":true }` → 200 · 409 `RESTAURANT_NOT_APPROVED` |
| G-41 | `GET /api/restaurant/menu` | full menu, including unavailable items |
| G-42 | `POST /api/restaurant/menu/categories` | `{ "name":"Thali", "sortOrder":1 }` → 201 |
| G-43 | `PATCH /api/restaurant/menu/categories/:categoryId` | → 200 |
| G-44 | `POST /api/restaurant/menu/items` | `{ "categoryId":9, "name":"Veg thali", "price":"120.00", "isVegetarian":true, "uploadId"? }` → 201 |
| G-45 | `PATCH /api/restaurant/menu/items/:itemId` | partial, including `isAvailable` → 200 |
| G-46 | `DELETE /api/restaurant/menu/items/:itemId` | 200. Order history keeps its snapshots (FK `SET NULL`) |
| G-47 | `GET /api/restaurant/orders` | `?status&page` → paginated incoming orders |
| G-48 | `POST /api/restaurant/orders/:orderCode/status` | `{ "status":"ACCEPTED\|PREPARING\|READY\|CANCELLED", "reason"? }` → 200 · 409 `INVALID_TRANSITION` |

#### G-49 – G-53 · Admin restaurants and food orders · P1 / P2
| ID | Method · Path | Permission | Notes |
|---|---|---|---|
| G-49 | `GET /api/admin/restaurants` | `restaurants.manage` | `?approvalStatus=PENDING&city&q&page` |
| G-50 | `GET /api/admin/restaurants/:restaurantId` | `restaurants.manage` | restaurant, owner, documents, hours, stats |
| G-51 | `POST /api/admin/restaurants/:restaurantId/decision` | `restaurants.manage` | `{ decision: APPROVE\|REJECT\|SUSPEND, note }`. SUSPEND forces `is_open=false`. Audited, and the owner is notified. Closes the README gap "restaurant approval deferred". |
| G-52 | `GET /api/admin/food-orders` | `food_orders.view` | `?status&restaurantId&from&to&page` |
| G-53 | `GET /api/admin/food-orders/:orderCode` | `food_orders.view` | full detail |

#### G-54 – G-56 · Local Shop discovery · P2 · **Blocked by Q5**
The PDF has a separate Local Shop module, and the Flutter screens exist, but they hold their state in memory and there is no repository or table.
- **Recommendation:** model a local shop as an APPROVED **SELLER** with shop attributes: `seller_profiles` gets `shop_type, city, latitude, longitude, delivery_radius_km, is_open, opening hours`. Reuse the products, cart and orders endpoints and the G-15 – G-23 seller workspace. This means no new role and no duplicate order pipeline.
- **Endpoints** (only once Q5 is answered):

| ID | Method · Path | Response |
|---|---|---|
| G-54 | `GET /api/shops?lat&lng&radiusKm&category&q&page` | paginated `{ shopId, name, category, distanceKm, isOpen, rating }` |
| G-55 | `GET /api/shops/:shopId` | `{ shop }` |
| G-56 | `GET /api/shops/:shopId/products?categoryId&q&page` | paginated products. This is a thin filter over G-01; **alternatively** extend G-01 with `?sellerId`, and drop G-56 if the team prefers no near-duplicate |

#### G-57 – G-64 · Buy & Sell (classifieds) · P2
- **Tables:** **classified_listings (NEW)** and **classified_listing_images (NEW)**. The existing `advertisements` table is for promotional banners, so do not reuse it.
- **User:** any CUSTOMER (no extra role, per the PDF)
- **Validation:**

  | Field | Rule |
  |---|---|
  | `title` | 5–150 |
  | `description` | 10–5000 |
  | `price` | ≥0, or `isNegotiable` |
  | `condition` | `NEW`, `LIKE_NEW`, `GOOD`, `FAIR` (Flutter `ItemCondition`) |
  | `categoryId` | category type to be added (§6) |
  | `city`, `latitude`, `longitude` | location |
  | `uploadIds` | 1–10 |

- **Logic:**
  - moderation mode is Q11: pre-approval (PENDING → ACTIVE) or post-moderation (ACTIVE immediately)
  - the owner can mark the listing SOLD or REMOVED
  - listings expire after 60 days
  - contact happens through chat (J-02 with context LISTING); the seller's phone is never exposed directly

| ID | Method · Path | Request / response |
|---|---|---|
| G-57 | `GET /api/listings` | `?q&categoryId&city&lat&lng&radiusKm&minPrice&maxPrice&condition&sort&page` → paginated |
| G-58 | `GET /api/listings/:listingId` | `{ listing, images, seller:{ publicId, fullName, memberSince } }` |
| G-59 | `POST /api/listings` | `{ "title":"Hero cycle", "price":"2500.00", "condition":"GOOD", "categoryId":31, "city":"Bankura", "uploadIds":["upl_…"] }` → 201 |
| G-60 | `PATCH /api/listings/:listingId` | owner only → 200 · 409 `LISTING_CLOSED` |
| G-61 | `POST /api/listings/:listingId/status` | `{ "status":"SOLD\|REMOVED" }` → 200 |
| G-62 | `GET /api/users/me/listings` | paginated |
| G-63 | `GET /api/admin/listings` | **`listings.manage` (NEW)** `?status&q&page` |
| G-64 | `POST /api/admin/listings/:listingId/decision` | `{ decision: APPROVE\|REJECT\|REMOVE, note }`. Audited |

#### G-65 – G-79 · Local Jobs · P1 (G-69, G-74, G-75 P2; G-70, G-71 P3)
- **Tables:** jobs, job_applications, saved_jobs, employer_profiles, categories (JOB)
- **G-67 (apply):**
  - requires `JOB_SEEKER`; the app should call EX-13 first, which needs no approval
  - one application per job (UNIQUE)
  - only PUBLISHED jobs before `application_deadline`
  - `resumeUploadId` is optional, `coverLetter` ≤5000
- **Job posting (G-72):**
  - requires an APPROVED EMPLOYER
  - **validation:**

    | Field | Rule |
    |---|---|
    | `title` | 5–180 |
    | `description` | 20–10000 |
    | `jobType` | job-type enum |
    | `workplaceType` | workplace enum |
    | `salaryMin` ≤ `salaryMax` | both ≥0 |
    | `city`, `state` | location |
    | `latitude`, `longitude` | optional |
    | `applicationDeadline` | a future date |
    | `categoryId` | category of type JOB |

  - starts as `PENDING_APPROVAL`; the admin decides with G-79
- **Applications (G-77):** APPLIED → SHORTLISTED → INTERVIEW → SELECTED or REJECTED, each step notifying the applicant. The applicant can withdraw (G-69) until SELECTED.
- **Résumé access:** the employer sees applicants' résumés only for their own jobs (signed URL, as D-02).

| ID | Method · Path | Request / response |
|---|---|---|
| G-65 | `GET /api/jobs` | `?q&categoryId&jobType&workplaceType&city&lat&lng&radiusKm&salaryMin&page` → paginated `{ id, title, companyName, city, jobType, salaryMin, salaryMax, postedAt }` |
| G-66 | `GET /api/jobs/:jobId` | `{ job, employer:{ companyName, websiteUrl }, hasApplied, isSaved }` (the flags only for a signed-in user) |
| G-67 | `POST /api/jobs/:jobId/applications` | `{ "coverLetter":"…", "resumeUploadId":"upl_…" }` → 201 `{ application:{ id, status:"APPLIED" } }` · 409 `ALREADY_APPLIED`, 409 `JOB_CLOSED` |
| G-68 | `GET /api/job-applications` | paginated with job summary |
| G-69 | `POST /api/job-applications/:applicationId/withdraw` | 200 · 409 `INVALID_TRANSITION` |
| G-70 / G-71 | `PUT` / `DELETE /api/jobs/:jobId/save` | 204 (idempotent) |
| G-72 | `POST /api/employer/jobs` | as above → 201 `{ job:{ id, status:"PENDING_APPROVAL" } }` |
| G-73 | `GET /api/employer/jobs` | `?status&page` with application counts |
| G-74 | `PATCH /api/employer/jobs/:jobId` | edits to a PUBLISHED job send it back to PENDING_APPROVAL |
| G-75 | `POST /api/employer/jobs/:jobId/close` | → CLOSED |
| G-76 | `GET /api/employer/jobs/:jobId/applications` | `?status&page` → applicant name, cover letter, résumé link (signed) |
| G-77 | `POST /api/employer/applications/:applicationId/status` | `{ "status":"SHORTLISTED\|INTERVIEW\|SELECTED\|REJECTED", "note"? }` → 200 |
| G-78 | `GET /api/admin/jobs` | `jobs.manage` `?status=PENDING_APPROVAL&q&page` |
| G-79 | `POST /api/admin/jobs/:jobId/decision` | `jobs.manage` `{ decision: APPROVE\|REJECT\|CLOSE, note }`. Audited. **There is no `approval_note` column on jobs** (§6) |

### 4.H Payment, Wallet, Commission

#### H-01 – H-03 · Payment lifecycle · P1 · gateway per Q7
- **Tables:** payments, payment_events, commissions, commission_rules, provider_earnings, ledger_*, wallets, wallet_transactions
- **H-01 create:**

  | Item | Rule |
  |---|---|
  | `purpose` | `SERVICE_BOOKING`, `DOCTOR_APPOINTMENT`, `ADVOCATE_APPOINTMENT`, `SHOPPING_ORDER`, `FOOD_ORDER`, `RIDE` or `WALLET_TOPUP` (the enum in schema.sql:769) |
  | `referenceCode` | the caller must own the referenced record. The reference is polymorphic, so the service layer enforces it (schema note at schema.sql:1054) |
  | Amount | **Always read from the referenced record**, never from the client |
  | `Idempotency-Key` | stored in `payments.idempotency_key`; a repeat returns the same payment |

  The response is the gateway order data the Flutter SDK needs.
- **H-02 verify (client callback):** verify the gateway signature on the server, then mark the payment SUCCESS. **The webhook (H-03) is the source of truth**; H-02 only speeds up the UI. Both paths are idempotent.
- **H-03 webhook:**
  - no auth; uses the raw body and the gateway's HMAC signature
  - insert `payment_events` (UNIQUE `gateway_event_id` gives replay protection) with `signature_verified`
  - in **one transaction:** update `payments`, then the parent's `payment_status`
  - on capture: write the `commissions` row (rule = active `commission_rules` for `service_key` = purpose at `paid_at`), the `provider_earnings` row (PENDING → AVAILABLE after completion) and balanced `ledger_entries` (debit = credit, schema note at schema.sql:1059)
  - always answer 200 quickly once the event is stored
  - exclude the route from the JSON body parser; mount it before `express.json` with `express.raw`
- **Cash or COD:** no `payments` row until settlement. Whether cash is allowed, and how commission is recovered from partners, is Q7.

| ID | Method · Path | Request / response | Errors |
|---|---|---|---|
| H-01 | `POST /api/payments` | `Idempotency-Key` + `{ "purpose":"FOOD_ORDER", "referenceCode":"FO261215AB12CD" }` → 201 `{ payment:{ paymentCode:"PY…", status:"CREATED", amount:"408.00", currency:"INR", gateway:"…", gatewayOrderId:"order_…", gatewayKeyId:"…" } }` | 404 (reference not owned), 409 `ALREADY_PAID`, 409 `REFERENCE_NOT_PAYABLE` |
| H-02 | `POST /api/payments/:paymentCode/verify` | `{ "gatewayPaymentId":"pay_…", "gatewaySignature":"…" }` → 200 `{ payment:{ status:"SUCCESS" }, reference:{ type, code, paymentStatus:"PAID" } }` | 400 `PAYMENT_SIGNATURE_INVALID` |
| H-03 | `POST /api/payments/webhooks/:gateway` | raw gateway body + signature header → 200 `{ received:true }` | 400 `WEBHOOK_SIGNATURE_INVALID` (logged, never processed) |

#### H-04 – H-09 · User money views · P2 (H-08, H-09 P3)
| ID | Method · Path | Notes |
|---|---|---|
| H-04 | `GET /api/payments` | own payments `?purpose&status&page` |
| H-05 | `GET /api/wallet` | `{ wallets:[{ walletType:"CUSTOMER", balance:"120.00", currency, status }] }` (Flutter `walletBalance`). A wallet row is created lazily |
| H-06 | `GET /api/wallet/transactions` | `?walletType&page` |
| H-07 | `GET /api/users/me/earnings` | `?source=RIDE\|DELIVERY_TASK\|SERVICE_BOOKING\|FOOD_ORDER\|SHOPPING_ORDER\|DOCTOR_APPOINTMENT\|ADVOCATE_APPOINTMENT&period=TODAY\|WEEK\|MONTH` → `{ gross, commission, net, available, settled, items(paginated) }`. Covers Flutter `riderEarnings`, `restaurantEarnings` and `deliveryEarnings`, so there are **no per-module earnings endpoints** |
| H-08 | `GET /api/users/me/settlements` | payout history |
| H-09 | `POST /api/users/me/settlements` | `{ "amount":"1500.00" }` ≤ AVAILABLE earnings. Bank details are Q7 |

#### H-10 – H-22 · Admin finance · P2 (H-16, H-21, H-22 P3)
| ID | Method · Path | Permission | Notes |
|---|---|---|---|
| H-10 | `GET /api/admin/payments` | `payments.view` | `?status&purpose&gateway&from&to&q&page` |
| H-11 | `GET /api/admin/payments/:paymentCode` | `payments.view` | payment, events (payload redacted), commission, refunds |
| H-12 | `GET /api/admin/refunds` | `payments.view` | `?status&page` |
| H-13 | `POST /api/admin/payments/:paymentCode/refunds` | `payments.refund` | `{ amount, reason }`. Σ refunds ≤ amount. Gateway refund call; statuses REQUESTED → PROCESSING → SUCCESS/FAILED via webhook. Reverses commission and earnings. Audited |
| H-14 | `GET /api/admin/wallets` | `wallets.view` | `?walletType&status&q&page` |
| H-15 | `GET /api/admin/wallets/:walletId/transactions` | `wallets.view` | paginated |
| H-16 | `POST /api/admin/wallets/:walletId/adjustments` | `wallets.adjust` | `{ type: CREDIT\|DEBIT, amount, reason }` with an `Idempotency-Key`. The balance can never go below 0 (CHECK). Ledger entry plus audit. **Recommended:** two-person approval for amounts above a threshold (Q7) |
| H-17 | `GET /api/admin/commission-rules` | `commissions.manage` | history included |
| H-18 | `POST /api/admin/commission-rules` | `commissions.manage` | `{ serviceKey, commissionPercent 0–100, fixedFee ≥0, effectiveFrom }`. Closes the previous active rule (`effective_until`) in the same transaction. Rules are never edited in place once effective |
| H-19 | `PATCH /api/admin/commission-rules/:ruleId` | `commissions.manage` | only future-dated rules, or `isActive=false` |
| H-20 | `GET /api/admin/commissions` | `commissions.manage` | `?serviceKey&from&to&page` plus totals |
| H-21 | `GET /api/admin/settlements` | `payments.view` | `?status&page` |
| H-22 | `POST /api/admin/settlements/:settlementCode/status` | `payments.refund` | PENDING → PROCESSING → PAID/FAILED with `payoutReference`. Audited. A dedicated `settlements.manage` permission is recommended (Q7) |

### 4.I Notification

- **Tables:** notifications, user_devices
- **Writer service:** an internal `notify(userId, type, title, body, data)` used by every module. It inserts a row, then pushes to the user's devices (NE-08, Q10).
- **Validation:** `notificationId` must belong to the caller (404 otherwise).

| ID | Method · Path | Request / response | Pri |
|---|---|---|---|
| I-01 | `GET /api/notifications` | `?unreadOnly=true&page&pageSize` → paginated `{ id, type, title, body, data, readAt, createdAt }` | P1 |
| I-02 | `GET /api/notifications/unread-count` | → `{ count: 3 }`. **The Flutter app already calls this as `/v1/notifications/unread-count` without auth.** Under the API it needs a Bearer token; anonymous users get 401 and the app should show 0 | P1 |
| I-03 | `POST /api/notifications/:notificationId/read` | → 200 `{ readAt }` (idempotent) | P1 |
| I-04 | `POST /api/notifications/read-all` | → 200 `{ updated: 12 }` | P2 |

### 4.J Review, Support, Chat

#### J-01 · `POST /api/reviews` · P1
- **Source:** Flutter `submitReview` in local services, food and ride; PDF ratings
- **Tables:** reviews (+ the new columns `source_type`, `source_id`, `status`, §6); `provider_profiles.average_rating` / `rating_count` (exist); doctor, advocate, restaurant and product aggregates (§6)
- **Request:** `{ "sourceType":"SERVICE_BOOKING|FOOD_ORDER|RIDE|SHOPPING_ORDER|DOCTOR_APPOINTMENT|ADVOCATE_APPOINTMENT", "sourceCode":"SB…", "rating":5, "comment":"On time, neat work" }` (`comment` ≤2000; for SHOPPING_ORDER also `productId`)
- **Logic:**
  - the caller must be the customer of the source, and the source must be COMPLETED or DELIVERED
  - **one review per (reviewer, source[, product])**, enforced by a UNIQUE index
  - the target is derived on the server (provider user, rider user, restaurant or product); clients never choose it
  - aggregates are updated in the same transaction
  - reviews can be edited for 7 days (Q-list)
- **Response:** 201 `{ review:{ id, rating, comment, createdAt } }`
- **Errors:** 409 `REVIEW_EXISTS`, 409 `SOURCE_NOT_COMPLETED`, 404

#### J-02 – J-08 · Chat · P2 (J-06 P3)
- **Tables:** conversations (+ `context_type`, `context_id`, §6), conversation_participants, messages, message_attachments, message_reads; **chat_reports (NEW)**, **user_blocks (NEW)**
- **J-02:** opens or reuses a DIRECT conversation for a context (Flutter `ChatTopic`):

  | Context | Participants |
  |---|---|
  | SERVICE_BOOKING | customer ↔ provider |
  | RIDE | customer ↔ rider |
  | LISTING | buyer ↔ seller |
  | ADVOCATE_APPOINTMENT | client ↔ advocate |
  | SUPPORT | user ↔ admin queue |

  The server works out the participants from the context. A user cannot open chats with arbitrary users.
- **Messages:**
  - only participants can read or write (schema note at schema.sql:1058)
  - `body` 1–4000; photos are sent with `uploadId` (image MIME only)
  - a block (J-08) prevents new messages in either direction
- **Real-time:** the MVP polls J-04 with `?after=<messageId>`; a socket is Q10.

| ID | Method · Path | Request / response |
|---|---|---|
| J-02 | `POST /api/conversations` | `{ "contextType":"SERVICE_BOOKING", "contextCode":"SB…" }` → 200/201 `{ conversation:{ id, participants:[{ publicId, fullName }] } }` · 403 `CHAT_NOT_ALLOWED` |
| J-03 | `GET /api/conversations` | paginated, with `lastMessage` and `unreadCount` |
| J-04 | `GET /api/conversations/:conversationId/messages` | `?after&before&limit≤50` |
| J-05 | `POST /api/conversations/:conversationId/messages` | `{ "body":"Reaching in 10 min" }` or `{ "uploadId":"upl_…" }` → 201 · 403 `USER_BLOCKED` |
| J-06 | `POST /api/conversations/:conversationId/read` | `{ "lastMessageId":… }` → 204 |
| J-07 | `POST /api/conversations/:conversationId/report` | `{ "reason":"SPAM\|ABUSE\|FRAUD\|OTHER", "details"? }` → 201 |
| J-08 | `POST /api/users/:userPublicId/block` | → 204 (idempotent). An unblock endpoint is a Q-list item, since the Flutter contract only has `blockUser` |

#### J-09 – J-11 · Moderation · P3
| ID | Method · Path | Permission |
|---|---|---|
| J-09 | `GET /api/admin/chat-reports` | **`reports.moderate` (NEW)** |
| J-10 | `GET /api/admin/reviews` | **`reviews.moderate` (NEW)** |
| J-11 | `POST /api/admin/reviews/:reviewId/status` | `reviews.moderate`: `{ status: VISIBLE\|HIDDEN, note }`, recomputes aggregates, audited |

**Support tickets:** no table, UI or contract exists. Use SUPPORT conversations (J-02) until Q16 decides.

### 4.K Admin: platform operations

| ID | Method · Path | Permission | Spec | Pri |
|---|---|---|---|---|
| K-01 | `GET /api/admin/categories` | **`categories.manage` (NEW)** | `?type=SERVICE\|PRODUCT\|JOB\|FOOD(\|LISTING per §6)&parentId&isActive` → tree or flat list | P1 |
| K-02 | `POST /api/admin/categories` | `categories.manage` | `{ type, name 2–120, parentId?, description?, sortOrder }`. `slug` is server-generated and unique per type. Max depth 2. Audited | P1 |
| K-03 | `PATCH /api/admin/categories/:categoryId` | `categories.manage` | partial, plus `isActive`. Deactivating a category hides it from M-02; it never deletes, because of FK RESTRICT | P1 |
| K-04 | `GET /api/admin/ads` | `ads.approve` | `?status&placement&page`. **No app endpoint creates ads** (Q17) | P3 |
| K-05 | `POST /api/admin/ads/:adId/decision` | `ads.approve` | `{ decision: APPROVED\|REJECTED, remarks }` → inserts `ad_approvals` and updates the status | P3 |
| K-06 – K-08 | `GET` / `POST` / `PATCH /api/admin/areas[/:areaId]` | **`content.manage` (NEW)** | `{ name:{bn,en,hi}, district, state, latitude, longitude, radiusKm, isActive, sortOrder }`, the data source for M-03 | P2 |
| K-09 / K-10 | `GET` / `PUT /api/admin/content/:key` | `content.manage` | `key` ∈ an allow-list (`home-header`, `home`, `food-home`, `ride-home`, `jobs-home`, `legal-home`, `marketplace-home`, `local-services-home`). Body is localized JSON, validated per key. Versioned (§6) | P3 |
| K-11 | `GET /api/admin/reports/revenue` | `reports.view` | `?from&to&groupBy=day\|week\|month&module` → gross, commission and refunds from payments and commissions. The report list is Q-list | P3 |

### 4.L Super Admin

- **Guard:** EX-29 already uses `requireSuperAdmin`. L-01 – L-05 use `admins.manage`.
- **Safety rules for every L endpoint:**
  - never disable, demote or remove the **last** active SUPER_ADMIN (`409 LAST_SUPER_ADMIN`)
  - an admin cannot change their own roles or status (same rule as EX-24's `CANNOT_CHANGE_OWN_STATUS`)
  - only a SUPER_ADMIN can grant SUPER_ADMIN
  - each change revokes the affected admin's sessions, so their permissions refresh, and writes the audit log in the same transaction

| ID | Method · Path | Request / response | Pri |
|---|---|---|---|
| L-01 | `GET /api/admin/admins` | `?status&q&page` → `{ adminId, user:{ publicId, fullName, email }, roles[], status, lastLoginAt }` | P2 |
| L-02 | `POST /api/admin/admins` | `{ "userPublicId":"…", "roleIds":[2] }`. **Promotes an existing user** (admins are users, per the current architecture; no separate accounts) → 201 · 409 `ALREADY_ADMIN` | P2 |
| L-03 | `PUT /api/admin/admins/:adminId/roles` | `{ "roleIds":[2,3] }` → 200 | P2 |
| L-04 | `POST /api/admin/admins/:adminId/status` | `{ "status":"DISABLED\|ACTIVE", "reason" }` → 200 | P2 |
| L-05 | `GET /api/admin/admin-roles` | roles with permission keys and member counts. Overlaps EX-29: **extend EX-29's service and reuse it**, do not duplicate the query | P2 |
| L-06 | `POST /api/admin/admin-roles` | SA: `{ roleName, description }` → 201 | P2 |
| L-07 | `PUT /api/admin/admin-roles/:roleId/permissions` | SA: `{ "permissionKeys":["users.view", …] }`. The SUPER_ADMIN role is immutable | P2 |
| L-08 | `GET /api/admin/app-roles` | SA: all `roles` rows with the migration-002 policy columns | P2 |
| L-09 | `POST /api/admin/app-roles` | SA: `{ roleKey ^[A-Z][A-Z0-9_]{2,39}$, displayName, description, selfRequestable, approvalRequired, profileSchema (JSON Schema subset), sortOrder }`. **Needs PA-01 / PA-02 refactor first**, so rolePolicy reads the DB (Q3) | P3 |
| L-10 | `PATCH /api/admin/app-roles/:roleKey` | SA: built-in roles allow only `displayName`, `description` and `sortOrder`. CUSTOMER is protected by a DB CHECK (002) | P2 |
| L-11 | `POST /api/admin/app-roles/:roleKey/status` | SA: `{ isActive }`. Deactivating hides the role from EX-15 and blocks new requests; existing holders keep it (Q3) | P3 |

### 4.M System

| ID | Method · Path | Spec | Pri |
|---|---|---|---|
| M-01 | `POST /api/uploads` | **Auth:** app user (Bearer) or admin. `multipart/form-data` with `file` and `purpose` ∈ `AVATAR\|ROLE_DOCUMENT\|SERVICE_IMAGE\|PRODUCT_IMAGE\|MENU_IMAGE\|LISTING_IMAGE\|CHAT_IMAGE\|RESUME`. **Limits:** images ≤5 MB (JPEG/PNG/WebP), documents ≤10 MB (PDF/JPEG/PNG). Check magic bytes, not the extension; strip EXIF from images; random key; private bucket for ROLE_DOCUMENT and RESUME. Rate limit 30/hour. **Response** 201 `{ uploadId, purpose, url? (only for public purposes), expiresAt }`; unattached uploads are deleted after 24 h. **Tables:** **uploads (NEW)**. Storage provider: Q8. EX-10 `avatarUrl` should then accept an `avatarUploadId` (Q8) | P0 |
| M-02 | `GET /api/categories` | `?type=SERVICE\|PRODUCT\|JOB\|FOOD&parentId` → active categories, cached 5 min | P1 |
| M-03 | `GET /api/areas` | → `{ items:[{ id, name (localized per Accept-Language), district, latitude, longitude, radiusKm }] }`. Matches Flutter `AreaRepository.fetchAreas` (path per Q2) | P1 |
| M-04 | `GET /api/app/home-header` | → localized header content (Flutter `HomeHeaderRepository`), from K-09/K-10 storage | P2 |
| M-05 | `GET /api/content/:key` | keys as K-09. Lets the bundled `*ContentRepository` JSON become admin-managed. Optional, since bundled assets work today | P3 |

---

## 5. Partially Implemented

| ID | Endpoint | What exists | What is missing | Fix (in order) |
|---|---|---|---|---|
| PA-01 | `GET /api/roles` (EX-15) | Catalog from `constants/rolePolicy.js` | Ignores the 002 columns (`is_active`, `self_requestable`, `approval_required`, `profile_schema`, `sort_order`). dynamicRoles.test.js only proves the columns mirror the constants | After Q3: load the policy from `roles` with rolePolicy.js as the fallback for the built-in profile tables; keep the response contract (dynamicRoles.test.js:123 guards it) |
| PA-02 | `POST /api/users/me/role-requests` (EX-13) | 6 built-in profile roles, transactional, re-submit after REJECTED | Documents (C-02/C-03); amending while PENDING (C-01); dynamic roles via `user_role_profiles` | Add C-01, C-02 and C-03; then dynamic-role support behind Q3 |
| PA-03 | `GET /api/admin/role-requests/:u/:r` (EX-26) | Profile + user detail | Documents list with review state | Add `documents[]` to the response (additive, no new endpoint) |
| PA-04 | `POST …/decision` (EX-27) | APPROVE / REJECT / SUSPEND state machine + audit | EMPLOYER suspension writes REJECTED (rolePolicy.js:36) although 002 added SUSPENDED; no "all documents approved" check before APPROVE; no notification to the user | Change `suspendedValue` to `SUSPENDED` once 002 is confirmed live (NE-07); add the document gate (D-01); call `notify()` |
| PA-05 | `GET /api/admin/audit-logs` (EX-28) | Paginated, `action` filter | `adminId`, `targetType`, `targetId`, `from`, `to` filters; the admin-panel page (`available:false`) | Extend `auditLogQuery` (indexes `idx_admin_audit_admin_time` and `idx_admin_audit_target` already exist) |
| PA-06 | `GET /api/admin/rbac/permissions` (EX-29) | Read-only catalog | Management (L-05 – L-07); raw SQL in the controller (admin.controller.js:106-121) | Move the SQL to `services/admin/adminAccess.service.js`; reuse it for L-05 |

**Also behind the requirement (not endpoint defects):**
- EX-20 dashboard sections count tables that have no write API, so they report 0 until the modules ship.
- The mobile app does not call any EX endpoint (NE-02).

---

## 6. Database Gap Analysis

The DB was **not modified**. Everything below is a proposal for a reviewed `database/migrations/003_*.sql` (plus rollback, following the 001/002 pattern) and the Prisma baseline workflow (`backend/docs/PRISMA_MIGRATIONS.md`).

### 6.1 Existing tables with no API (ready to use)
categories · provider_documents · service_listings · service_listing_images · service_areas · service_bookings · service_quotes · service_time_logs · doctor_availability · doctor_appointments · advocate_availability · advocate_appointments · jobs · job_applications · saved_jobs · products · product_images · product_inventory · carts · cart_items · orders · order_items · restaurants · restaurant_hours · food_categories · food_items · food_orders · food_order_items · rider_documents · rider_availability · rides · ride_tracking · delivery_tasks · conversations · conversation_participants · messages · message_attachments · message_reads · notifications · payments · payment_events · wallets · wallet_transactions · commission_rules · commissions · provider_earnings · refunds · settlements · settlement_items · ledger_accounts · ledger_transactions · ledger_entries · advertisements · ad_approvals · reviews · user_addresses · user_devices · user_verifications · user_role_profiles (002)

### 6.2 New tables required

| Table | Purpose | Needed by | Pri |
|---|---|---|---|
| `uploads` | id (public), owner user/admin, purpose, storage_key, mime, size, sha256, attached_at, expires_at | M-01 and every upload consumer | P0 |
| `user_role_documents` | Generic KYC documents per (user, role) with review fields (FK `reviewed_by` → admin_users). Supersedes the unused provider_documents / rider_documents (Q13) | C-02 – C-04, D-01, D-02 | P0 |
| `password_reset_tokens` | user_id, token_hash UNIQUE, expires_at, used_at, requested_ip | A-01, A-02 | P1 |
| `provider_availability` | Weekly slots, same shape as doctor_availability | E-04, E-14, E-15 | P1 |
| `ride_fare_rules` | vehicle_type, base_fare, per_km, per_minute, min_fare, effective_from, is_active | F-21 | P1 |
| `ride_offers` (or a generic `dispatch_offers`) | ride_id or delivery_task_id, rider_id, status OFFERED/ACCEPTED/REJECTED/EXPIRED, expires_at; UNIQUE(ride_id, rider_id) | F-29 – F-31, F-34 – F-36 | P1 |
| `user_emergency_contacts` | user_id, name, phone, relation | B-05 – B-07, E-31 | P2 |
| `wishlists` | (user_id, product_id) PK, created_at | G-08 – G-10 | P2 |
| `classified_listings`, `classified_listing_images` | Buy & Sell | G-57 – G-64 | P2 |
| `emergency_sos_alerts`, `emergency_facilities`, `ambulance_requests`, `blood_requests` | Emergency module; donor opt-in as `user_profiles.blood_group` + `is_blood_donor` + `donor_last_donated_at` | E-31 – E-40 | P2 |
| `chat_reports`, `user_blocks` | Moderation and blocking | J-07 – J-09 | P2 |
| `app_areas` | Admin-managed localized areas. *Do not reuse* `service_areas`, which holds provider coverage | M-03, K-06 – K-08 | P1 |
| `app_content` | key, locale JSON, version, updated_by | M-04, M-05, K-09, K-10 | P2 |
| `user_otps` | Only if Q1 approves OTP | A-05, A-06 | P3 |

### 6.3 Column, enum and index changes

| Table | Change | Reason |
|---|---|---|
| doctor_profiles, advocate_profiles | add `experience_years, about, languages JSON, address, city, latitude, longitude, average_rating, rating_count, updated_at` + geo index | Flutter models; E-19, E-26 filtering. Neither table has `updated_at` |
| advocate_appointments, doctor_appointments | widen `consultation_type` if Q15 approves CHAT/AUDIO/VIDEO; add `cancel_reason`, `cancelled_by`, `updated_at` | F-12 – F-20 |
| seller_profiles | add the local-shop attributes if Q5 picks the SELLER model (`shop_type, city, latitude, longitude, delivery_radius_km, is_open`) | G-54 – G-56 |
| products, jobs | add `approval_note`, `approved_by` (FK admin_users), `approved_at` | G-25, G-79 audit |
| order_items | add `fulfilment_status` ENUM per seller line (or split orders per seller) | G-22, G-23 |
| orders, food_orders | add `payment_method`, `cancel_reason`, `customer_note`; food_orders add `updated_at` | G-11, G-33 |
| rides | add `vehicle_type, payment_method, distance_km, accepted_at, cancelled_by, cancel_reason, start_otp_hash` | F-21 – F-32 |
| reviews | add `source_type, source_id, status VISIBLE/HIDDEN, updated_at`; UNIQUE(reviewer_user_id, source_type, source_id, product_id) | J-01, J-10, J-11 |
| conversations | add `context_type, context_id`, UNIQUE per context pair | J-02 |
| categories | add `LISTING` to `category_type` | G-57 – G-59 |
| restaurants | add `updated_at`; document requirement per Q13 | G-37, G-38 |
| user_verifications | add `token_hash`, `attempts` | A-03, A-04 |
| service_listings | `approved_by` → admin_users (FK today points to users, schema.sql:173) | E-18 consistency |
| auth_sessions | scheduled cleanup (no schema change; NE-06) | README limitation |
| roles / rolePolicy | Confirm 002 is applied (Q3). Add DELIVERY_PARTNER / SHOP_OWNER only if Q4 / Q5 choose new roles (not recommended) | |
| admin_permissions (seed) | `categories.manage`, `content.manage`, `listings.manage`, `orders.view`, `emergency.manage`, `reviews.moderate`, `reports.moderate` (+ optional `settlements.manage`), granted to SUPER_ADMIN | K, G-26/27, G-63/64, E-36 – E-40, J-09 – J-11 |

### 6.4 Conflicts found
1. **Migration 002 status:** the README says it is applied to `parabandhu_seva`; MAIN_DATABASE_PLAN.md (2026-12-08) says it is not (Q3).
2. **Dynamic roles:** the schema supports admin-created roles (002); the code is hard-coded (PA-01).
3. **Employer SUSPENDED:** the DB allows it after 002; the code writes REJECTED (PA-04).
4. **Approver FK:** `service_listings.approved_by` and `provider_documents.reviewed_by` → `users`; `ad_approvals.admin_user_id` / `admin_audit_logs.admin_user_id` → `admin_users`.
5. **Delivery partner:** `delivery_tasks.rider_id` → rider_profiles, while the app has a separate delivery-partner registration (Q4).
6. **Local Shop:** a blueprint module with no schema at all (Q5).
7. **Classifieds vs advertisements:** the existing `advertisements` table is banners, not Buy & Sell.

---

## 7. Security

### 7.1 Already strong (keep)
- Hashed refresh tokens with rotation and reuse detection; HttpOnly + CSRF for admin; per-request DB re-check of status, roles and permissions.
- Zod `strictObject` everywhere (no mass assignment); parameterized SQL; `publicId` UUIDs for users; IDOR test (security.test.js:181).
- Rate limits on login, register, refresh, password and the whole admin API; helmet; CORS allow-list; audit log in the same transaction as the decision.

### 7.2 Gaps in existing code
| # | Issue | Severity | Fix |
|---|---|---|---|
| S1 | No password reset, so a user who forgets their password is locked out (support-only recovery) | High | A-01, A-02 |
| S2 | No e-mail or phone verification: anyone can register with someone else's e-mail or phone (UNIQUE blocks the real owner later) | Medium | A-03, A-04 (+ Q1) |
| S3 | Expired or revoked `auth_sessions` rows are never purged | Low | NE-06 job |
| S4 | Role approval without evidence (no documents) | High (trust and safety) | C-02, C-03, D-01, D-02 |
| S5 | `requirePermission` = ALL semantics vs the admin navigation's ANY semantics: easy to misconfigure future routes | Low | add `requireAnyPermission`, documented |
| S6 | Raw SQL in the controller (EX-29) bypasses the service-layer review pattern | Low | PA-06 |
| S7 | Flutter `ApiClient` has no token handling; when it is added, tokens must go to `flutter_secure_storage`, never SharedPreferences | High (at integration) | NE-02 |

### 7.3 Mandatory rules for new modules
1. **Ownership on every read and write:** filter by `user_id`/`customer_id`/`seller_id`/`provider_id` in the SQL `WHERE`; return 404 when another user's resource is requested.
2. **Server-side pricing only:** quotes and estimates are HMAC-signed with an expiry; totals are recomputed at order time.
3. **Payments:** webhook signature verification on the raw body; replay protection (`payment_events` UNIQUE); idempotency keys; amounts read from the DB; refunds capped by paid amount; ledger debit = credit.
4. **Concurrency:** `SELECT … FOR UPDATE` for slots, inventory, wallet balances and offer acceptance; conditional `UPDATE … WHERE status=?` for state transitions.
5. **Uploads:** magic-byte checks, size limits, random keys, private storage plus short-lived signed URLs for KYC and résumés, EXIF stripping, never serving user files from the API origin.
6. **PII minimisation:** mask registration and bar numbers; never return the phone numbers of donors, sellers or riders (relay through chat or masked calls); location tracking only for active-trip participants; delete ride tracking after a retention period (Q-list).
7. **Partner guards:** `requireRole` (an APPROVED role, re-checked per request) on every `/api/<role>/…` route. A SUSPENDED role loses access immediately.
8. **Admin:** permission per route; audit every state change with before/after in `metadata`; L-group last-super-admin protections.
9. **Abuse limits:** per-route limiters on SOS, chat messages, reviews, listings, applications and uploads (SOS throttles, never blocks).
10. **Webhook and upload routes** use their own body parsers; the global JSON limit stays as it is.

---

## 8. Priority

| Priority | Definition | Count | Items |
|---|---|---|---|
| **P0** | Blocks any real use of the backend by the app, or a trust/safety hole | 8 + NE | B-01, B-02, B-04, C-02, C-03, D-01, D-02, M-01 · NE-01 (API prefix), NE-02 (Flutter auth), NE-03 (migration 003 core), NE-04 (permissions) |
| **P1** | Module MVP | 115 | A-01/02, B-08/09, C-01, Local Services core (E-01 – E-08, E-14 – E-18, F-01 – F-04, F-06, F-07), Doctors and Legal core, Rides core, Delivery core, Shopping core, Food core, Jobs core, Payments H-01 – H-03, Notifications I-01 – I-03, Reviews J-01, Categories K-01 – K-03, M-02, M-03 |
| **P2** | Complete the module and its admin operations | 99 | Images, quotes, wishlist, Buy & Sell, Emergency, Chat, wallet and earnings views, admin finance, admin oversight lists, admin users and RBAC management, content |
| **P3** | Later, or blocked by a decision | 23 | OTP, time logs, saved jobs, nearby clinics, settlements, wallet adjustments, ads, moderation, revenue reports, dynamic role create/deactivate, content blocks |

The exact per-ID priority is in [MISSING_API_CHECKLIST.md](MISSING_API_CHECKLIST.md).

---

## 9. Roadmap (summary)

The full plan, with entry and exit criteria and test expectations per stage, is in [BACKEND_IMPLEMENTATION_ROADMAP.md](BACKEND_IMPLEMENTATION_ROADMAP.md).

| Stage | Content | Depends on |
|---|---|---|
| 0 | Decisions Q1–Q20; migration 003 (P0/P1 tables); permission seed; shared helpers; PA-04/PA-06 fixes | approval of this document |
| 1 | Foundation: uploads, role documents + admin review, addresses, devices, password reset, notifications, categories, areas | Stage 0 |
| 2 | Local Services (catalog, provider workspace, admin approval, bookings, reviews) | 1 |
| 3 | Local Jobs (employer, seeker, admin approval), no payments needed | 1 |
| 4 | Doctors and Legal (directory, availability, appointments) | 1 |
| 5 | Payments core (gateway, webhook, commissions, ledger, wallet read, earnings) | Q7 |
| 6 | Online Shopping (catalog, cart, checkout, seller, admin) | 5 |
| 7 | Food (restaurants, menu, orders, restaurant workspace, admin) + delivery tasks | 5, Q4 |
| 8 | Rides (fare rules, dispatch, tracking, rider workspace) | 5 |
| 9 | Buy & Sell, Local Shop (Q5), Chat | 1, Q5, Q10, Q11 |
| 10 | Emergency (Q9) | 1, Q9 |
| 11 | Admin completion: finance, refunds, settlements, admin users and RBAC, dynamic roles, content, moderation, reports | all |

---

## 10. Unresolved Questions

| # | Question | Conflict / evidence | Blocks |
|---|---|---|---|
| Q1 | Is **Mobile OTP** login required (PDF), or is email + password final (brief and implementation)? If OTP: as login, or only phone verification? | PDF vs `auth.service.js`; `RATE_LIMIT_OTP_*` reserved | A-05, A-06, S2 |
| Q2 | API prefix: does the Flutter app move to `/api/...`, or should the backend expose `/api/v1/...`? (Never both.) | Flutter calls `/v1/app/home-header`, `/v1/areas`, `/v1/notifications/unread-count` | NE-01, M-03, M-04, I-02 |
| Q3 | Is migration 002 applied to the live `parabandhu_seva` DB? Should admin-created (dynamic) roles be supported now? | README vs MAIN_DATABASE_PLAN.md; code ignores 002 | PA-01, PA-02, PA-04, L-08 – L-11 |
| Q4 | Is "delivery partner" the RIDER role (schema) or a new role (Flutter UI)? | delivery_tasks → rider_profiles; `registerDeliveryPartner` | F-34 – F-37, G-33 |
| Q5 | Is Local Shop a SELLER with location attributes (recommended) or a separate entity and role? Do local-shop orders reuse `orders`? | PDF module; no schema; in-memory Flutter state | G-54 – G-56 |
| Q6 | One restaurant per owner (Flutter) or many (schema)? | `restaurants.owner_id` not UNIQUE | G-36 – G-48 |
| Q7 | Payment gateway; cash/COD per module; commission % per module; cancellation and refund policy; delivery-fee formula; payout bank details; two-person approval for wallet adjustments | PDF revenue model has no rates | H-group, F-04, G-11, G-33, F-21 |
| Q8 | File storage (S3-compatible / local / other), KYC retention period, e-mail provider | none configured | M-01, D-02, A-01 |
| Q9 | Emergency: who acts on SOS, ambulance and blood requests (admin desk, partner role, external numbers only)? Where does facility data come from? | Flutter contract only | E-31 – E-40 |
| Q10 | Real-time: polling for the MVP, or WebSocket/SSE for chat and ride tracking? Push provider (FCM)? | none | J-group, F-26, F-28, NE-08 |
| Q11 | Buy & Sell: pre-approval or post-moderation? Any in-app payment between users? | PDF | G-57 – G-64 |
| Q12 | Do products have variants (size/colour)? Flutter `addToCart(variant)` has no schema support | cart_items has no variant | G-05 |
| Q13 | Per-role required document types; generic `user_role_documents` vs existing provider/rider document tables; do edits to verified fields need re-approval? | 2 of 6 roles have document tables | C-group, D-group, C-01 |
| Q14 | Are areas and home content admin-managed, and in which languages (bn/en/hi)? | Flutter sends Accept-Language "for admin content" | M-03 – M-05, K-06 – K-10 |
| Q15 | Advocate/doctor consultation modes: chat/audio/video in scope? Who provides calls? | Flutter `ConsultMode` vs DB `IN_PERSON|ONLINE` | F-16, E-22, E-28 |
| Q16 | Support: dedicated tickets, or SUPPORT chat conversations? | `conversation_type` has SUPPORT; no ticket table | J-group |
| Q17 | Who creates advertisements, and is there an admin broadcast-notification feature? | `ads.approve` exists; no creator flow | K-04, K-05 |
| Q18 | Keep both `/api/auth/me` and `/api/users/me` (recommended, documented split)? | D1 | none |
| Q19 | Is account self-deletion required (`users.status DELETED`, store policies)? | status exists, no endpoint | possible B-group addition |
| Q20 | New modules: keep mysql2 raw SQL (current) or adopt the Prisma client (schema present, unused)? | `prisma/` vs `src/services` | all stages |

Smaller items to confirm while implementing: ride start-OTP, review edit window, chat unblock, ride-tracking retention, report list for K-11, and the `ServiceInfoRepository.items(ServiceInfoPage)` content in Local Services (its purpose is not clear from the code).

