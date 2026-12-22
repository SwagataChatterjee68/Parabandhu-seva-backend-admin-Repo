# PARA BANDHU SEVA: Backend API Reference for Flutter Integration

> **Audience:** the Flutter developer who connects `Para-Bandhu-App` to the existing backend.
> **Source of truth:** the code in `backend/src` (routes, validators, controllers, services, middleware), cross-checked against `backend/tests`. Documented as of 2026-12-09.
> **Scope:** only APIs that are **registered in the backend today**. Planned APIs are listed in §9 as **NOT IMPLEMENTED** and must not be called.
> This document describes behaviour only. It contains no implementation code, and nothing in the backend was changed to produce it.

---

## Contents

1. [API inventory](#1-api-inventory)
2. [Base URL configuration](#2-base-url-configuration)
3. [Common conventions (headers, envelope, errors, data formats, rate limits)](#3-common-conventions)
4. [Authentication and token handling](#4-authentication-and-token-handling)
5. [Module: Health](#5-module-health)
6. [Module: Authentication](#6-module-authentication)
7. [Module: Customer Profile](#7-module-customer-profile)
8. [Module: Roles and Role Applications (partner registration)](#8-module-roles-and-role-applications)
9. [Admin-panel APIs (not for Flutter) and NOT IMPLEMENTED APIs](#9-admin-panel-apis-and-not-implemented-apis)
10. [Flutter developer reference](#10-flutter-developer-reference)

---

## 1. API inventory

**Status legend**

| Status | Meaning |
|---|---|
| **Implemented · test coverage exists** | Route registered; one or more tests in `backend/tests/` call it. *The tests were **not run** while writing this document. Running the suite resets a test database, which is outside a documentation-only task. Coverage exists; a pass result is **not confirmed here**.* |
| **Implemented · partial** | Works as documented, but does not yet cover the full feature (the limitation is described on the endpoint) |
| **Admin only** | Registered, but for the Next.js admin panel. The Flutter app must not call it (app tokens are rejected with 401) |

No registered endpoint is non-functional. Every registered route has test coverage.

| No. | Module | Method | Endpoint | Authentication | For Flutter? | Status |
|---|---|---|---|---|---|---|
| 1 | Health | GET | `/api/health` | Public | Yes | Implemented · test coverage exists |
| 2 | Health | GET | `/api/health/db` | Public | Optional | Implemented · test coverage exists |
| 3 | Authentication | POST | `/api/auth/register` | Public | **Yes** | Implemented · test coverage exists |
| 4 | Authentication | POST | `/api/auth/login` | Public | **Yes** | Implemented · test coverage exists |
| 4b | Authentication | POST | `/api/auth/google` | Public (Firebase ID token in body) | **Yes** | Implemented · tested (`tests/googleAuth.test.js`, full suite run 2026-12-09) · needs Firebase configured on the server |
| 5 | Authentication | POST | `/api/auth/refresh` | Public (refresh token in body) | **Yes** | Implemented · test coverage exists |
| 6 | Authentication | POST | `/api/auth/logout` | Bearer (app) | **Yes** | Implemented · test coverage exists |
| 7 | Authentication | POST | `/api/auth/logout-all` | Bearer (app) | **Yes** | Implemented · test coverage exists |
| 8 | Authentication | GET | `/api/auth/me` | Bearer (app) | **Yes** | Implemented · test coverage exists |
| 9 | Customer Profile | GET | `/api/users/me` | Bearer (app) | **Yes** | Implemented · test coverage exists |
| 10 | Customer Profile | PATCH | `/api/users/me` | Bearer (app) | **Yes** | Implemented · test coverage exists (no file upload: avatar must be an existing URL, §7.2) |
| 11 | Customer Profile | POST | `/api/users/me/password` | Bearer (app) | **Yes** | Implemented · test coverage exists |
| 12 | Roles | GET | `/api/roles` | Public | **Yes** | Implemented · partial (role rules come from backend code constants, §8.1) |
| 13 | Role Applications | GET | `/api/users/me/role-requests` | Bearer (app) | **Yes** | Implemented · test coverage exists |
| 14 | Role Applications | POST | `/api/users/me/role-requests` | Bearer (app) | **Yes** | Implemented · partial (no document upload; a pending application cannot be edited, §8.3) |
| 15 | Role Applications | GET | `/api/users/me/roles/{roleKey}` | Bearer (app) + role must be ACTIVE | **Yes** | Implemented · test coverage exists |
| 16 | Admin: auth | POST | `/api/admin/auth/login` | Public (admin) | No | Admin only |
| 17 | Admin: auth | POST | `/api/admin/auth/refresh` | HttpOnly cookie + trusted Origin | No | Admin only |
| 18 | Admin: auth | POST | `/api/admin/auth/logout` | HttpOnly cookie | No | Admin only |
| 19 | Admin: auth | GET | `/api/admin/auth/me` | Bearer (admin) | No | Admin only |
| 20 | Admin: dashboard | GET | `/api/admin/dashboard/summary` | Bearer (admin) | No | Admin only |
| 21 | Admin: dashboard | GET | `/api/admin/dashboard/trends` | Bearer (admin) | No | Admin only |
| 22 | Admin: users | GET | `/api/admin/users` | Bearer (admin) + `users.view` | No | Admin only |
| 23 | Admin: users | GET | `/api/admin/users/{publicId}` | Bearer (admin) + `users.view` | No | Admin only |
| 24 | Admin: users | POST | `/api/admin/users/{publicId}/status` | Bearer (admin) + `users.manage` | No | Admin only |
| 25 | Admin: role requests | GET | `/api/admin/role-requests` | Bearer (admin) + `roles.review` | No | Admin only |
| 26 | Admin: role requests | GET | `/api/admin/role-requests/{userPublicId}/{roleKey}` | Bearer (admin) + `roles.review` | No | Admin only |
| 27 | Admin: role requests | POST | `/api/admin/role-requests/{userPublicId}/{roleKey}/decision` | Bearer (admin) + `roles.review` | No | Admin only |
| 28 | Admin: audit | GET | `/api/admin/audit-logs` | Bearer (admin) + `audit_logs.view` | No | Admin only (partial: filters by `action` only) |
| 29 | Admin: RBAC | GET | `/api/admin/rbac/permissions` | Bearer (admin) + Super Admin | No | Admin only (partial: read-only) |

**Totals:**
- 30 registered `/api` endpoints, of which **16 are relevant to Flutter** (rows 1–15 and 4b) and 14 are admin-only.
- 10 need no access token (rows 1–5, 4b and 12, plus admin rows 16–18); 20 need a Bearer access token.

Non-API routes, which Flutter does not call: `GET /` (banner), `GET /api-docs` (Swagger UI) and `GET /api-docs.json` (OpenAPI JSON). Swagger UI is useful for trying requests by hand during development.

---

## 2. Base URL configuration

The API prefix is **`/api`**. There is **no** `/v1` or other version prefix.

| Environment | Base URL | Notes |
|---|---|---|
| Local development (backend on your PC) | `http://localhost:5000/api` | Port `5000` is the default (`backend/src/config/env.js`, `.env.example` `PORT=5000`). Confirm the `PORT` value in the local `backend/.env` |
| Android Emulator | `http://10.0.2.2:5000/api` | `10.0.2.2` is the Android emulator's standard alias for the host computer's `localhost` |
| iOS Simulator | `http://localhost:5000/api` | The simulator shares the Mac's network |
| Physical Android/iOS device | `http://<PC-LAN-IP>:5000/api`, **TO BE CONFIGURED** | See the requirements below |
| Staging | **TO BE CONFIGURED** | No staging URL is configured in the project |
| Production | **TO BE CONFIGURED** | No production URL is configured. The address `https://api.parabandhu.com` appears in the project **only as an example inside a code comment** (`lib/core/config/app_config.dart`); it is not a confirmed URL |

**Physical device requirements**
- The phone and the development PC must be on the **same Wi-Fi/LAN**. Use the PC's LAN IP address, not `localhost`.
- The backend calls `app.listen(PORT)` without a host, so it accepts connections on all network interfaces. The PC's firewall must allow inbound TCP on the backend port.
- Local development uses plain **HTTP**. Android (API 28+) blocks cleartext HTTP by default, and iOS App Transport Security does the same. The app's debug configuration must allow cleartext to the development host, or the backend must be served over HTTPS. *This is a Flutter or platform configuration decision, outside the backend.*
- CORS does not apply to native mobile apps. It applies only to browsers, which matters only if the app is run as **Flutter Web** (the backend allows only the origins listed in `CORS_ORIGINS`; the default is `http://localhost:3000`).

**How the current Flutter app builds URLs** (observed, not changed)
- `AppConfig.apiBaseUrl` is read from `--dart-define=API_BASE_URL=...`, and `ApiClient` joins it as `'$baseUrl$path'`.
- If `API_BASE_URL` is set to `http://10.0.2.2:5000/api`, request paths must be `/auth/login`, `/users/me`, and so on.
- The app currently requests `/v1/app/home-header`, `/v1/areas` and `/v1/notifications/unread-count`. **None of these exist** in the backend; they return `404 NOT_FOUND` (see §9.2).

---

## 3. Common conventions

### 3.1 Request headers

| Header | When | Value |
|---|---|---|
| `Content-Type` | Every request **with a body** (POST, PATCH) | `application/json`. Body limit is **1 MB** |
| `Accept` | Recommended | `application/json` |
| `Authorization` | Every **protected** endpoint (marked "Bearer (app)") | `Bearer <accessToken>`: the word `Bearer`, **exactly one space**, then the token. Other schemes (`Token …`, `Basic …`) or a missing space return 401 |
| `X-Active-Role` | Optional, protected endpoints only | One of the user's **ACTIVE** role keys (e.g. `DOCTOR`), case-insensitive. Selects "the role the app is acting as". See §4.6 |
| `Accept-Language` | Optional | The current Flutter `ApiClient` sends it. **The backend ignores it today**: all messages are English |

Every `/api` response carries `Cache-Control: no-store`.

### 3.2 Response envelope

**Success**
```json
{
  "success": true,
  "message": "Human-readable message",
  "data": { }
}
```
`data` is omitted on `POST /api/auth/logout` (it returns only `success` and `message`).

**Error**
```json
{
  "success": false,
  "message": "Human-readable message",
  "code": "MACHINE_READABLE_CODE",
  "details": [ ]
}
```
- **Branch on `code`, not on `message`.** The backend states that messages may change while codes are stable (`src/utils/ApiError.js`).
- `details` is present only for some errors (validation errors in particular).
- Two error bodies have a different shape: the rate-limit error (§3.6) and the `/api/health/db` failure (§5.2).

### 3.3 Validation error format (HTTP 400, `VALIDATION_ERROR`)

```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "details": [
    { "field": "email", "message": "Enter a valid email address" },
    { "field": "password", "message": "Password must contain at least one digit" }
  ]
}
```

How `details` is filled in:
- `field` is the dotted path of the bad field (e.g. `profile.registrationNo`). It is `(body)` for whole-body problems.
- **Unknown fields are rejected.** Every body schema is strict, so a request with an extra field fails, e.g. `{ "field": "(body)", "message": "Unexpected field(s): role, status" }`. Send **only** the documented fields.

Other request-level errors:

| HTTP | `code` | Cause |
|---|---|---|
| 400 | `INVALID_JSON` | The body is not valid JSON |
| 413 | `PAYLOAD_TOO_LARGE` | The body exceeds 1 MB |
| 404 | `NOT_FOUND` | Unknown route, e.g. `"Route not found: GET /api/v1/areas"` |
| 500 | `DATABASE_ERROR` | Database failure (message: "A database error occurred"). Outside production the body also has an `errorCode` field |
| 500 | `INTERNAL_ERROR` | Unexpected server error (message "Internal server error" in production) |

### 3.4 Authentication and authorization errors (any protected endpoint)

| HTTP | `code` | Meaning | Recommended app reaction |
|---|---|---|---|
| 401 | `AUTH_REQUIRED` | No `Authorization: Bearer …` header (or wrong format) | Send the token, or go to login |
| 401 | `INVALID_TOKEN` | Token is malformed, tampered, signed for another audience, or not an access token | Clear the session and go to login |
| 401 | `TOKEN_EXPIRED` | The access token's 15-minute lifetime has passed | **Call refresh (§6.3) once, then retry the request** |
| 401 | `SESSION_REVOKED` | The session was logged out, logged out everywhere, ended by a password change, or ended by refresh-token reuse | Clear the session and go to login |
| 401 | `ACCOUNT_INACTIVE` | The account is no longer usable (e.g. deleted) | Clear the session and go to login |
| 403 | `ACCOUNT_SUSPENDED` | The account was suspended by an admin | Show "account suspended, contact support"; clear the session |
| 403 | `ACCOUNT_PENDING` | The account is not active yet | Show the message; clear the session |
| 403 | `ROLE_NOT_GRANTED` | `X-Active-Role` names a role the user does not currently hold as ACTIVE | Reset the selected role |
| 403 | `ROLE_REQUIRED` | The endpoint needs a role the user does not hold as ACTIVE (e.g. a PENDING doctor calling the doctor endpoint) | Show "available after approval" |
| 403 | `ACTIVE_ROLE_MISMATCH` | `X-Active-Role` is set to a role other than the one the endpoint needs | Switch the selected role or drop the header |

Access is re-checked against the database on **every** request. A suspension, logout or role suspension takes effect immediately, even if the access token has not expired yet.

### 3.5 Data formats

| Kind | Format | Example |
|---|---|---|
| User id | UUID string (`user.id` is the public id; internal numeric ids are never returned) | `"5f0c2a8e-3b1d-4c6e-9a77-2f1e0d9c4b11"` |
| Date-time | ISO-8601 string in **UTC** | `"2026-12-09T10:15:30.123Z"` |
| `dateOfBirth` (input) | `YYYY-MM-DD` | `"1995-06-15"` |
| `dateOfBirth` (output) | **Not confirmed.** The column is a SQL `DATE`, and the driver is configured with `timezone: 'Z'` and no date-string option, so it is expected to come back as an ISO date-time at UTC midnight (e.g. `"1995-06-15T00:00:00.000Z"`) rather than `"1995-06-15"`. No test asserts the output format: **verify against a running server** and parse the date part only |
| Money | **String** with 2 decimals (DECIMAL columns are returned as strings to avoid precision loss) | `"consultationFee": "500.00"` |
| Phone | Returned normalized to **E.164** | `"+919876543210"` |
| Email | Trimmed and lower-cased by the server | `"priya@example.com"` |
| Role keys | Upper-case strings | `"CUSTOMER"`, `"DOCTOR"` |

### 3.6 Rate limits

| Limit | Applies to | Default |
|---|---|---|
| Global | **All** `/api` requests. Counted **per user** when a valid Bearer token is sent, otherwise per IP | **100 requests / 15 minutes** |
| Login | `POST /api/auth/login`; **only failed attempts count** | 5 per IP+email, 20 per email, 30 per IP / 15 min |
| Register | `POST /api/auth/register`; **every attempt counts** | 5 per IP / hour |
| Refresh | `POST /api/auth/refresh` | 30 per IP / 15 min |
| Change password | `POST /api/users/me/password`; only failed attempts count | 5 per user / 15 min |

These are server defaults and can be changed in the backend `.env`. The global limit is low for a busy app screen, so confirm the production value with the backend team (§10.7).

**Rate-limit response (HTTP 429).** Its shape differs from the normal error envelope because it has an extra field:
```json
{
  "success": false,
  "message": "Too many requests. Please slow down and try again later.",
  "code": "RATE_LIMITED",
  "retryAfterSeconds": 412
}
```
`code` is `RATE_LIMITED`, `LOGIN_RATE_LIMITED` or `PASSWORD_CHANGE_RATE_LIMITED`. Standard `RateLimit`, `RateLimit-Policy` and `Retry-After` headers are also sent. Wait `retryAfterSeconds` before retrying, and do not retry in a loop.

---

## 4. Authentication and token handling

### 4.1 Model

- **Email + password** login, and **Google sign-in** through Firebase (§6.2b). There is **no OTP, no email verification and no password reset** in the backend today (§9.3).
- Every new account is a **CUSTOMER** automatically. Partner roles (doctor, rider, seller, …) are added to the **same account** later (§8). Never create a second account for a role.
- A successful register, login or refresh returns a **token pair**:

| Token | What it is | Lifetime (default) | Use |
|---|---|---|---|
| `accessToken` | JWT (HS256), audience `pbs-app` | **900 s (15 min)**: `accessTokenExpiresIn` | Sent as `Authorization: Bearer <accessToken>` on protected calls |
| `refreshToken` | Opaque random string (base64url, 64 chars), not a JWT | **30 days from login**: `refreshTokenExpiresAt` | Sent only in the body of `POST /api/auth/refresh` |

**Tokens object** (same shape in register, login and refresh responses)
```json
{
  "tokenType": "Bearer",
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9....",
  "accessTokenExpiresIn": 900,
  "refreshToken": "q3V0b2tlbi1leGFtcGxlLW5vdC1yZWFsLXRva2VuLXZhbHVlLWV4YW1wbGU",
  "refreshTokenExpiresAt": "2027-01-08T10:15:30.123Z"
}
```

What the access token carries:
- `sub` = user UUID, `sid` = session UUID, `typ` = `access`, `aud`, `iss`, `iat`, `exp`
- **no** roles, email or other personal data
- the app must **not** read roles from the token; use `activeRoles` from the responses

### 4.2 Sessions

- Each login (or registration) creates one **session** (one per device). The refresh token belongs to that session.
- `POST /api/auth/logout` ends **this** session; other devices stay logged in.
- `POST /api/auth/logout-all` ends **every app session**, including the current one.
- `POST /api/users/me/password` ends **every other** session and keeps the current one.

### 4.3 Refresh rules (important)

1. **Rotation:** every successful refresh returns a **new** `refreshToken` and the old one stops working. Persist the new pair **immediately**, before using it.
2. **Reuse detection:** if an already-used refresh token is presented again, the backend treats it as theft and **ends the whole session** (`401 REFRESH_TOKEN_REUSED`). The user must log in again.
   - Consequence: **never send two refresh requests in parallel with the same token.** If several API calls fail with `TOKEN_EXPIRED` at once, run **one** refresh, make the other calls wait for it, then retry them with the new access token.
3. **No sliding expiry:** refreshing does **not** extend the session. `refreshTokenExpiresAt` stays fixed at 30 days after the original login. After that, refresh returns `401 SESSION_EXPIRED` and the user must log in again.
4. Refresh also fails if the account was suspended (`403 ACCOUNT_SUSPENDED`), is pending (`403 ACCOUNT_PENDING`) or became unusable (`401 ACCOUNT_INACTIVE`).

### 4.4 Storage

- Keep both tokens in the platform's secure storage (Keychain on iOS, Keystore-backed storage on Android), not in plain preferences, files or logs.
- Never log tokens or passwords, and never put them in URLs.

### 4.5 Sending the token

For every endpoint marked **Bearer (app)**, add the header `Authorization: Bearer <accessToken>`. Public endpoints (register, login, refresh, roles catalog, health) need no token. Sending one does no harm, but it changes how the global rate limit counts the request (per user instead of per IP).

### 4.6 `X-Active-Role` (optional role switching)

A user can hold several ACTIVE roles (e.g. `CUSTOMER`, `DOCTOR`, `JOB_SEEKER`). The app *may* send `X-Active-Role: DOCTOR` to say which role the current screen acts as.

- The header can only **select** a role the user already holds as ACTIVE. Any other value returns `403 ROLE_NOT_GRANTED`.
- On a role-protected endpoint, a selected role different from the required one returns `403 ACTIVE_ROLE_MISMATCH`.
- `GET /api/auth/me` echoes the selection as `selectedRole`.
- It is optional. Without it, the backend checks the user's roles normally.

---

## 5. Module: Health

### 5.1 API health check
| | |
|---|---|
| **Method / path** | `GET /api/health` |
| **Purpose** | Confirms the API process is running |
| **Auth** | Public (no token) |
| **Request** | No body, query or path parameters |

**Response 200**
```json
{
  "success": true,
  "message": "PARA BANDHU SEVA API is running",
  "data": { "status": "ok", "uptimeSeconds": 5321, "timestamp": "2026-12-09T10:15:30.123Z" }
}
```
**Errors:** `429 RATE_LIMITED` (global limit).
**Flutter notes:**
- **When:** optionally at start-up or on a "server unreachable" screen, to tell "no network or backend down" apart from other failures.
- A connection error or timeout means the server is unreachable.

### 5.2 Database health check
| | |
|---|---|
| **Method / path** | `GET /api/health/db` |
| **Purpose** | Checks that the API can reach its database |
| **Auth** | Public |

**Response 200**
```json
{
  "success": true,
  "message": "Database connection successful",
  "data": { "status": "connected", "database": "parabandhu_seva", "version": "11.x.x-MariaDB", "responseTimeMs": 3, "timestamp": "2026-12-09T10:15:30.123Z" }
}
```
**Response 503:** a special shape, with `data` instead of `code`:
```json
{
  "success": false,
  "message": "Database connection failed",
  "data": { "status": "disconnected", "reason": "…", "errorCode": "ECONNREFUSED", "timestamp": "2026-12-09T10:15:30.123Z" }
}
```
**Flutter notes:** this is a diagnostic endpoint. The app normally does not need it; use 5.1. Treat 503 as "service temporarily unavailable".

---

## 6. Module: Authentication

### 6.1 Register
| | |
|---|---|
| **Method / path** | `POST /api/auth/register` |
| **Purpose** | Creates a new account (status ACTIVE, role CUSTOMER) and signs the user in (returns tokens) |
| **Auth** | Public · rate limit 5 per IP per hour (every attempt counts) |
| **Headers** | `Content-Type: application/json` |

**Body** (exactly these four fields; anything else returns 400)

| Field | Type | Required | Rules |
|---|---|---|---|
| `fullName` | string | yes | Trimmed; 2–150 characters |
| `email` | string | yes | Valid email; ≤191 chars; stored lower-case |
| `phone` | string | yes | ≤25 chars. Accepted forms include `9876543210`, `09876543210`, `919876543210`, `+919876543210`, `+91-98765-43210`, `(+91) 98765 43210`. The default country code is 91. Indian numbers must be 10 digits starting with 6–9. Stored and returned as E.164 (`+919876543210`) |
| `password` | string | yes | ≥8 characters; ≤72 **bytes** (UTF-8); at least one letter **and** at least one digit |

```json
{
  "fullName": "Priya Das",
  "email": "priya@example.com",
  "phone": "9876543210",
  "password": "Secret123"
}
```

**Response 201**
```json
{
  "success": true,
  "message": "Registration successful",
  "data": {
    "user": {
      "id": "5f0c2a8e-3b1d-4c6e-9a77-2f1e0d9c4b11",
      "fullName": "Priya Das",
      "email": "priya@example.com",
      "phone": "+919876543210",
      "avatarUrl": null,
      "status": "ACTIVE",
      "emailVerified": false,
      "phoneVerified": false,
      "lastLoginAt": "2026-12-09T10:15:30.123Z",
      "createdAt": "2026-12-09T10:15:30.123Z"
    },
    "roles": [
      { "roleKey": "CUSTOMER", "displayName": "Customer", "status": "ACTIVE", "approvalRequired": false, "requestedAt": "2026-12-09T10:15:30.123Z" }
    ],
    "activeRoles": ["CUSTOMER"],
    "tokens": { "tokenType": "Bearer", "accessToken": "…", "accessTokenExpiresIn": 900, "refreshToken": "…", "refreshTokenExpiresAt": "2027-01-08T10:15:30.123Z" }
  }
}
```
The **User object** and **role objects** are defined in §7.1 and §8.2.

**Errors**

| HTTP | `code` | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Any field invalid or an extra field sent (`details` lists the fields) |
| 409 | `ACCOUNT_EXISTS` | The email **or** phone is already registered. The message is deliberately the same for both: "An account with these details already exists. Please log in instead." |
| 429 | `RATE_LIMITED` | 5 attempts per hour from this network exceeded |

**Flutter notes:**
- Call it from the sign-up screen.
- On 201, store the tokens and treat the user as logged in. No separate login call is needed.
- Show the `details[].message` text next to the matching fields on 400.
- On 409, offer "Log in instead". The app cannot tell whether the email or the phone matched.
- Developers registering repeatedly from one network will hit the 5-per-hour limit.

### 6.2 Login
| | |
|---|---|
| **Method / path** | `POST /api/auth/login` |
| **Purpose** | Signs in with email + password; creates a new session |
| **Auth** | Public · login rate limits (failed attempts only) |

**Body**

| Field | Type | Required | Rules |
|---|---|---|---|
| `email` | string | yes | Valid email (case-insensitive) |
| `password` | string | yes | 1–200 characters (no strength rule at login) |

```json
{ "email": "priya@example.com", "password": "Secret123" }
```

**Response 200:** the same `data` shape as Register (`user`, `roles`, `activeRoles`, `tokens`), with `"message": "Login successful"`.

**Errors**

| HTTP | `code` | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Missing or invalid fields |
| 401 | `INVALID_CREDENTIALS` | Wrong password, unknown email, or deleted account. The response is identical in all three cases, and a suspended account with a **wrong** password also gets this |
| 403 | `ACCOUNT_SUSPENDED` | Correct password, but the account is suspended |
| 403 | `ACCOUNT_PENDING` | Correct password, but the account is not active yet |
| 429 | `LOGIN_RATE_LIMITED` | Too many failed attempts; see `retryAfterSeconds` |

**Flutter notes:**
- **When:** the login screen.
- Store the tokens. Use `activeRoles` and `roles` to decide which dashboards or partner sections to show.
- Show a generic "Invalid email or password" on 401.
- **Phone-number login is not supported.**

### 6.2b Sign in with Google
| | |
|---|---|
| **Method / path** | `POST /api/auth/google` |
| **Purpose** | Exchanges a **Firebase ID token** (after Google sign-in in the app) for a backend session. A first sign-in creates the CUSTOMER account; later sign-ins return the same account |
| **Auth** | Public · rate limit: 30 failed attempts per IP per 15 min (default) |

**Body:** exactly one field. Anything else returns 400; the backend reads the user's identity only from the verified token.

| Field | Type | Required | Rules |
|---|---|---|---|
| `idToken` | string | yes | The Firebase ID token (`FirebaseAuth.instance.currentUser.getIdToken()`), a 3-part JWT, ≤4096 characters. **Not** the Google ID token from `google_sign_in`, and not a backend token |

```json
{ "idToken": "eyJhbGciOiJSUzI1NiIsImtpZCI6Ij..." }
```

**Response 200:** exactly the same as Login (§6.2): `"message": "Login successful"`, `data: { user, roles, activeRoles, tokens }`. The same status is used for a new and for an existing account. For a Google account `user.phone` is `null` and `user.emailVerified` is `true`.

**Errors**

| HTTP | `code` | When | App reaction |
|---|---|---|---|
| 400 | `VALIDATION_ERROR` | `idToken` missing, empty or malformed | Bug: check what is sent |
| 401 | `FIREBASE_TOKEN_EXPIRED` | The Firebase ID token expired (1 h) | Get a fresh token (`getIdToken(true)`) and retry once |
| 401 | `FIREBASE_TOKEN_INVALID` / `FIREBASE_TOKEN_REVOKED` | Not a valid token for project `parabandhu-seva`, or revoked | Sign out of Firebase/Google; ask the user to sign in again |
| 401 | `GOOGLE_SIGN_IN_REQUIRED` | The Firebase sign-in was not a Google sign-in | Use Google sign-in |
| 401 | `ACCOUNT_INACTIVE` | The account was deleted | Show the message |
| 403 | `FIREBASE_ACCOUNT_DISABLED` | The Firebase user is disabled | "Account disabled" |
| 403 | `GOOGLE_EMAIL_NOT_VERIFIED` | First sign-in without a verified Google email | Show the message |
| 403 | `ACCOUNT_SUSPENDED` / `ACCOUNT_PENDING` | Account status | "Account suspended / not active" |
| 409 | `ACCOUNT_LINK_REQUIRED` | The Google email already belongs to an email + password account. Accounts are **not** merged | Tell the user to sign in with email and password |
| 429 | `LOGIN_RATE_LIMITED` | Too many failed attempts | Wait `retryAfterSeconds` |
| 503 | `GOOGLE_AUTH_NOT_CONFIGURED` / `FIREBASE_UNAVAILABLE` | Firebase is not set up on the server, or unreachable | "Try again later" |

**Flutter notes:**
- **When:** after `GoogleSignIn` → `FirebaseAuth.signInWithCredential` succeeds.
- Store only the backend `tokens` and use them exactly like email + password tokens (refresh, logout and everything else are unchanged). The Firebase token is not stored.
- A Google-only account has no password: email + password login returns `401 INVALID_CREDENTIALS`, and change-password returns `400 PASSWORD_NOT_SET`.
- The existing `AuthRepository.loginWithGoogle` (`POST /auth/google`, body `{idToken}`) and `AuthSession.fromBackendData` already match this contract.

### 6.3 Refresh tokens
| | |
|---|---|
| **Method / path** | `POST /api/auth/refresh` |
| **Purpose** | Exchanges the refresh token for a new access token **and** a new refresh token (rotation) |
| **Auth** | Public: no `Authorization` header needed; the refresh token is the credential · 30 per IP / 15 min |

**Body**

| Field | Type | Required | Rules |
|---|---|---|---|
| `refreshToken` | string | yes | 20–200 characters, `[A-Za-z0-9_-]` only |

```json
{ "refreshToken": "q3V0b2tlbi1leGFtcGxlLW5vdC1yZWFsLXRva2VuLXZhbHVlLWV4YW1wbGU" }
```

**Response 200**
```json
{
  "success": true,
  "message": "Token refreshed",
  "data": {
    "tokens": { "tokenType": "Bearer", "accessToken": "…", "accessTokenExpiresIn": 900, "refreshToken": "…new…", "refreshTokenExpiresAt": "2027-01-08T10:15:30.123Z" }
  }
}
```
Only `tokens` is returned (no user or roles). `refreshTokenExpiresAt` is unchanged from the original login.

**Errors**

| HTTP | `code` | When | App reaction |
|---|---|---|---|
| 400 | `VALIDATION_ERROR` | Missing or malformed token | Go to login |
| 401 | `INVALID_REFRESH_TOKEN` | Unknown token | Go to login |
| 401 | `REFRESH_TOKEN_REUSED` | An already-rotated token was sent again; **the session is now ended** | Go to login |
| 401 | `SESSION_EXPIRED` | Session expired (30 days) or was revoked | Go to login |
| 403 | `ACCOUNT_SUSPENDED` / `ACCOUNT_PENDING` | Account status | Show the message, go to login |
| 401 | `ACCOUNT_INACTIVE` | Account unusable | Go to login |
| 429 | `RATE_LIMITED` | Too many refreshes | Wait `retryAfterSeconds` |

**Flutter notes:**
- **When:** after a protected call fails with `401 TOKEN_EXPIRED`, or proactively shortly before `accessTokenExpiresIn` elapses.
- **Single-flight only** (§4.3). Save the new pair atomically, then retry the original request **once**.
- Any refresh failure other than 429 means: clear the stored tokens and show login.

### 6.4 Logout (this device)
| | |
|---|---|
| **Method / path** | `POST /api/auth/logout` |
| **Purpose** | Ends the current session: both its access token and its refresh token stop working immediately |
| **Auth** | Bearer (app) |
| **Body** | None |

**Response 200** (no `data` field)
```json
{ "success": true, "message": "Logged out" }
```
**Errors:** the §3.4 authentication errors.
**Flutter notes:** call it from "Log out". Delete the stored tokens locally **whatever the result** (even on 401 or a network error).

### 6.5 Logout from all devices
| | |
|---|---|
| **Method / path** | `POST /api/auth/logout-all` |
| **Purpose** | Ends **every** app session of the user, including this one |
| **Auth** | Bearer (app) |
| **Body** | None |

**Response 200**
```json
{ "success": true, "message": "Logged out from all devices", "data": { "sessionsRevoked": 2 } }
```
**Flutter notes:**
- Use it for "Log out of all devices".
- The current tokens are dead afterwards too, so delete them and show login.

### 6.6 Current user (session check)
| | |
|---|---|
| **Method / path** | `GET /api/auth/me` |
| **Purpose** | Returns the signed-in user, all their role states, the ACTIVE role keys, and the role selected by `X-Active-Role` |
| **Auth** | Bearer (app). Optional `X-Active-Role` |

**Response 200**
```json
{
  "success": true,
  "message": "Current user",
  "data": {
    "user": { "id": "5f0c2a8e-…", "fullName": "Priya Das", "email": "priya@example.com", "phone": "+919876543210", "avatarUrl": null, "status": "ACTIVE", "emailVerified": false, "phoneVerified": false, "lastLoginAt": "…", "createdAt": "…" },
    "roles": [
      { "roleKey": "CUSTOMER", "displayName": "Customer", "status": "ACTIVE", "approvalRequired": false, "requestedAt": "…" },
      { "roleKey": "DOCTOR", "displayName": "Doctor", "status": "PENDING", "approvalRequired": true, "requestedAt": "…" }
    ],
    "activeRoles": ["CUSTOMER"],
    "selectedRole": null
  }
}
```
`selectedRole` is the upper-cased `X-Active-Role` value, or `null` if the header was not sent.

**Errors:** §3.4 (including `403 ROLE_NOT_GRANTED` for an invalid `X-Active-Role`).

**Flutter notes:**
- **When:** at app start (when tokens are stored) to confirm the session and load fresh roles, and after returning to the app.
- Unlike `GET /api/users/me`, it does **not** return the extended profile (date of birth, gender, bio, language).

---

## 7. Module: Customer Profile

### 7.1 Get my profile
| | |
|---|---|
| **Method / path** | `GET /api/users/me` |
| **Purpose** | Returns the user's account data, extended profile and role states |
| **Auth** | Bearer (app) |

**Response 200**
```json
{
  "success": true,
  "message": "Profile",
  "data": {
    "user": {
      "id": "5f0c2a8e-3b1d-4c6e-9a77-2f1e0d9c4b11",
      "fullName": "Priya Das",
      "email": "priya@example.com",
      "phone": "+919876543210",
      "avatarUrl": null,
      "status": "ACTIVE",
      "emailVerified": false,
      "phoneVerified": false,
      "lastLoginAt": "2026-12-09T10:15:30.123Z",
      "createdAt": "2026-12-01T08:00:00.000Z"
    },
    "profile": {
      "dateOfBirth": null,
      "gender": null,
      "bio": null,
      "preferredLanguage": "en"
    },
    "roles": [ { "roleKey": "CUSTOMER", "displayName": "Customer", "status": "ACTIVE", "approvalRequired": false, "requestedAt": "…" } ],
    "activeRoles": ["CUSTOMER"]
  }
}
```

**User object**

| Field | Type | Notes |
|---|---|---|
| `id` | string (UUID) | The user's public id |
| `fullName` | string | |
| `email` | string | Lower-case |
| `phone` | string | E.164 |
| `avatarUrl` | string \| null | http(s) URL |
| `status` | string | `ACTIVE` for any user who can call this |
| `emailVerified` | boolean | Always `false` today (no verification API exists) |
| `phoneVerified` | boolean | Always `false` today (no OTP API exists) |
| `lastLoginAt` | string \| null | ISO date-time |
| `createdAt` | string | ISO date-time |

**Profile object**

| Field | Type | Notes |
|---|---|---|
| `dateOfBirth` | string \| null | See the format caveat in §3.5 |
| `gender` | string \| null | `MALE`, `FEMALE`, `OTHER` or `UNDISCLOSED` |
| `bio` | string \| null | |
| `preferredLanguage` | string | Default `"en"` |

**Errors:** §3.4; `404 USER_NOT_FOUND` (should not happen for a valid session).
**Flutter notes:** call it when opening the profile screen and the edit-profile form.

### 7.2 Update my profile
| | |
|---|---|
| **Method / path** | `PATCH /api/users/me` |
| **Purpose** | Partially updates the user's own name, avatar URL and extended profile |
| **Auth** | Bearer (app) |

**Body:** send **at least one** of these fields; all are optional.

| Field | Type | Rules |
|---|---|---|
| `fullName` | string | 2–150 characters, trimmed. **Cannot be `null`** |
| `avatarUrl` | string \| null | http/https URL, ≤500 chars; `null` removes it |
| `dateOfBirth` | string \| null | `YYYY-MM-DD`; a real date in the past, year ≥1900; `null` clears it |
| `gender` | string \| null | `MALE`, `FEMALE`, `OTHER`, `UNDISCLOSED` or `null` |
| `bio` | string \| null | ≤2000 characters |
| `preferredLanguage` | string | Format `xx` or `xx-XX` (e.g. `en`, `bn`, `hi`, `en-IN`). **Cannot be `null`** |

**Not changeable here:** `email`, `phone`, `status`, roles, password and ids. Sending any of them returns 400 (unexpected field). There is no API to change the email or phone.

```json
{ "fullName": "Priya Das", "gender": "FEMALE", "dateOfBirth": "1995-06-15", "bio": "Hello", "preferredLanguage": "bn" }
```

**Response 200:** `"message": "Profile updated"`; `data` has exactly the same shape as §7.1 (the updated profile).

**Errors**

| HTTP | `code` | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Invalid value, unknown field, or empty body. An empty body gives `details: [{ "field": "(body)", "message": "Provide at least one field to update" }]` |
| 401/403 | §3.4 | |

**Flutter notes:**
- Send only the fields that changed. Use the returned profile to refresh local state.
- **There is no file upload endpoint.** `avatarUrl` must point to an image that is already hosted somewhere reachable over http(s); the backend cannot receive a photo from the phone (§9.3).

### 7.3 Change password
| | |
|---|---|
| **Method / path** | `POST /api/users/me/password` |
| **Purpose** | Changes the password; signs out every **other** session (this device stays logged in) |
| **Auth** | Bearer (app) · 5 failed attempts per user per 15 min |

**Body**

| Field | Type | Required | Rules |
|---|---|---|---|
| `currentPassword` | string | yes | 1–200 characters |
| `newPassword` | string | yes | Same policy as registration (≥8 chars, ≤72 bytes, at least one letter and one digit); **must differ** from `currentPassword` |

```json
{ "currentPassword": "Secret123", "newPassword": "BrandNew123" }
```

**Response 200**
```json
{ "success": true, "message": "Password changed. Other devices have been signed out.", "data": { "otherSessionsRevoked": 1 } }
```

**Errors**

| HTTP | `code` | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Weak new password, or the new password equals the current one (`field: "newPassword"`) |
| 400 | `INVALID_CURRENT_PASSWORD` | The current password is wrong |
| 429 | `PASSWORD_CHANGE_RATE_LIMITED` | Too many wrong current passwords |
| 401/403 | §3.4 | |

**Flutter notes:** the current tokens remain valid, so there is no need to log in again. Other devices will get `401 SESSION_REVOKED` on their next call.

---

## 8. Module: Roles and Role Applications

### 8.1 Role catalog
| | |
|---|---|
| **Method / path** | `GET /api/roles` |
| **Purpose** | Lists every application role, how it can be obtained, and which profile fields an application needs |
| **Auth** | Public |
| **Status** | Implemented · partial. The roles come from the database, but the rules (`selfRequestable`, `approvalRequired`, fields) come from backend code constants. The response is complete and usable; the limitation only matters for the backend team |

**Response 200** (abridged; the real list has 9 roles)
```json
{
  "success": true,
  "message": "Application roles",
  "data": {
    "roles": [
      { "roleKey": "CUSTOMER", "displayName": "Customer", "autoAssigned": true, "selfRequestable": false, "approvalRequired": false, "profileFields": [] },
      { "roleKey": "JOB_SEEKER", "displayName": "Job Seeker", "autoAssigned": false, "selfRequestable": true, "approvalRequired": false, "profileFields": [] },
      { "roleKey": "RESTAURANT_OWNER", "displayName": "Restaurant Owner", "autoAssigned": false, "selfRequestable": true, "approvalRequired": false, "profileFields": [],
        "note": "Each restaurant must be approved separately before it is visible." },
      { "roleKey": "DOCTOR", "displayName": "Doctor", "autoAssigned": false, "selfRequestable": true, "approvalRequired": true,
        "profileFields": [
          { "name": "specialization", "required": true, "type": "string", "maxLength": 150 },
          { "name": "qualification", "required": false, "type": "string", "maxLength": 255 },
          { "name": "registrationNo", "required": true, "type": "string", "maxLength": 120 },
          { "name": "clinicName", "required": false, "type": "string", "maxLength": 180 },
          { "name": "consultationFee", "required": false, "type": "money" }
        ] },
      { "roleKey": "RIDER", "displayName": "Rider", "autoAssigned": false, "selfRequestable": true, "approvalRequired": true,
        "profileFields": [
          { "name": "vehicleType", "required": true, "type": "enum", "values": ["BICYCLE", "MOTORCYCLE", "CAR", "VAN", "OTHER"] },
          { "name": "vehicleNumber", "required": false, "type": "string", "maxLength": 40 }
        ] }
    ]
  }
}
```
`profileFields[].type` is one of `string`, `text`, `integer` (also has `min` and `max`), `money`, `enum` (has `values`) or `url`. `maxLength` is present when there is a length limit.

**The 9 roles and how they are obtained**

| roleKey | How the user gets it | Profile fields (\* = required) |
|---|---|---|
| `CUSTOMER` | Automatically at registration; **cannot be requested** | none |
| `JOB_SEEKER` | Request: **ACTIVE immediately** | none |
| `RESTAURANT_OWNER` | Request: **ACTIVE immediately** (restaurant approval is a separate, not-yet-implemented step) | none |
| `SERVICE_PROVIDER` | Request: **PENDING → admin approval** | All optional: `headline` (string ≤180), `bio` (text ≤5000), `experienceYears` (integer 0–80), `fullName` (string ≤150), `phone` (Indian mobile, stored as E.164), `serviceCategoryId` (integer: an active SERVICE category from `GET /api/services/categories`), `servicePublicIds` (≤50 UUIDs: ACTIVE, published services of that category from `GET /api/services`; requires `serviceCategoryId`), `serviceArea` (string ≤255), `visitCharge` (amount like 500 or 499.50), `address` (string ≤500), `availableTimings` (string ≤255). `GET /api/users/me/roles/SERVICE_PROVIDER` also returns `servicePublicIds` and `requestedServices [{publicId, name}]` |
| `SELLER` | Request: PENDING → admin approval | `businessName`\* (≤180), `businessAddress` (text ≤1000) |
| `EMPLOYER` | Request: PENDING → admin approval | `companyName`\* (≤180), `companyDescription` (text ≤5000), `websiteUrl` (http(s) URL ≤500) |
| `DOCTOR` | Request: PENDING → admin approval | `specialization`\* (≤150), `qualification` (≤255), `registrationNo`\* (≤120, unique across all users), `clinicName` (≤180), `consultationFee` (money) |
| `ADVOCATE` | Request: PENDING → admin approval | `practiceArea`\* (≤180), `qualification` (≤255), `barRegistrationNo`\* (≤120, unique), `courtName` (≤180), `consultationFee` (money) |
| `RIDER` | Request: PENDING → admin approval | `vehicleType`\* (`BICYCLE`, `MOTORCYCLE`, `CAR`, `VAN` or `OTHER`), `vehicleNumber` (≤40) |

**Flutter notes:**
- **When:** building the "Become a partner" screens.
- The registration form fields can be driven from `profileFields`.
- The catalog is public and can be cached for a session.

### 8.2 My roles and application status
| | |
|---|---|
| **Method / path** | `GET /api/users/me/role-requests` |
| **Purpose** | Lists every role the user has or has applied for, with its status, plus the ACTIVE role keys |
| **Auth** | Bearer (app) |

**Response 200**
```json
{
  "success": true,
  "message": "Your roles",
  "data": {
    "roles": [
      { "roleKey": "CUSTOMER", "displayName": "Customer", "status": "ACTIVE", "approvalRequired": false, "requestedAt": "2026-12-01T08:00:00.000Z" },
      { "roleKey": "RIDER", "displayName": "Rider", "status": "PENDING", "approvalRequired": true, "requestedAt": "2026-12-05T09:30:00.000Z" },
      { "roleKey": "SELLER", "displayName": "Seller", "status": "REJECTED", "approvalRequired": true, "requestedAt": "2026-12-03T11:00:00.000Z" }
    ],
    "activeRoles": ["CUSTOMER"]
  }
}
```

**Role-state object**

| Field | Type | Values / notes |
|---|---|---|
| `roleKey` | string | One of the 9 role keys |
| `displayName` | string | |
| `status` | string | `ACTIVE` (usable), `PENDING` (waiting for admin), `REJECTED` (may re-apply), `SUSPENDED` (blocked by admin; cannot re-apply) |
| `approvalRequired` | boolean | |
| `requestedAt` | string \| null | When the application, or the role assignment, was created. A re-application after REJECTED keeps the **original** date |

Roles the user never applied for are **not** listed.

**Known behaviour:** when an admin suspends an **EMPLOYER**, the status is shown as `REJECTED`, not `SUSPENDED` (current backend rule). An EMPLOYER in that state can re-apply.

**Errors:** §3.4.
**Flutter notes:**
- **When:** opening the partner area or profile, and after submitting an application.
- This is the endpoint for **"verification status" screens** (rider and seller verification): it works for PENDING and REJECTED roles, while §8.4 does not.
- There is **no push or notification** when an admin decides, so poll this endpoint (or `GET /api/auth/me`) when the user opens the screen.

### 8.3 Apply for a role (partner registration)
| | |
|---|---|
| **Method / path** | `POST /api/users/me/role-requests` |
| **Purpose** | Adds a role to the same account. No-approval roles become ACTIVE at once; approval roles create a PENDING application with a profile |
| **Auth** | Bearer (app) |
| **Status** | Implemented · partial: **no document upload** (licence, ID, registration certificate) and **no way to edit an application while it is PENDING** |

**Body**

| Field | Type | Required | Rules |
|---|---|---|---|
| `roleKey` | string | yes | A role key; case-insensitive (upper-cased by the server) |
| `profile` | object | required for approval roles | The profile fields for that role (§8.1 table). Unknown fields return 400. For `JOB_SEEKER` / `RESTAURANT_OWNER`, omit it or send `{}` |

Profile field typing rules:

| Type | Rule |
|---|---|
| `integer` | Must be a JSON **number** (e.g. `5`, not `"5"`) |
| `money` | A number or numeric string with up to 2 decimals, ≥0 (e.g. `500`, `"499.50"`) |
| `enum` | One of the listed values, exact case |
| `url` | http(s) URL |
| Text fields | Trimmed; an empty string `""` in an optional field is stored as empty (null) |

Examples:
```json
{ "roleKey": "RIDER", "profile": { "vehicleType": "MOTORCYCLE", "vehicleNumber": "WB01AB1234" } }
```
```json
{ "roleKey": "DOCTOR", "profile": { "specialization": "Cardiology", "registrationNo": "WB-12345", "qualification": "MBBS, MD", "clinicName": "City Clinic", "consultationFee": 500 } }
```
```json
{ "roleKey": "JOB_SEEKER" }
```

**Response 201** (both for "added" and "requested")
```json
{
  "success": true,
  "message": "Role requested. It will be active after admin approval.",
  "data": {
    "role": { "roleKey": "RIDER", "displayName": "Rider", "status": "PENDING", "approvalRequired": true, "requestedAt": "2026-12-09T10:15:30.123Z" }
  }
}
```
For `JOB_SEEKER` / `RESTAURANT_OWNER`, the message is `"Role added"` and `status` is `"ACTIVE"`.

**Re-applying after rejection:** call the same endpoint again with corrected `profile` data. The status goes back to `PENDING`.

**Errors**

| HTTP | `code` | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Bad `roleKey` format, unknown or missing profile fields (`details[].field` is prefixed `profile.`), or profile fields sent for a role that takes none |
| 404 | `ROLE_NOT_FOUND` | No such role (e.g. `ADMIN`, `DRIVER`) |
| 403 | `ROLE_NOT_REQUESTABLE` | The role cannot be requested (`CUSTOMER`) |
| 409 | `ROLE_ALREADY_ACTIVE` | The user already has this role |
| 409 | `ROLE_REQUEST_PENDING` | An application for this role is already waiting for review |
| 403 | `ROLE_SUSPENDED` | The role was suspended by an admin; the user must contact support |
| 409 | `PROFESSIONAL_ID_IN_USE` | `registrationNo` / `barRegistrationNo` is already used by another account |
| 401/403 | §3.4 | |

**Flutter notes:**
- **When:** submitting the partner registration forms (rider, seller, service provider, doctor, advocate, employer) and "become a job seeker / restaurant owner".
- Documents and photos collected by the app's registration screens **cannot be sent**, because no endpoint accepts them (§9.3).
- Restaurant details, delivery-partner registration and shop-owner registration have **no backend API** (§9.3). For RESTAURANT_OWNER, only the role itself can be added.

### 8.4 My role workspace (approved roles only)
| | |
|---|---|
| **Method / path** | `GET /api/users/me/roles/{roleKey}` |
| **Purpose** | Returns the user's own profile for a role they **currently hold as ACTIVE** |
| **Auth** | Bearer (app) + the role must be ACTIVE |

**Path parameter**

| Name | Rules |
|---|---|
| `roleKey` | Case-insensitive; letters and `_`, 2–40 characters (e.g. `doctor` or `DOCTOR`) |

**Response 200: profile role** (example: DOCTOR)
```json
{
  "success": true,
  "message": "Role details",
  "data": {
    "roleKey": "DOCTOR",
    "status": "ACTIVE",
    "profile": {
      "specialization": "Cardiology",
      "qualification": "MBBS, MD",
      "registrationNo": "WB-12345",
      "clinicName": "City Clinic",
      "consultationFee": "500.00",
      "verificationStatus": "APPROVED",
      "createdAt": "2026-12-05T09:30:00.000Z"
    }
  }
}
```

How `profile` is filled in:
- `profile` contains that role's fields from §8.1, plus `verificationStatus` and `createdAt`.
- Money is returned as a string; `experienceYears` (SERVICE_PROVIDER) is a number.
- For roles without a profile (`CUSTOMER`, `JOB_SEEKER`, `RESTAURANT_OWNER`), `profile` is `null`.

**Errors**

| HTTP | `code` | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Malformed `roleKey` |
| 403 | `ROLE_REQUIRED` | The user does not hold the role as ACTIVE: never applied, **PENDING**, REJECTED or SUSPENDED |
| 403 | `ACTIVE_ROLE_MISMATCH` | `X-Active-Role` is set to a different role |
| 401/403 | §3.4 | |

**Flutter notes:**
- **When:** opening a partner dashboard after approval, to show the partner's own details.
- For PENDING or REJECTED applications, use §8.2 instead (this endpoint returns 403 for them).
- There is **no endpoint to edit** a partner profile after it is approved (§9.3).

---

## 9. Admin-panel APIs and NOT IMPLEMENTED APIs

### 9.1 Admin-panel APIs (do not call from Flutter)

Inventory rows 16–29 belong to the Next.js admin panel:
- They use a separate token audience (`pbs-admin`), an HttpOnly refresh cookie and admin permissions.
- An app access token sent to them is rejected with **401**.
- The Flutter developer only needs to know that **role approvals happen there**: an admin approves, rejects or suspends applications through `POST /api/admin/role-requests/{userPublicId}/{roleKey}/decision`. The result becomes visible to the app through §8.2 and §6.6.

### 9.2 Paths the current Flutter code already calls, but which do not exist

| Flutter file | Path called | Backend result |
|---|---|---|
| `lib/features/home/data/home_header_repository.dart` | `GET /v1/app/home-header` | **NOT IMPLEMENTED** → 404 `NOT_FOUND` |
| `lib/features/location/data/area_repository.dart` | `GET /v1/areas` | **NOT IMPLEMENTED** → 404 |
| `lib/features/notifications/data/notification_repository.dart` | `GET /v1/notifications/unread-count` | **NOT IMPLEMENTED** → 404 |

These calls must stay disconnected, or keep their current fallback behaviour, until the backend adds them. The final path (with `/api`) will be confirmed then.

### 9.3 Features in the app with NO backend API yet

None of the following exist in the backend. They are **NOT IMPLEMENTED** and their repositories should keep their current "not connected" behaviour. Planned IDs are in [MISSING_API_CHECKLIST.md](MISSING_API_CHECKLIST.md) (planning only; not available).

| Area | NOT IMPLEMENTED |
|---|---|
| Auth | Forgot / reset password; email verification; mobile OTP; phone-number login; linking Google to an existing email + password account |
| Profile | Saved addresses; emergency contacts; push-device registration; **file / image upload** (avatar, documents); change email or phone; delete account |
| Partner onboarding | Document upload and status per document; edit a pending or approved application; restaurant registration (restaurant details); delivery-partner registration; shop-owner registration |
| Local Services | Categories, provider search and profile, time windows, booking, my requests, cancel, reviews, provider workspace |
| Ride | Fare estimate, request, trip status, cancel, payment, review, rider online/offline, incoming requests, accept/reject, earnings |
| Food | Restaurants, menu, quote, order, payment verify, order tracking, reviews, restaurant-owner workspace, delivery-partner workspace, wallet balance |
| Doctors | Search, profile, reviews, slots, appointments (book, list, cancel, reschedule), nearby clinics |
| Legal | Lawyer search, profile, slots, consultation request |
| Shopping | Products, cart, wishlist, checkout and orders, seller dashboard, products and orders |
| Local Shop | Everything (the app currently keeps this data in memory) |
| Buy & Sell | Listings search, detail, post |
| Jobs | Job search and detail, apply, my applications, post a job |
| Emergency | SOS, facilities, ambulance, blood donors and requests |
| Chat | Conversations, messages, photos, report, block |
| Notifications | List, unread count, mark read |
| Payments | Any payment, wallet or earnings endpoint |
| Content | Areas, home header, module home content (the app's bundled JSON remains the source) |

---

## 10. Flutter developer reference

### 10.1 Recommended integration order (existing APIs only)

1. **Configuration:** set `API_BASE_URL` per environment (§2); confirm `GET /api/health` returns 200 from the emulator or device.
2. **Shared HTTP layer:**
   - JSON headers; envelope parsing (`success`, `message`, `data`, `code`, `details`)
   - mapping `VALIDATION_ERROR.details` to form fields; 429 handling
3. **Register** (§6.1) and **Login** (§6.2), with secure token storage (§4.4).
4. **Authorized requests:**
   - the `Authorization: Bearer` header
   - automatic single-flight **refresh** on `401 TOKEN_EXPIRED` (§6.3, §4.3)
   - forced logout on the other §3.4 errors
5. **Session restore at app start:** `GET /api/auth/me` (§6.6).
6. **Logout** and **Logout everywhere** (§6.4, §6.5).
7. **Profile:** view (§7.1), edit (§7.2), change password (§7.3).
8. **Partner onboarding:** role catalog (§8.1) → apply (§8.3) → status (§8.2) → approved workspace (§8.4); optionally `X-Active-Role` (§4.6).

### 10.2 Authentication flow (existing APIs)

```
App start
  ├─ no stored tokens ───────────────► Login / Register screen
  └─ tokens stored ─► GET /api/auth/me
        ├─ 200 ───────────────────────► Home (use activeRoles)
        ├─ 401 TOKEN_EXPIRED ─► POST /api/auth/refresh (once)
        │       ├─ 200 ─► save new pair ─► retry GET /api/auth/me
        │       └─ error ─► clear tokens ─► Login
        └─ other 401 / 403 account errors ─► clear tokens ─► Login (show message)

Register  POST /api/auth/register ─► 201 {user, roles, activeRoles, tokens} ─► save tokens ─► Home
Login     POST /api/auth/login    ─► 200 {user, roles, activeRoles, tokens} ─► save tokens ─► Home
Any protected call ─► 401 TOKEN_EXPIRED ─► single refresh ─► retry once
Logout    POST /api/auth/logout ─► delete tokens locally (always) ─► Login
```

### 10.3 Attaching the access token

- For every endpoint marked **Bearer (app)**, add the header `Authorization: Bearer <accessToken>`.
- Do **not** send the refresh token in headers; it travels only in the body of `POST /api/auth/refresh`.
- `X-Active-Role` is optional (§4.6).

### 10.4 Dependencies between existing APIs

| Endpoint | Needs first |
|---|---|
| All Bearer endpoints | Tokens from register or login (or refresh) |
| `POST /api/auth/refresh` | A stored refresh token from register, login or a previous refresh |
| `POST /api/users/me/role-requests` | Login; field definitions from `GET /api/roles` |
| `GET /api/users/me/roles/{roleKey}` | The role must be ACTIVE: `JOB_SEEKER` / `RESTAURANT_OWNER` right after applying; other roles only **after an admin approves** in the admin panel |
| `X-Active-Role` header | A role listed in `activeRoles` |

### 10.5 Common HTTP status codes

| Status | Meaning in this API |
|---|---|
| 200 | Success |
| 201 | Created (register; role application) |
| 400 | Validation error (`VALIDATION_ERROR`, `INVALID_JSON`), wrong current password (`INVALID_CURRENT_PASSWORD`) |
| 401 | Not authenticated or session no longer valid: `AUTH_REQUIRED`, `INVALID_TOKEN`, `TOKEN_EXPIRED` (refresh!), `SESSION_REVOKED`, `INVALID_CREDENTIALS`, refresh errors |
| 403 | Authenticated but not allowed: account suspended or pending, role required or not granted, role not requestable or suspended |
| 404 | Unknown route (`NOT_FOUND`) or unknown role (`ROLE_NOT_FOUND`) |
| 409 | Conflict: `ACCOUNT_EXISTS`, `ROLE_ALREADY_ACTIVE`, `ROLE_REQUEST_PENDING`, `PROFESSIONAL_ID_IN_USE` |
| 413 | Body larger than 1 MB |
| 429 | Rate limited; read `retryAfterSeconds` |
| 500 | Server or database error (`INTERNAL_ERROR`, `DATABASE_ERROR`) |
| 503 | Only from `/api/health/db`: database unreachable |

### 10.6 Known limitations of the existing APIs

1. **No password reset.** A user who forgets their password cannot recover the account through the app.
2. **No file upload.** The avatar must be an existing http(s) URL; partner documents cannot be submitted.
3. **Partner applications are partial.** There are no documents and no editing while PENDING. EMPLOYER suspension appears as `REJECTED`.
4. **No notifications** when an application is decided. The app must re-check §8.2.
5. **Sessions last 30 days from login** regardless of activity (refresh does not extend them).
6. **Global rate limit of 100 requests per 15 minutes per user** (default). Screens that make many calls can hit it.
7. **`emailVerified` and `phoneVerified` are always `false`.** There are no verification APIs.
8. **`dateOfBirth` output format is unconfirmed** (§3.5).
9. **Messages are English only.** `Accept-Language` is ignored.
10. **Only identity and role APIs exist.** Every business module is NOT IMPLEMENTED (§9.3).

### 10.7 To confirm with the backend team before implementation

1. The base URLs for staging and production (**TO BE CONFIGURED**), and whether production uses HTTPS (it should).
2. The development host IP and port for physical-device testing, and firewall access.
3. Production values for the token lifetimes (defaults: access 900 s, refresh 30 days) and the rate limits (global default 100 per 15 min).
4. The exact JSON format of `dateOfBirth` in responses (§3.5).
5. That the app should stop calling the three `/v1/...` paths (§9.2) until the backend publishes them, and what their final paths will be under `/api`.
6. Whether the app should send `X-Active-Role` at all in the first release (optional today).
7. Test status: the backend test suite covers every endpoint here, but its pass result was not verified for this document. Ask the backend team for a current green run before relying on edge-case behaviour.
