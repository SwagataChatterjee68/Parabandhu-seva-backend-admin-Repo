# PARA BANDHU SEVA: Existing API Inventory

> Audit date: 2026-12-09 · Scope: `backend/src` (Express 5, CommonJS, mysql2, Zod 4)
> Companion to [BACKEND_API_REQUIREMENTS.md](BACKEND_API_REQUIREMENTS.md) §3. IDs (`X-nn`) are shared by all four docs.
> This audit is read-only. No code, schema or data was changed.

## Status legend

| Column | Meaning |
|---|---|
| **Impl** | Route is registered and has a controller and service. |
| **Tested** | A backend test in `backend/tests/` calls the endpoint. |
| **Admin UI** | The Next.js admin panel (`admin-panel/src/lib/api/*`) calls it. |
| **Mobile** | The Flutter app (`Para-Bandhu-App/lib`) calls it. |
| **Verdict** | ✅ Correct · 🟡 Partial (works, but falls short of the requirement; see §Partial) |

**Mobile integration: 0 of the 13 app endpoints.** The Flutter `ApiClient` ([api_client.dart:30](../../Para-Bandhu-App/lib/core/network/api_client.dart)) supports only unauthenticated `GET`, sends no `Authorization` header, and calls three paths the backend does not serve: `/v1/app/home-header`, `/v1/areas` and `/v1/notifications/unread-count`. Every other repository is a `NotConnected*Repository` stub that throws `BackendNotConnectedException`.

Mount point: `app.use('/api', routes)` ([app.js:105](../backend/src/app.js)) → [routes/index.js:11-15](../backend/src/routes/index.js).

---

## 1. Health: `routes/health.routes.js`

| ID | Method | Endpoint | Purpose | Auth | Tables | Route | Tested | Admin UI | Mobile | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| EX-01 | GET | `/api/health` | Liveness | none | none | health.routes.js:7 | security, rateLimit, docs, adminRateLimit | ✅ client.js:187, health.js:10 | ❌ | ✅ |
| EX-02 | GET | `/api/health/db` | DB connectivity; returns 503 when the DB is down | none | none (`SELECT VERSION()`) | health.routes.js:10 | phase3 | ✅ client.js:57, health.js:13 | ❌ | ✅ |

## 2. App authentication: `routes/auth.routes.js` (JWT aud `pbs-app`)

| ID | Method | Endpoint | Purpose | Auth / limiter | Body | Response `data` | Tables | Route | Tested | Admin UI | Mobile | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| EX-03 | POST | `/api/auth/register` | Create account (CUSTOMER auto-assigned) and session in one transaction | none · `registerLimiter` | `{fullName, email, phone, password}` | 201 `{user, roles, activeRoles, tokens}`; 409 `ACCOUNT_EXISTS` | users, user_profiles, user_roles, roles, auth_sessions | auth.routes.js:11 | auth, factory | ❌ | ❌ | ✅ |
| EX-04 | POST | `/api/auth/login` | Email + password login | none · `appLoginLimiters` | `{email, password}` | `{user, roles, activeRoles, tokens}` | users, auth_sessions, user_roles, roles, *_profiles | auth.routes.js:12 | auth, security, rateLimit | ❌ | ❌ | ✅ |
| EX-05 | POST | `/api/auth/refresh` | Rotate refresh token; reuse detection | none · `refreshLimiter` | `{refreshToken}` | `{tokens}` | auth_sessions, users | auth.routes.js:13 | auth, adminSession, adminUsers | ❌ | ❌ | ✅ |
| EX-06 | POST | `/api/auth/logout` | Revoke current session | Bearer | none | `null` | auth_sessions | auth.routes.js:14 | auth | ❌ | ❌ | ✅ |
| EX-07 | POST | `/api/auth/logout-all` | Revoke all sessions | Bearer | none | `null` | auth_sessions | auth.routes.js:15 | auth | ❌ | ❌ | ✅ |
| EX-08 | GET | `/api/auth/me` | Current identity, roles and active roles | Bearer | none | `{user, roles, activeRoles}` | users, user_roles, roles, *_profiles | auth.routes.js:16 | auth, roles, admin, dynamicRoles | ❌ | ❌ | ✅ (overlaps EX-09, see note D1) |

## 3. App profile and roles: `routes/user.routes.js` (all `authenticateUser`, :11), `routes/role.routes.js`

| ID | Method | Endpoint | Purpose | Auth / guard | Body / params | Tables | Route | Tested | Admin UI | Mobile | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|---|
| EX-09 | GET | `/api/users/me` | Own profile | Bearer | none | users, user_profiles | user.routes.js:13 | auth, security | ❌ | ❌ | ✅ |
| EX-10 | PATCH | `/api/users/me` | Update own profile (strict object) | Bearer | `{fullName?, avatarUrl?, dateOfBirth?, gender?, bio?, preferredLanguage?}` | users, user_profiles | user.routes.js:14 | auth, security | ❌ | ❌ | ✅ |
| EX-11 | POST | `/api/users/me/password` | Change password; revokes other sessions | Bearer · `changePasswordLimiter` | `{currentPassword, newPassword}` | users, auth_sessions | user.routes.js:15 | auth, security | ❌ | ❌ | ✅ |
| EX-12 | GET | `/api/users/me/role-requests` | Own role states (PENDING / APPROVED / REJECTED / SUSPENDED) | Bearer | none | roles, user_roles, 6 profile tables | user.routes.js:16 | roles | ❌ | ❌ | ✅ |
| EX-13 | POST | `/api/users/me/role-requests` | Request a marketplace role (+ profile) | Bearer | `{roleKey, profile?}` | user_roles, provider/seller/employer/doctor/advocate/rider_profiles | user.routes.js:17 | roles, security, admin | ❌ | ❌ | 🟡 PA-02 |
| EX-14 | GET | `/api/users/me/roles/:roleKey` | Own role workspace and profile (role must be ACTIVE) | Bearer + `requireRole(:roleKey)` | `:roleKey` | matching profile table | user.routes.js:19-24 | roles, security | ❌ | ❌ | ✅ |
| EX-15 | GET | `/api/roles` | Public role catalog (policy and profile fields) | none | none | roles + `constants/rolePolicy.js` | role.routes.js:7 | roles, dynamicRoles | ❌ | ❌ | 🟡 PA-01 |

## 4. Admin panel: `routes/admin.routes.js` (JWT aud `pbs-admin`; `adminApiLimiter` on all, :25; `authenticateAdmin` from :36)

| ID | Method | Endpoint | Purpose | Permission | Params / body | Tables | Route | Tested | Admin UI | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| EX-16 | POST | `/api/admin/auth/login` | Admin login; sets HttpOnly refresh cookie | none · `adminLoginLimiters` | `{email, password}` | users, admin_users, admin_user_roles, admin_roles, admin_role_permissions, admin_permissions, auth_sessions, admin_audit_logs | admin.routes.js:29 | admin, adminSession, security, rateLimit | ✅ admin-auth.js:24 | ✅ |
| EX-17 | POST | `/api/admin/auth/refresh` | Rotate the cookie session (CSRF: `X-Requested-With` + Origin) | cookie · `requireTrustedOrigin` | cookie only | auth_sessions, admin tables | admin.routes.js:30 | adminSession | ✅ client.js:29 | ✅ |
| EX-18 | POST | `/api/admin/auth/logout` | Revoke the admin session | cookie | none | auth_sessions, admin_audit_logs | admin.routes.js:33 | admin, adminSession | ✅ admin-auth.js:54 | ✅ |
| EX-19 | GET | `/api/admin/auth/me` | Admin identity, roles and permissions | any admin | none | admin RBAC tables | admin.routes.js:38 | admin, adminSession, adminRateLimit | ✅ admin-auth.js:44 | ✅ |
| EX-20 | GET | `/api/admin/dashboard/summary` | Counts per section (sections filtered by permission) | any admin (per-section permissions, `constants/dashboardAccess.js`) | `?section` | users, service_listings, products, jobs, restaurants, food_orders, orders, payments, refunds, commissions, advertisements, … | admin.routes.js:42 | adminDashboard | ✅ dashboard.js:13 | ✅ (most counts are 0: no write APIs yet) |
| EX-21 | GET | `/api/admin/dashboard/trends` | Registration trends | any admin | `?days=7\|30\|90` | users | admin.routes.js:43 | adminDashboard | ✅ dashboard.js:20 | ✅ |
| EX-22 | GET | `/api/admin/users` | Search and list app users | `users.view` | `q, status, roleKey, registeredFrom/To, sort, page, pageSize` | users, user_roles, roles, user_profiles | admin.routes.js:46 | adminUsers | ✅ users.js:17 | ✅ |
| EX-23 | GET | `/api/admin/users/:publicId` | User detail | `users.view` | `:publicId` (UUID) | users, user_profiles, user_roles, roles, admin_users, auth_sessions, *_profiles | admin.routes.js:47 | adminUsers | ✅ users.js:24 | ✅ |
| EX-24 | POST | `/api/admin/users/:publicId/status` | Suspend or reactivate a user (revokes sessions; audited) | `users.manage` | `{status: SUSPENDED\|ACTIVE, reason}` | users, auth_sessions, admin_audit_logs | admin.routes.js:48 | adminUsers | ✅ users.js:31 | ✅ |
| EX-25 | GET | `/api/admin/role-requests` | Role-request queue | `roles.review` | `status, roleKey, q, page, pageSize` | 6 profile tables, users, roles | admin.routes.js:55 | admin, security, adminDashboard | ✅ role-requests.js:15 | ✅ |
| EX-26 | GET | `/api/admin/role-requests/:userPublicId/:roleKey` | Request detail | `roles.review` | path params | profile table, users | admin.routes.js:56 | admin, security | ✅ role-requests.js:18 | 🟡 PA-03 |
| EX-27 | POST | `/api/admin/role-requests/:userPublicId/:roleKey/decision` | APPROVE / REJECT / SUSPEND (transaction + audit) | `roles.review` | `{decision, note?}` | profile table, user_roles, admin_audit_logs | admin.routes.js:62 | roles, adminUsers, security | ✅ role-requests.js:34 | 🟡 PA-04 |
| EX-28 | GET | `/api/admin/audit-logs` | Audit trail | `audit_logs.view` | `action, page, pageSize` | admin_audit_logs | admin.routes.js:69 | admin, adminSession, security | ❌ (navigation.js:126 `available:false`) | 🟡 PA-05 |
| EX-29 | GET | `/api/admin/rbac/permissions` | Admin role → permission catalog | `requireSuperAdmin` | none | admin_roles, admin_permissions, admin_role_permissions | admin.routes.js:71 | admin, adminSession | ❌ (navigation.js:125 `available:false`) | 🟡 PA-06 |

Non-API routes: `GET /` (banner), `GET /api-docs` (Swagger UI), `GET /api-docs.json` (OpenAPI from `src/docs/openapi.js`).

---

## Totals

| Measure | Count |
|---|---|
| Registered `/api` endpoints | **29** |
| Implemented and covered by backend tests | 29 / 29 |
| ✅ Correct | **23** |
| 🟡 Partial | **6** (EX-13, EX-15, EX-26, EX-27, EX-28, EX-29) |
| Integrated into the admin panel | 14 / 16 admin+health endpoints (EX-01, 02, 16–27; not EX-28, 29) |
| Integrated into the mobile app | **0 / 13** app endpoints (EX-03 – EX-15) |

## Partial implementations (detail)

| ID | Endpoint | Gap | Evidence |
|---|---|---|---|
| PA-01 | `GET /api/roles` | Policy comes from the hard-coded `constants/rolePolicy.js`. The migration-002 columns (`roles.is_active`, `self_requestable`, `approval_required`, `profile_schema`, `sort_order`) are never read, so admin-created roles cannot appear. | grep of `backend/src` for `self_requestable\|profile_schema\|user_role_profiles` has 0 hits; dynamicRoles.test.js:81 only asserts that the columns *mirror* rolePolicy.js |
| PA-02 | `POST /api/users/me/role-requests` | Only the 6 fixed profile tables are supported. No document upload (rider and provider document tables exist but are unused). A PENDING application cannot be amended; only REJECTED can be resubmitted. Generic `user_role_profiles` (002) is unused. | role.service.js `requestRole`; README "Known limitations" |
| PA-03 | `GET /api/admin/role-requests/:u/:r` | The detail has no KYC documents, so the reviewer approves without evidence. | provider_documents and rider_documents are unused |
| PA-04 | `POST …/decision` | Suspending an EMPLOYER writes `REJECTED` ([rolePolicy.js:36](../backend/src/constants/rolePolicy.js)), but migration 002 added `SUSPENDED` to `employer_profiles` (dynamicRoles.test.js:378). Code and DB conflict. No per-document decisions. | |
| PA-05 | `GET /api/admin/audit-logs` | Filters only by `action`; no filtering by admin, target or date range. The admin panel page is not built. | admin.validators `auditLogQuery`; navigation.js:126 |
| PA-06 | `GET /api/admin/rbac/permissions` | Read-only (no role/permission management). Raw SQL sits in the controller instead of a service ([admin.controller.js:106-121](../backend/src/controllers/admin.controller.js)). No UI. | |

## Duplicates, inconsistencies and notes

| # | Finding | Recommendation |
|---|---|---|
| D1 | `GET /api/auth/me` (identity + roles) and `GET /api/users/me` (profile) overlap. They are not identical (different payloads) and both are tested. | Keep both, and document that `/auth/me` is session and role state while `/users/me` is the editable profile. Do not add a third "me". |
| D2 | Flutter uses a `/v1/...` prefix; the backend uses `/api/...`. | Decide in Q2. Do not add duplicate routes for both prefixes. |
| D3 | The README says migration 002 is applied to `parabandhu_seva`; `backend/docs/MAIN_DATABASE_PLAN.md` (2026-12-08) says it is not. | Verify with `schema_migrations` (Q3). |
| D4 | HTTP verbs: state changes use `POST …/status` or `…/decision` rather than PATCH. This is a deliberate, consistent action-style convention. | Keep the convention for new modules (see Requirements §1.4). |
| D5 | Response envelope `{success, message, data}` / `{success:false, message, code, details?}` and pagination `{items, pagination:{page,pageSize,total}}` are consistent across all 29 endpoints. | Mandatory for new endpoints. |
| D6 | Prisma 7 schema and baseline exist, but no request path uses Prisma (everything is mysql2 raw SQL). | Decide in Q20. |
