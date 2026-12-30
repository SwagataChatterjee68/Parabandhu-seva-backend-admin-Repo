# PARA BANDHU SEVA API Reference (Phase 4: authentication and roles)

Base URL in local development: `http://localhost:5000`.

All request and response bodies are JSON. Send `Content-Type: application/json` with any request that has a body.

## Contents

1. [Conventions](#1-conventions)
2. [Mobile app: authentication](#2-mobile-app-authentication)
3. [Mobile app: profile](#3-mobile-app-profile)
4. [Mobile app: roles](#4-mobile-app-roles)
5. [Admin panel](#5-admin-panel)
6. [Health](#6-health)
7. [Error codes](#7-error-codes)
8. [Recommended mobile app flow](#8-recommended-mobile-app-flow)

---

## 1. Conventions

### Response shape

Successful responses look like this:

```json
{ "success": true, "message": "Human readable text", "data": { } }
```

Errors look like this:

```json
{ "success": false, "message": "Human readable text", "code": "MACHINE_CODE", "details": [ ] }
```

- **Use `code` in app logic, not `message`.** Message wording may change; codes will not. All codes are listed in [section 7](#7-error-codes).
- **`details`** appears only on validation errors. It's a list of `{ "field", "message" }` items you can show next to the matching form field.

### Authentication header

```
Authorization: Bearer <accessToken>
```

The mobile app and the admin panel get separate tokens:
- Mobile-app tokens come from `/api/auth/*`.
- Admin tokens come from `/api/admin/auth/*`.
- Each is rejected by the other side's endpoints.

### Tokens

| Token | Lifetime | Where to keep it |
| --- | --- | --- |
| `accessToken` (JWT) | 15 minutes (`accessTokenExpiresIn: 900`) | In memory |
| `refreshToken` (opaque) | App: 30 days. Admin: 12 hours. This lifetime is fixed from login and doesn't extend on refresh. | App: secure storage (Android Keystore / EncryptedSharedPreferences, iOS Keychain). Admin panel: never sees it. It travels only in the `pbs_admin_rt` HttpOnly cookie (see section 5). |

- **When you get `401` with code `TOKEN_EXPIRED`**, call the refresh endpoint once, then retry the original request.
- **Every refresh returns a NEW refresh token.** Store it and throw the old one away. Sending an old refresh token again is treated as theft: the session is ended and the user has to log in again.

### Optional header: `X-Active-Role`

```
X-Active-Role: SELLER
```

Use this header when a user who has several roles is acting as one of them.
- It can only select a role the user already holds. Otherwise the request fails with `403 ROLE_NOT_GRANTED`.
- On a role-protected endpoint, it must match the role that endpoint requires. Otherwise the request fails with `403 ACTIVE_ROLE_MISMATCH`.
- It never grants anything. Roles are always checked against the database.

### IDs

Users are identified by a UUID (`user.id`, for example `58861407-d2ff-4077-b642-43de2086d71c`). Internal numeric database ids are never exposed to the mobile app.

### Formats

- **Dates and times** are ISO-8601 in UTC, for example `2026-12-07T12:21:59.706Z`. Convert them to local time (IST) for display.
- **Money** is a string with two decimals, for example `"500.00"`.
- **Phone numbers** are returned in E.164 format, for example `+919876543210`. You can send `9876543210`, `09876543210`, `+91 98765 43210` or `(+91) 98765-43210`; all are accepted.
- **Emails** are stored in lowercase.

### Rate limits

Responses include standard `RateLimit` and `RateLimit-Policy` headers. When a limit is reached the API returns `429`:

```json
{ "success": false, "message": "Too many failed login attempts. Please wait and try again.", "code": "LOGIN_RATE_LIMITED", "retryAfterSeconds": 512 }
```

| Limit | Default |
| --- | --- |
| Any API call | 100 per 15 minutes, counted per signed-in user (or per IP address when not signed in) |
| Admin API (`/api/admin/*` with a valid admin access token) | 600 per 15 minutes per admin, instead of the limit above |
| Provider discovery `GET /api/services/:publicId/providers` (signed in) | 60 per minute per user, instead of the general limit |
| Provider availability `GET` / `PATCH /api/provider/availability` (signed in) | 30 / 10 per minute per provider, instead of the general limit |
| Provider heartbeat `POST /api/provider/availability/heartbeat` (signed in) | 6 per minute per provider, instead of the general limit |
| Profile photos `GET /api/files/...` | 600 per minute per IP address, instead of the general limit |
| Address search `GET /api/maps/...` (signed in) | 60 per minute per user, instead of the general limit |
| Login, failed attempts only | 5 per 15 minutes per IP + email; 20 per email from any IP; 30 per IP across any emails |
| Admin login | Same as login, counted separately |
| Registration | 5 per hour per IP |
| Token refresh | 30 per 15 minutes per IP |
| Change password, failed attempts | 5 per 15 minutes per user |
| Delete account, failed attempts | 5 per 15 minutes per user |

The dedicated limits apply only to those exact endpoints and only with a valid app access token; anonymous requests to them use the general per-IP limit. See `docs/API_DOCUMENTATION.md`, "Rate Limits", for keys and environment variables.

---

## 2. Mobile app: authentication

### POST `/api/auth/register`

Creates an account. The user gets the **CUSTOMER** role automatically. Other roles are requested afterwards (see [section 4](#4-mobile-app-roles)).

The user is logged in straight away: the response contains tokens.

| Field | Rules |
| --- | --- |
| `fullName` | Required, 2–150 characters |
| `email` | Required, valid email, at most 191 characters. Used to log in. |
| `phone` | Required (the database needs it), valid mobile number. Not verified yet. |
| `password` | Required, 8–72 bytes, at least one letter and one digit |

Any other field (for example `role`, `roles`, `status`) is rejected with `400`.

**Request**

```json
{
  "fullName": "Asha Roy",
  "email": "Asha.Roy@Example.com",
  "phone": "98765 43210",
  "password": "Secret123"
}
```

**Response `201`**

```json
{
  "success": true,
  "message": "Registration successful",
  "data": {
    "user": {
      "id": "58861407-d2ff-4077-b642-43de2086d71c",
      "fullName": "Asha Roy",
      "email": "asha.roy@example.com",
      "phone": "+919876543210",
      "avatarUrl": null,
      "status": "ACTIVE",
      "emailVerified": false,
      "phoneVerified": false,
      "lastLoginAt": "2026-12-07T12:21:59.706Z",
      "createdAt": "2026-12-07T12:21:59.706Z"
    },
    "roles": [
      { "roleKey": "CUSTOMER", "displayName": "Customer", "status": "ACTIVE", "approvalRequired": false, "requestedAt": "2026-12-07T12:21:59.709Z" }
    ],
    "activeRoles": ["CUSTOMER"],
    "tokens": {
      "tokenType": "Bearer",
      "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      "accessTokenExpiresIn": 900,
      "refreshToken": "leW3zEj2NWFu-3GhctOtpSOqVmI-Df-kv2vRF6d9KGO-mzJRgnfAhkucdk4zuo0G",
      "refreshTokenExpiresAt": "2027-01-06T12:21:59.709Z"
    }
  }
}
```

**Errors**

| Status | Code | Cause |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | A field is invalid or an unexpected field was sent (example below) |
| `409` | `ACCOUNT_EXISTS` | The email **or** phone is already registered. The message is the same in both cases. |
| `429` | `RATE_LIMITED` | Too many registrations from this network |

Validation error example:

```json
{
  "success": false,
  "message": "Validation failed",
  "code": "VALIDATION_ERROR",
  "details": [
    { "field": "fullName", "message": "Full name must be at least 2 characters" },
    { "field": "email", "message": "Enter a valid email address" },
    { "field": "phone", "message": "Enter a valid mobile number, e.g. 9876543210 or +919876543210" },
    { "field": "password", "message": "Password must be at least 8 characters" },
    { "field": "(body)", "message": "Unexpected field(s): role" }
  ]
}
```

### POST `/api/auth/login`

**Request**

```json
{ "email": "asha.roy@example.com", "password": "Secret123" }
```

**Response `200`:** the same `data` shape as registration (`user`, `roles`, `activeRoles`, `tokens`).

**Errors**

| Status | Code | Cause |
| --- | --- | --- |
| `401` | `INVALID_CREDENTIALS` | Wrong email or password. The response is identical whether or not the email exists. |
| `403` | `ACCOUNT_SUSPENDED` | The password was correct but the account is suspended |
| `403` | `ACCOUNT_PENDING` | The password was correct but the account isn't active yet |
| `429` | `LOGIN_RATE_LIMITED` | Too many failed attempts. Wait `retryAfterSeconds`. |

### POST `/api/auth/google`

Google sign-in through Firebase Authentication. The app signs the user in with Google and Firebase, takes the **Firebase ID token** (`user.getIdToken()`), and sends it here. The backend verifies it with the Firebase Admin SDK and returns its **own** session tokens. The Firebase token is never stored and is never used as a backend token.

**Request** (`idToken` only; any other field is rejected)

```json
{ "idToken": "eyJhbGciOiJSUzI1NiIsImtpZCI6Ij..." }
```

**Response `200`:** the same envelope and `data` as `POST /api/auth/login` (`user`, `roles`, `activeRoles`, `tokens`), for a new or an existing account. A Google-only account has `phone: null`, `emailVerified: true`, and no password.

How the account is chosen:

| Situation | Result |
| --- | --- |
| First Google sign-in, Google-verified email not used by any account | A new ACTIVE account with the `CUSTOMER` role, linked to the Firebase UID |
| The same Google account signs in again | The same account, always (matched by Firebase UID, never by email) |
| Simultaneous first sign-ins of the same Google account | Still exactly one account |
| The email already belongs to an email + password account | `409 ACCOUNT_LINK_REQUIRED`. The accounts are **not** merged. Sign in with email + password. |

What is verified: signature, expiry, audience = `FIREBASE_PROJECT_ID`, issuer, that the token was not revoked and the Firebase user is not disabled, and `firebase.sign_in_provider = google.com`. The identity comes only from the verified token.

**Errors**

| Status | Code | Cause |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | `idToken` missing, empty, not JWT-shaped, longer than 4096 characters, or extra fields sent |
| `401` | `FIREBASE_TOKEN_INVALID` | Not a valid Firebase ID token for this project (bad signature, audience, issuer, subject, or deleted Firebase user) |
| `401` | `FIREBASE_TOKEN_EXPIRED` | The Firebase ID token expired (they last 1 hour); get a fresh one and retry |
| `401` | `FIREBASE_TOKEN_REVOKED` | The token was revoked in Firebase |
| `401` | `GOOGLE_SIGN_IN_REQUIRED` | The Firebase sign-in was not a Google sign-in |
| `401` | `ACCOUNT_INACTIVE` | The linked account was deleted |
| `403` | `FIREBASE_ACCOUNT_DISABLED` | The Firebase user is disabled (blocked) |
| `403` | `GOOGLE_EMAIL_NOT_VERIFIED` | First sign-in without a Google-verified email: no account is created |
| `403` | `ACCOUNT_SUSPENDED` / `ACCOUNT_PENDING` | The linked account is suspended or pending; no session is issued |
| `409` | `ACCOUNT_LINK_REQUIRED` | The email belongs to another account that is not linked to this Google account |
| `429` | `LOGIN_RATE_LIMITED` | Too many failed Google sign-ins from this network (`RATE_LIMIT_GOOGLE_LOGIN_*`, default 30 per 15 minutes) |
| `503` | `GOOGLE_AUTH_NOT_CONFIGURED` | Firebase is not configured on the server (see `FIREBASE_*` in `.env.example`) |
| `503` | `FIREBASE_UNAVAILABLE` | Firebase could not be reached to verify the token; retry later |

Google-only accounts have no password, so `POST /api/auth/login` returns `401 INVALID_CREDENTIALS` for them, and `POST /api/users/me/password` returns `400 PASSWORD_NOT_SET`.

### POST `/api/auth/refresh`

**Request**

```json
{ "refreshToken": "leW3zEj2NWFu-3GhctOtpSOqVmI-Df-kv2vRF6d9KGO-mzJRgnfAhkucdk4zuo0G" }
```

**Response `200`**

```json
{
  "success": true,
  "message": "Token refreshed",
  "data": {
    "tokens": {
      "tokenType": "Bearer",
      "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      "accessTokenExpiresIn": 900,
      "refreshToken": "5L6Igfx7iKVtlBxtiVcjVIV71_DgVykWWSPdK5iciaUU8bFu2BQO7OiCQUEfD_N3",
      "refreshTokenExpiresAt": "2027-01-06T12:21:59.739Z"
    }
  }
}
```

**Errors**

| Status | Code | Cause |
| --- | --- | --- |
| `401` | `INVALID_REFRESH_TOKEN` | Unknown token |
| `401` | `SESSION_EXPIRED` | The session expired or was logged out |
| `401` | `REFRESH_TOKEN_REUSED` | An old token was sent again, so the session has been ended |
| `403` | `ACCOUNT_SUSPENDED` | The account was suspended |

For any of these, send the user back to the login screen.

### POST `/api/auth/logout` (signed in)

Ends this device's session. The access token and refresh token stop working immediately. No request body.

**Response `200`**

```json
{ "success": true, "message": "Logged out" }
```

### POST `/api/auth/logout-all` (signed in)

Ends every mobile-app session of this user, on all devices.

**Response `200`**

```json
{ "success": true, "message": "Logged out from all devices", "data": { "sessionsRevoked": 2 } }
```

### GET `/api/auth/me` (signed in)

Returns the signed-in user and their roles. If the `X-Active-Role` header was sent, `selectedRole` echoes it after it has been validated.

**Response `200`**

```json
{
  "success": true,
  "message": "Current user",
  "data": {
    "user": { "id": "58861407-d2ff-4077-b642-43de2086d71c", "fullName": "Asha Roy", "email": "asha.roy@example.com", "phone": "+919876543210", "avatarUrl": null, "status": "ACTIVE", "emailVerified": false, "phoneVerified": false, "lastLoginAt": "2026-12-07T12:21:59.743Z", "createdAt": "2026-12-07T12:21:59.706Z" },
    "roles": [ { "roleKey": "CUSTOMER", "displayName": "Customer", "status": "ACTIVE", "approvalRequired": false, "requestedAt": "2026-12-07T12:21:59.709Z" } ],
    "activeRoles": ["CUSTOMER"],
    "selectedRole": null
  }
}
```

**Errors that apply to every signed-in endpoint**

| Status | Code | What the app should do |
| --- | --- | --- |
| `401` | `AUTH_REQUIRED` | No token was sent. Log in. |
| `401` | `TOKEN_EXPIRED` | Refresh the token, then retry |
| `401` | `INVALID_TOKEN` | Log in again |
| `401` | `SESSION_REVOKED` | The user logged out or changed their password elsewhere. Log in again. |
| `403` | `ACCOUNT_SUSPENDED` | Show a "contact support" message |
| `403` | `ROLE_NOT_GRANTED` | `X-Active-Role` named a role the user doesn't hold |

---

## 3. Mobile app: profile

### GET `/api/users/me` (signed in)

**Response `200`**

```json
{
  "success": true,
  "message": "Profile",
  "data": {
    "user": { "id": "58861407-d2ff-4077-b642-43de2086d71c", "fullName": "Asha Roy", "email": "asha.roy@example.com", "phone": "+919876543210", "avatarUrl": null, "status": "ACTIVE", "emailVerified": false, "phoneVerified": false, "lastLoginAt": "2026-12-07T12:21:59.743Z", "createdAt": "2026-12-07T12:21:59.706Z" },
    "profile": { "dateOfBirth": null, "gender": null, "bio": null, "preferredLanguage": "en" },
    "roles": [
      { "roleKey": "CUSTOMER", "displayName": "Customer", "status": "ACTIVE", "approvalRequired": false, "requestedAt": "2026-12-07T12:21:59.709Z" },
      { "roleKey": "JOB_SEEKER", "displayName": "Job Seeker", "status": "ACTIVE", "approvalRequired": false, "requestedAt": "2026-12-07T12:21:59.793Z" },
      { "roleKey": "DOCTOR", "displayName": "Doctor", "status": "PENDING", "approvalRequired": true, "requestedAt": "2026-12-07T12:21:59.779Z" }
    ],
    "activeRoles": ["CUSTOMER", "JOB_SEEKER"]
  }
}
```

### PATCH `/api/users/me` (signed in)

Send only the fields you want to change. Send `null` to clear an optional field.

| Field | Rules |
| --- | --- |
| `fullName` | 2–150 characters |
| `avatarUrl` | An `http(s)` URL, or `null` |
| `dateOfBirth` | `YYYY-MM-DD`, a real date in the past, or `null` |
| `gender` | `MALE`, `FEMALE`, `OTHER`, `UNDISCLOSED`, or `null` |
| `bio` | Up to 2000 characters, or `null` |
| `preferredLanguage` | For example `en`, `bn`, `hi`, `en-IN` |

`email`, `phone`, `status`, roles, passwords and ids **can't** be changed here; sending any of them returns `400`.

**Request**

```json
{ "fullName": "Asha R.", "gender": "FEMALE", "dateOfBirth": "1995-06-15", "preferredLanguage": "bn" }
```

**Response `200`:** the same shape as `GET /api/users/me`.

### POST `/api/users/me/password` (signed in)

Changes the password. Every **other** session (other devices) is logged out; the current one stays logged in.

**Request**

```json
{ "currentPassword": "Secret123", "newPassword": "EvenBetter456" }
```

**Response `200`**

```json
{ "success": true, "message": "Password changed. Other devices have been signed out.", "data": { "otherSessionsRevoked": 1 } }
```

**Errors**

| Status | Code | Cause |
| --- | --- | --- |
| `400` | `INVALID_CURRENT_PASSWORD` | The current password is wrong |
| `400` | `VALIDATION_ERROR` | The new password is weak or the same as the current one |
| `429` | `PASSWORD_CHANGE_RATE_LIMITED` | Too many failed attempts |

---

## 4. Mobile app: roles

One account can hold several roles. Users never create a second account for a new role.

| Role | How a user gets it |
| --- | --- |
| CUSTOMER | Automatically at registration |
| JOB_SEEKER | Request it; active immediately |
| RESTAURANT_OWNER | Request it; active immediately. Each restaurant still needs approval (planned for a later phase). |
| SERVICE_PROVIDER, SELLER, EMPLOYER, DOCTOR, ADVOCATE, RIDER | Request it with profile details. It becomes `PENDING` until an admin approves it. |

**Role `status` values**

| Status | Meaning |
| --- | --- |
| `ACTIVE` | Usable now |
| `PENDING` | Waiting for admin approval |
| `REJECTED` | Rejected. The user can request it again with corrected details. |
| `SUSPENDED` | Suspended by an admin. The user can't request it again; only an admin can reinstate it. |

Only roles listed in `activeRoles` can be used.

### GET `/api/roles` (public)

Lists every role from the database, with the rules for getting it and the profile fields it needs. Use this to build the "become a seller / doctor / ..." forms.

**Response `200`** (shortened)

```json
{
  "success": true,
  "message": "Application roles",
  "data": {
    "roles": [
      { "roleKey": "CUSTOMER", "displayName": "Customer", "autoAssigned": true, "selfRequestable": false, "approvalRequired": false, "profileFields": [] },
      { "roleKey": "JOB_SEEKER", "displayName": "Job Seeker", "autoAssigned": false, "selfRequestable": true, "approvalRequired": false, "profileFields": [] },
      {
        "roleKey": "DOCTOR", "displayName": "Doctor", "autoAssigned": false, "selfRequestable": true, "approvalRequired": true,
        "profileFields": [
          { "name": "specialization", "required": true, "type": "string", "maxLength": 150 },
          { "name": "qualification", "required": false, "type": "string", "maxLength": 255 },
          { "name": "registrationNo", "required": true, "type": "string", "maxLength": 120 },
          { "name": "clinicName", "required": false, "type": "string", "maxLength": 180 },
          { "name": "consultationFee", "required": false, "type": "money" }
        ]
      },
      {
        "roleKey": "RIDER", "displayName": "Rider", "autoAssigned": false, "selfRequestable": true, "approvalRequired": true,
        "profileFields": [
          { "name": "vehicleType", "required": true, "type": "enum", "values": ["BICYCLE", "MOTORCYCLE", "CAR", "VAN", "OTHER"] },
          { "name": "vehicleNumber", "required": false, "type": "string", "maxLength": 40 }
        ]
      },
      { "roleKey": "RESTAURANT_OWNER", "displayName": "Restaurant Owner", "autoAssigned": false, "selfRequestable": true, "approvalRequired": false, "profileFields": [], "note": "Each restaurant must be approved separately before it is visible." }
    ]
  }
}
```

**Profile fields for each role**

| Role | Required | Optional |
| --- | --- | --- |
| SERVICE_PROVIDER | none | `headline`, `bio`, `experienceYears` (whole number, 0–80), `fullName`, `phone`, `serviceCategoryId` (active SERVICE category id), `servicePublicIds` (≤50 ACTIVE + published catalog services of that category; needs `serviceCategoryId`), `serviceArea`, `visitCharge` (amount), `address`, `availableTimings`; Base Location: `baseLatitude` + `baseLongitude` (together, not 0,0), `baseLocality`, `baseCity`, `baseDistrict`, `baseState`, `basePostalCode`, `baseCountryCode` (2 letters); `serviceCoverage` (`[{ "servicePublicId", "coverageRadiusKm" }]`: one entry per selected service, radius ≤ the Admin maximum, otherwise `400 COVERAGE_RADIUS_ABOVE_MAXIMUM`; a service without an entry gets the Admin default radius) |
| SELLER | `businessName` | `businessAddress` |
| EMPLOYER | `companyName` | `companyDescription`, `websiteUrl` |
| DOCTOR | `specialization`, `registrationNo` (must be unique) | `qualification`, `clinicName`, `consultationFee` |
| ADVOCATE | `practiceArea`, `barRegistrationNo` (must be unique) | `qualification`, `courtName`, `consultationFee` |
| RIDER | `vehicleType` | `vehicleNumber` |
| JOB_SEEKER, RESTAURANT_OWNER | none (send no `profile`) | none |

### POST `/api/users/me/role-requests` (signed in)

**Request (approval role)**

```json
{
  "roleKey": "DOCTOR",
  "profile": { "specialization": "Cardiology", "registrationNo": "WBMC-12345", "consultationFee": 500 }
}
```

**Response `201`**

```json
{
  "success": true,
  "message": "Role requested. It will be active after admin approval.",
  "data": { "role": { "roleKey": "DOCTOR", "displayName": "Doctor", "status": "PENDING", "approvalRequired": true, "requestedAt": "2026-12-07T12:21:59.779Z" } }
}
```

**Request (role without approval)**

```json
{ "roleKey": "JOB_SEEKER" }
```

**Response `201`**

```json
{
  "success": true,
  "message": "Role added",
  "data": { "role": { "roleKey": "JOB_SEEKER", "displayName": "Job Seeker", "status": "ACTIVE", "approvalRequired": false, "requestedAt": "2026-12-07T12:21:59.793Z" } }
}
```

**Errors**

| Status | Code | Cause |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | A profile field is missing or invalid (fields appear as `profile.<name>`), or an unexpected field was sent |
| `403` | `ROLE_NOT_REQUESTABLE` | For example CUSTOMER, which is automatic |
| `403` | `ROLE_SUSPENDED` | This role was suspended for the user |
| `404` | `ROLE_NOT_FOUND` | No such role, for example `ADMIN` |
| `409` | `ROLE_ALREADY_ACTIVE` | The user already has this role |
| `409` | `ROLE_REQUEST_PENDING` | A request is already waiting for review |
| `409` | `PROFESSIONAL_ID_IN_USE` | The registration or bar number is used by another account |

### GET `/api/users/me/role-requests` (signed in)

Returns `{ roles, activeRoles }`, the same as the roles part of `GET /api/users/me`.

### GET `/api/users/me/roles/{roleKey}` (signed in, role-protected)

Only works if the user currently holds `roleKey`. It returns the user's own details for that role.

**Request**

```
GET /api/users/me/roles/DOCTOR
Authorization: Bearer <accessToken>
X-Active-Role: DOCTOR
```

**Response `200`**

```json
{
  "success": true,
  "message": "Role details",
  "data": {
    "roleKey": "DOCTOR",
    "status": "ACTIVE",
    "profile": {
      "specialization": "Cardiology", "qualification": null, "registrationNo": "WBMC-12345", "clinicName": null,
      "consultationFee": "500.00", "verificationStatus": "APPROVED", "createdAt": "2026-12-07T12:21:59.779Z"
    }
  }
}
```

For roles without profile details (CUSTOMER, JOB_SEEKER, RESTAURANT_OWNER), `profile` is `null`.

**Errors**

| Status | Code | Cause |
| --- | --- | --- |
| `403` | `ROLE_REQUIRED` | The user doesn't hold this role, or it isn't active yet |
| `403` | `ACTIVE_ROLE_MISMATCH` | `X-Active-Role` names a different role |

---

## 5. Admin panel

Admin login is separate from mobile-app login. An admin is a user with an **ACTIVE** row in `admin_users` and at least one admin role. App roles such as SELLER never give admin access.

Admin tokens use audience `pbs-admin`. Every admin login, logout and decision is written to `admin_audit_logs`.

### POST `/api/admin/auth/login`

**Request**

```json
{ "email": "admin@yourdomain.com", "password": "********" }
```

**Response `200`**

```json
{
  "success": true,
  "message": "Admin login successful",
  "data": {
    "user": { "id": "a943f55e-e799-496b-a7b4-bf86e17cc608", "fullName": "Super Admin", "email": "admin@yourdomain.com", "phone": "+919000000001", "avatarUrl": null, "status": "ACTIVE", "emailVerified": false, "phoneVerified": false, "lastLoginAt": "2026-12-07T12:21:59.840Z", "createdAt": "2026-12-07T12:20:19.029Z" },
    "admin": {
      "status": "ACTIVE",
      "roles": ["SUPER_ADMIN"],
      "permissions": ["admins.manage", "ads.approve", "advocates.manage", "audit_logs.view", "commissions.manage", "doctors.manage", "food_orders.view", "jobs.manage", "payments.refund", "payments.view", "products.approve", "providers.manage", "reports.view", "restaurants.manage", "riders.manage", "roles.review", "sellers.manage", "services.approve", "users.manage", "users.view", "wallets.adjust", "wallets.view"],
      "isSuperAdmin": true
    },
    "tokens": { "tokenType": "Bearer", "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...", "accessTokenExpiresIn": 900, "refreshTokenExpiresAt": "2026-12-08T00:21:59.836Z" }
  }
}
```

The refresh token is **not** in the JSON. The response sets it as a cookie instead:

```
Set-Cookie: pbs_admin_rt=<token>; Max-Age=43200; Path=/api/admin/auth; Expires=...; HttpOnly; Secure; SameSite=Strict
```

- `Secure` is set in production. It can be turned off for plain-HTTP local development with `ADMIN_COOKIE_SECURE=false`, but the server refuses to start in production with that setting.
- The cookie is sent back only to `/api/admin/auth/*`. JavaScript can't read it.
- Keep the access token in memory only. After a page reload, get a new one with `POST /api/admin/auth/refresh`.
- Failed logins never set a cookie.

### Browser request rules (CSRF protection)

Every cookie-based admin call (`refresh`, and `logout` when the cookie is present) must:
- send `X-Requested-With: XMLHttpRequest`;
- come from an `Origin` listed in `CORS_ORIGINS`. A missing `Origin` is also refused.

Requests that break these rules get `403 CSRF_CHECK_FAILED`. Browser requests must use `credentials: "include"`.

### POST `/api/admin/auth/refresh`

No body. The browser sends the refresh token in the cookie.
- **Response `200`**: the same shape as login, without `refreshToken`, plus a new `Set-Cookie` that replaces the old token (rotation).
- **Admin rights are checked again** on every refresh.
- **If an old token is sent again** (`REFRESH_TOKEN_REUSED`), the whole session is ended.
- **The cookie is cleared only when the refresh session can never be used again.** The codes are listed in the table below, except `REFRESH_TOKEN_MISSING`, where there is no cookie to clear. The decision uses the error code, not the HTTP status.
- **`CSRF_CHECK_FAILED` never clears or rotates the cookie.** It is a blocked request, not an ended session.
- **Other admin endpoints never set or clear the cookie.** Authorization errors such as `PERMISSION_DENIED` and `SUPER_ADMIN_REQUIRED` leave the session untouched.

| Status | Code | Cause |
| --- | --- | --- |
| `401` | `REFRESH_TOKEN_MISSING` | No `pbs_admin_rt` cookie was sent |
| `401` | `INVALID_REFRESH_TOKEN` | The cookie is malformed or unknown, or belongs to a mobile-app session |
| `401` | `SESSION_EXPIRED`, `SESSION_REVOKED`, `REFRESH_TOKEN_REUSED` | The session has ended. Sign in again. |
| `403` | `CSRF_CHECK_FAILED` | Missing `X-Requested-With`, or an untrusted `Origin` |
| `403` | `ADMIN_ACCESS_DENIED`, `ADMIN_DISABLED`, `ADMIN_NO_ROLES`, `ACCOUNT_SUSPENDED` | Admin access was removed after login |

### POST `/api/admin/auth/logout`

Accepts the access token (`Authorization: Bearer`), the cookie, or both, so a sign-out still works after the access token has expired.
- **When the cookie is present**, the CSRF rules above apply.
- **The call is idempotent.** It always clears the cookie, and a cookie for a session that has already ended still returns `200`.
- **Each ended session** is written to the audit log as `ADMIN_LOGOUT`.
- **If neither the access token nor the cookie is sent**, the call fails with `401 AUTH_REQUIRED`.

**Errors**

| Status | Code | Cause |
| --- | --- | --- |
| `401` | `INVALID_CREDENTIALS` | Wrong password, unknown email, **or the user isn't an admin**. All three get the same response. |
| `403` | `ADMIN_DISABLED` | The admin account is disabled |
| `403` | `ADMIN_NO_ROLES` | The admin account has no admin role assigned |
| `403` | `ACCOUNT_SUSPENDED` | The user account is suspended |
| `429` | `LOGIN_RATE_LIMITED` | Too many failed attempts |

### Other admin endpoints

| Method and path | Access | Purpose |
| --- | --- | --- |
| `POST /api/admin/auth/refresh` | Admin refresh cookie + CSRF rules | Rotates the cookie and returns a new access token (see above) |
| `POST /api/admin/auth/logout` | Access token and/or refresh cookie | Ends this admin session (see above) |
| `GET /api/admin/auth/me` | Admin | The current admin, their roles and permissions |
| `GET /api/admin/users` | Permission `users.view` | List app users (search, filters, pagination) |
| `GET /api/admin/users/{publicId}` | `users.view` | One user, with roles, role profiles and account flags |
| `POST /api/admin/users/{publicId}/status` | `users.manage` | Suspend or reactivate a user account |
| `GET /api/admin/role-requests` | Permission `roles.review` | List role requests |
| `GET /api/admin/role-requests/{userPublicId}/{roleKey}` | `roles.review` | One request, with its profile details |
| `POST /api/admin/role-requests/{userPublicId}/{roleKey}/decision` | `roles.review` | Approve, reject or suspend |
| `GET /api/admin/audit-logs` | `audit_logs.view` | Audit log |
| `GET /api/admin/rbac/permissions` | Super Admin only | Admin roles and the permission list |
| `GET /api/admin/dashboard/summary` | Any active admin (content filtered by permission) | Dashboard statistics |
| `GET /api/admin/dashboard/trends?days=7\|30\|90` | Any active admin (content filtered by permission) | Daily dashboard trends |
| `GET /api/admin/service-bookings` | `services.approve` | Service bookings, read-only (search, status / service / scheduled-date filters, sort, max 50 per page, real status counts) |
| `GET /api/admin/service-bookings/{bookingId}` | `services.approve` | One booking: service and address snapshots, customer / provider summary, event timeline (read-only) |
| `GET /api/admin/settings/service-booking` | `services.approve` | Effective booking settings, defaults and the save `version` |
| `PUT /api/admin/settings/service-booking` | Super Admin only | Change the accepted-booking cancellation cutoff `{ cancelCutoffMinutes, expectedVersion }`; 409 `SETTINGS_CHANGED` when someone saved in between |
| `GET /api/admin/providers/{userPublicId}/coverage?page=1&pageSize=20` | `roles.review` | One provider's complete coverage, **read-only** (Phase 6.11): Base Location, listings (paginated) with radius vs the current maximum and the coverage centre, each listing's Additional Service Areas, requested-service radii, legacy provider-wide areas (separate section) and the settings in force. `404 PROVIDER_NOT_FOUND` for an unknown provider, a user without a provider profile or a deleted account. Full contract: `docs/SERVICE_PROVIDER_COVERAGE_API.md` §6.4 |
| `GET /api/admin/service-listings?providerPublicId={userPublicId}` | `services.approve` | The existing listings list with the optional provider filter (Phase 6.11). It combines with `q`, `categoryId`, `servicePublicId`, `status`, `sort` and pagination. An invalid id is `400 VALIDATION_ERROR` on `providerPublicId`. `counts` stay platform-wide. |

**Errors that apply to every admin endpoint**

| Status | Code | Cause |
| --- | --- | --- |
| `401` | `AUTH_REQUIRED`, `INVALID_TOKEN`, `TOKEN_EXPIRED`, `SESSION_REVOKED` | Same meanings as for the mobile app |
| `403` | `ADMIN_ACCESS_DENIED` | No longer an active admin |
| `403` | `PERMISSION_DENIED` | Missing permission. `details.required` lists what is needed. |
| `403` | `SUPER_ADMIN_REQUIRED` | The endpoint is for the Super Admin only |

### GET `/api/admin/users?q=priya&status=ACTIVE&roleKey=DOCTOR&page=1&pageSize=20`

All query parameters are optional. Only safe fields are returned (never password hashes or tokens).

| Parameter | Values | Default |
| --- | --- | --- |
| `q` | Up to 100 characters. Matches name, email or phone (partial, `%` and `_` are treated literally), or an exact user `id` (public UUID) | None |
| `status` | `ACTIVE`, `PENDING`, `SUSPENDED`, `DELETED` | All |
| `roleKey` | Any role key. Matches users who **actively** hold the role (for approval roles, the profile must be `APPROVED`) | All |
| `registeredFrom`, `registeredTo` | `YYYY-MM-DD`, inclusive, in the reporting timezone (`REPORTING_UTC_OFFSET`, default `+05:30`). `registeredFrom` must not be after `registeredTo`. | None |
| `sort` | `newest`, `oldest` (by registration date) | `newest` |
| `page` | 1 or more | 1 |
| `pageSize` | 1–100 | 20 |

**Response `200`**

```json
{
  "success": true,
  "message": "Users",
  "data": {
    "items": [
      {
        "id": "99f391bc-1f9b-489e-a642-a17179e64ce7",
        "fullName": "Test User",
        "email": "user@example.com",
        "phone": "+919402253614",
        "avatarUrl": null,
        "status": "ACTIVE",
        "lastLoginAt": "2026-12-07T12:21:14.000Z",
        "createdAt": "2026-11-02T09:10:00.000Z",
        "activeRoles": ["CUSTOMER", "DOCTOR"],
        "isAdmin": false
      }
    ],
    "pagination": { "page": 1, "pageSize": 20, "total": 1 }
  }
}
```

### GET `/api/admin/users/{publicId}`

Returns `user` (same public fields as `GET /api/users/me`), `profile`, `roles`, `activeRoles` and `account`.

- Each entry in `roles` has `roleKey`, `status` and `profile`. For approval roles (SERVICE_PROVIDER, SELLER, EMPLOYER, DOCTOR, ADVOCATE, RIDER) `profile` holds that role's profile fields; for other roles it is `null`.
- `account` is `{ "isAdmin": false, "isSelf": false, "activeSessions": { "app": 1, "admin": 0 }, "allowedActions": ["SUSPEND"] }`. `allowedActions` is empty for your own account and for admin accounts.

**Errors:** `404 USER_NOT_FOUND`.

### POST `/api/admin/users/{publicId}/status`

**Request**

```json
{ "status": "SUSPENDED", "reason": "Repeated fraudulent bookings" }
```

| Status | Allowed when the account is | Notes |
| --- | --- | --- |
| `SUSPENDED` | `ACTIVE` | `reason` is required (3–500 characters). All of the user's sessions (app and admin) are revoked in the same transaction, so their tokens stop working immediately. |
| `ACTIVE` | `SUSPENDED` | `reason` is optional (up to 500 characters) |

The change and its audit log entry (`USER_SUSPENDED` or `USER_REACTIVATED`, `target_type` `user`, metadata `{ userPublicId, from, to, reason, sessionsRevoked }`) are written in one transaction.

**Response `200`**

```json
{
  "success": true,
  "message": "User suspended",
  "data": { "user": { "id": "99f391bc-1f9b-489e-a642-a17179e64ce7" }, "previousStatus": "ACTIVE", "status": "SUSPENDED", "sessionsRevoked": 2 }
}
```

**Errors**

| Status | Code | Cause |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Unknown status, or suspension without a reason |
| `403` | `CANNOT_CHANGE_OWN_STATUS` | Admins can't change their own account status |
| `403` | `CANNOT_CHANGE_ADMIN_STATUS` | Admin accounts can't be suspended or reactivated here |
| `404` | `USER_NOT_FOUND` | No such user |
| `409` | `INVALID_STATUS_TRANSITION` | For example suspending an account that's already suspended, or a `PENDING`/`DELETED` account |

### GET `/api/admin/role-requests?status=PENDING&roleKey=DOCTOR&q=priya&page=1&pageSize=20`

All query parameters are optional.

| Parameter | Values | Default |
| --- | --- | --- |
| `status` | `PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED`, `ALL` | `PENDING` |
| `roleKey` | Any role that needs approval | All of them |
| `q` | Up to 100 characters. Matches the applicant's name, email or phone, or an exact user `id` | None |
| `page` | 1 or more | 1 |
| `pageSize` | 1–100 | 20 |

**Response `200`**

```json
{
  "success": true,
  "message": "Role requests",
  "data": {
    "items": [
      {
        "roleKey": "DOCTOR",
        "status": "PENDING",
        "requestedAt": "2026-12-07T12:21:14.983Z",
        "user": { "id": "99f391bc-1f9b-489e-a642-a17179e64ce7", "fullName": "Test User", "email": "user@example.com", "phone": "+919402253614", "status": "ACTIVE" }
      }
    ],
    "pagination": { "page": 1, "pageSize": 20, "total": 1 }
  }
}
```

### GET `/api/admin/role-requests/{userPublicId}/{roleKey}`

Returns the request (`roleKey`, `status`, `requestedAt`), the applicant (`id`, `fullName`, `email`, `phone`, `status`, `avatarUrl`, `createdAt`), the role's profile details, and:

- `allowedDecisions`: the decisions valid for the current status, for example `["APPROVE", "REJECT"]` for a pending request.
- `lastDecision`: the most recent decision from the audit log, or `null`: `{ "decision": "REJECT", "from": "PENDING", "to": "REJECTED", "note": "Licence unreadable", "decidedAt": "…", "admin": { "fullName": "…" } }`.

### POST `/api/admin/role-requests/{userPublicId}/{roleKey}/decision`

**Request**

```json
{ "decision": "APPROVE", "note": "Registration verified" }
```

| Decision | Allowed when the request is | Result |
| --- | --- | --- |
| `APPROVE` | PENDING, REJECTED or SUSPENDED | `APPROVED`; the role becomes active |
| `REJECT` | PENDING | `REJECTED` |
| `SUSPEND` | APPROVED | `SUSPENDED` (for EMPLOYER: `REJECTED`, because the schema has no SUSPENDED value for employers) |

**Response `200`**

```json
{
  "success": true,
  "message": "Role request approved",
  "data": { "roleKey": "DOCTOR", "user": { "id": "58861407-d2ff-4077-b642-43de2086d71c" }, "previousStatus": "PENDING", "status": "APPROVED" }
}
```

**Errors**

| Status | Code | Cause |
| --- | --- | --- |
| `400` | `ROLE_HAS_NO_APPROVAL` | For example JOB_SEEKER, which doesn't go through approval |
| `404` | `ROLE_REQUEST_NOT_FOUND` | No such request |
| `409` | `INVALID_STATUS_TRANSITION` | For example rejecting a request that's already approved |
| `409` | `COVERAGE_RADIUS_ABOVE_MAXIMUM` | SERVICE_PROVIDER approval or re-approval: a saved coverage radius is above the CURRENT Admin maximum. Nothing changes; `details.services[]` gives `serviceName`, `savedRadiusKm`, `maxRadiusKm`, `source`. The radius is never reduced automatically: correct it with `PATCH /api/admin/provider-coverage/{userPublicId}/services/{servicePublicId}` (`roles.review`), then approve again. |

Approving a SERVICE_PROVIDER also creates a `PENDING_APPROVAL` listing for each requested service that has none yet, with the radius the provider chose for it (otherwise the Admin default radius). Existing listings and their radii are never changed by approval.

### GET `/api/admin/audit-logs?action=ADMIN_LOGIN_FAILED&page=1&pageSize=20`

**Response `200`**

```json
{
  "success": true,
  "message": "Audit logs",
  "data": {
    "items": [
      {
        "id": 41,
        "action": "ROLE_REQUEST_APPROVED",
        "targetType": "user",
        "targetId": 78,
        "ipAddress": "127.0.0.1",
        "userAgent": null,
        "metadata": { "roleKey": "DOCTOR", "from": "PENDING", "to": "APPROVED", "note": "Registration verified" },
        "createdAt": "2026-12-07T12:21:59.872Z",
        "admin": { "id": "a943f55e-e799-496b-a7b4-bf86e17cc608", "fullName": "Super Admin", "email": "admin@yourdomain.com" }
      }
    ],
    "pagination": { "page": 1, "pageSize": 20, "total": 41 }
  }
}
```

**Actions recorded today**

- `ADMIN_LOGIN_SUCCESS`
- `ADMIN_LOGIN_FAILED`, with `metadata.reason` set to `INVALID_CREDENTIALS`, `NOT_AN_ADMIN`, `ADMIN_DISABLED`, `ADMIN_NO_ROLES` or `ACCOUNT_<status>`
- `ADMIN_LOGOUT`
- `ROLE_REQUEST_APPROVED`, `ROLE_REQUEST_REJECTED`, `ROLE_SUSPENDED`
- `SUPER_ADMIN_INITIALIZED`

Passwords, hashes, tokens and OTPs are never recorded.

### Dashboard: GET `/api/admin/dashboard/summary` and GET `/api/admin/dashboard/trends`

Both endpoints are read-only and write nothing to the audit log. Any active admin may call them.
- **Each section is returned only when the admin holds one of its permissions.** The Super Admin gets everything.
- **A missing section means "not available to you".** A `0` means zero.
- **Every count and amount is calculated by the database.**
- **Money** is a 2-decimal string, always grouped by `currency`.

| Section / series | Permission (any one) | Contents |
| --- | --- | --- |
| `users` / `registrations` | `users.view`, `reports.view` | Non-deleted accounts by status, plus accounts holding the CUSTOMER role. Registrations per day. |
| `providers`, `riders` | `providers.manage` / `riders.manage`, `roles.review`, `reports.view` | Active role holders (a `user_roles` row and an `APPROVED` profile) and pending requests |
| `roleRequests` | `roles.review` | Pending requests, total and per role (the same as `GET /role-requests`) |
| `services`, `products`, `jobs`, `restaurants` | `services.approve` / `products.approve` / `jobs.manage` / `restaurants.manage`, `reports.view` | Totals, active/published and pending approval |
| `serviceBookings` / `serviceBookings` | `services.approve`, `reports.view` | Local Service bookings by stage, open complaints, created today, scheduled today. Bookings created per day. |
| `foodOrders` / `foodOrders` | `food_orders.view`, `reports.view` | Order counts by stage, orders per day |
| `shoppingOrders` / `shoppingOrders` | `reports.view` | Order counts by stage, orders per day |
| `payments` / `payments` | `payments.view` | Counts by status. Per currency: collected (`SUCCESS`, `PARTIALLY_REFUNDED`, `REFUNDED`), refunded (refunds with `SUCCESS`) and net. Captured payments per day by `paid_at`. |
| `revenue` / `revenue` | `payments.view` | Platform commission from the `commissions` table, per payment currency |
| `recentActivity` | `audit_logs.view` | The latest 8 audit entries: action, time and admin name. No IP addresses, user agents or emails. |
| `pendingApprovals` | the queue's own permission: `roles.review`, `services.approve`, `products.approve`, `jobs.manage`, `restaurants.manage`, `ads.approve` | Counts waiting for a decision |

`reports.view` never unlocks money.

**Trends**
- **Query parameter:** `days` must be `7`, `30` or `90` (default `30`). Any other value or unknown parameter gets `400 VALIDATION_ERROR`.
- **Points:** one point per calendar day, oldest first, including days with zero.
- **Time zone:** days are counted in `REPORTING_UTC_OFFSET` (default `+05:30`), and the response returns it as `utcOffset`.
- **Period totals** (`total`, `totals`) are also calculated in SQL.

```json
{ "days": 7, "utcOffset": "+05:30", "from": "2026-12-01", "to": "2026-12-07",
  "series": {
    "registrations": { "total": 12, "points": [{ "date": "2026-12-01", "count": 2 }] },
    "payments": { "total": 3, "currencies": ["INR"], "totals": [{ "currency": "INR", "amount": "750.00" }],
                  "points": [{ "date": "2026-12-01", "count": 1, "amounts": { "INR": "250.00" } }] } } }
```

---

## 6. Health

| Endpoint | Response |
| --- | --- |
| `GET /api/health` | `200` while the API is running |
| `GET /api/health/db` | `200` while the database is reachable; `503` with a safe reason when it isn't |

---

## 7. Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Invalid input. See `details`. |
| `INVALID_JSON` | 400 | The request body isn't valid JSON |
| `INVALID_CURRENT_PASSWORD` | 400 | Wrong current password when changing password |
| `PASSWORD_NOT_SET` | 400 | Change password on a Google-only account, which has no password |
| `ROLE_HAS_NO_APPROVAL` | 400 | The role doesn't use admin approval |
| `AUTH_REQUIRED` | 401 | No access token was sent |
| `INVALID_TOKEN` | 401 | The token is invalid, forged, or for the wrong audience |
| `TOKEN_EXPIRED` | 401 | The access token expired. Refresh it. |
| `SESSION_REVOKED` | 401 | The user logged out, logged out all devices, or changed their password |
| `INVALID_CREDENTIALS` | 401 | Wrong email or password |
| `INVALID_REFRESH_TOKEN` | 401 | Unknown refresh token |
| `REFRESH_TOKEN_MISSING` | 401 | Admin refresh was called without the `pbs_admin_rt` cookie |
| `SESSION_EXPIRED` | 401 | The refresh token or session expired |
| `REFRESH_TOKEN_REUSED` | 401 | An old refresh token was sent again, so the session was ended |
| `ACCOUNT_INACTIVE` | 401 | The account no longer exists |
| `FIREBASE_TOKEN_INVALID` | 401 | Google sign-in: not a valid Firebase ID token for this project |
| `FIREBASE_TOKEN_EXPIRED` | 401 | Google sign-in: the Firebase ID token expired |
| `FIREBASE_TOKEN_REVOKED` | 401 | Google sign-in: the Firebase ID token was revoked |
| `GOOGLE_SIGN_IN_REQUIRED` | 401 | Google sign-in: the Firebase token is not from a Google sign-in |
| `FIREBASE_ACCOUNT_DISABLED` | 403 | Google sign-in: the Firebase user is disabled |
| `GOOGLE_EMAIL_NOT_VERIFIED` | 403 | Google sign-in: no Google-verified email, so no account can be created |
| `ACCOUNT_SUSPENDED` | 403 | The account is suspended |
| `ACCOUNT_PENDING` | 403 | The account isn't active yet |
| `ROLE_REQUIRED` | 403 | The endpoint needs a role the user doesn't actively hold |
| `ROLE_NOT_GRANTED` | 403 | `X-Active-Role` names a role the user doesn't hold |
| `ACTIVE_ROLE_MISMATCH` | 403 | `X-Active-Role` doesn't match the role the endpoint needs |
| `ROLE_NOT_REQUESTABLE` | 403 | The role can't be requested |
| `ROLE_SUSPENDED` | 403 | The role is suspended for this user |
| `CSRF_CHECK_FAILED` | 403 | A cookie-based admin request came from an untrusted `Origin` or without `X-Requested-With` |
| `ADMIN_ACCESS_DENIED` | 403 | Not an active admin |
| `ADMIN_DISABLED` | 403 | The admin account is disabled |
| `ADMIN_NO_ROLES` | 403 | The admin has no admin role |
| `PERMISSION_DENIED` | 403 | The admin is missing a required permission |
| `SUPER_ADMIN_REQUIRED` | 403 | The endpoint is for the Super Admin only |
| `CANNOT_CHANGE_OWN_STATUS` | 403 | An admin tried to change their own account status |
| `CANNOT_CHANGE_ADMIN_STATUS` | 403 | Admin accounts can't be suspended or reactivated through the users API |
| `NOT_FOUND` | 404 | Unknown route |
| `ROLE_NOT_FOUND` | 404 | No such role |
| `ROLE_REQUEST_NOT_FOUND` | 404 | No such role request |
| `USER_NOT_FOUND` | 404 | No such user |
| `ADDRESS_NOT_FOUND` | 404 | Saved address not found, or it belongs to another customer (customer addresses and provider discovery `addressId`; see `CUSTOMER_ADDRESSES_API.md`) |
| `ADDRESS_LOCATION_MISSING` | 400 | Provider discovery with an `addressId` whose saved address has no coordinates |
| `ADDRESS_LIMIT` | 409 | The customer already has 20 saved addresses |
| `BOOKING_NOT_FOUND` | 404 | Service booking not found, or it belongs to another customer / provider |
| `PROVIDER_NOT_FOUND` | 404 | Booking: no provider with this `providerPublicId` |
| `PROVIDER_NOT_AVAILABLE` | 409 | Booking: the provider or their listing for this service is not bookable now (inactive, not approved, no published listing) |
| `OUTSIDE_SERVICE_AREA` | 409 | Booking: the provider does not cover the selected saved address |
| `CANNOT_BOOK_OWN_SERVICE` | 409 | Booking: a provider tried to book their own listing |
| `BOOKING_TIME_TOO_SOON` | 400 | Booking: `scheduledAt` is less than 30 minutes ahead (configurable) |
| `BOOKING_TIME_TOO_FAR` | 400 | Booking: `scheduledAt` is more than 30 days ahead (configurable) |
| `DUPLICATE_BOOKING` | 409 | Booking: an open booking with the same provider at the same time already exists |
| `IDEMPOTENCY_KEY_REUSED` | 409 | Booking: the `idempotencyKey` was already used for a different request |
| `BOOKING_LIMIT` | 409 | Booking: the customer already has 10 bookings waiting for a provider (configurable) |
| `INVALID_BOOKING_TRANSITION` | 409 | The booking's status does not allow this action (e.g. accepting twice) |
| `BOOKING_STATUS_CHANGED` | 409 | The booking was changed by another request at the same moment; refresh |
| `BOOKING_EXPIRED` | 409 | The provider tried to accept after the booking time |
| `BOOKING_NO_LONGER_ELIGIBLE` | 409 | The provider tried to accept while the listing is paused/rejected or the service withdrawn |
| `CANCELLATION_WINDOW_CLOSED` | 409 | An accepted booking can no longer be cancelled (less than 60 minutes before the start, configurable) |
| `SETTINGS_CHANGED` | 409 | Admin booking or provider coverage settings: someone saved a newer value after this page was loaded (stale `expectedVersion`); reload and save again |
| `COVERAGE_RADIUS_ABOVE_MAXIMUM` | 400 / 409 | 400: a coverage radius above the Admin maximum was sent (never capped). 409: approval refused because a saved radius is above the current maximum (see `details.services`) |
| `COVERAGE_UPDATES_DISABLED` | 403 | The Admin turned off coverage changes for approved providers |
| `SERVICE_AREA_LIMIT` | 409 | The listing already has the maximum number of Additional Service Areas (`details.maxAreasPerListing`, `details.areasUsed`) |
| `SERVICE_AREA_DUPLICATE` | 409 | An area with the same centre and radius already exists |
| `LISTING_ARCHIVED` | 409 | The coverage radius of an ARCHIVED listing cannot be changed |
| `COVERAGE_SERVICE_NOT_FOUND` | 404 | Admin radius correction: the provider has not requested or listed this service |
| `ACCOUNT_EXISTS` | 409 | The email or phone is already registered |
| `ACCOUNT_LINK_REQUIRED` | 409 | Google sign-in: the email belongs to an account not linked to this Google account (accounts are never merged automatically) |
| `ROLE_ALREADY_ACTIVE` | 409 | The user already has this role |
| `ROLE_REQUEST_PENDING` | 409 | A request for this role is already pending |
| `PROFESSIONAL_ID_IN_USE` | 409 | The registration or bar number is already used |
| `INVALID_STATUS_TRANSITION` | 409 | The decision or account status change isn't allowed from the current status |
| `PAYLOAD_TOO_LARGE` | 413 | The request body is over 1 MB |
| `RATE_LIMITED`, `LOGIN_RATE_LIMITED`, `PASSWORD_CHANGE_RATE_LIMITED` | 429 | Too many requests. See `retryAfterSeconds`. |
| `DATABASE_ERROR`, `INTERNAL_ERROR` | 500 | A server problem. Try again later. |
| `GOOGLE_AUTH_NOT_CONFIGURED`, `FIREBASE_UNAVAILABLE` | 503 | Google sign-in can't be used right now: Firebase isn't configured on the server, or couldn't be reached |

---

## 8. Recommended mobile app flow

1. **Register or log in** with email + password, or **sign in with Google** (send the Firebase ID token to `POST /api/auth/google`). Both return the same tokens. Save `refreshToken` in secure storage and keep `accessToken` in memory.
2. **Call APIs** with `Authorization: Bearer <accessToken>`.
3. **On `401 TOKEN_EXPIRED`:** call `POST /api/auth/refresh` once, save the NEW refresh token, then retry the request. If the refresh itself fails, go to the login screen.
4. **On app start:** if a refresh token is stored, call refresh to get a fresh access token.
5. **To show role options:**
   - Use `activeRoles` for features the user can use now.
   - Use `roles[].status` to show "pending approval" and similar states.
   - Use `GET /api/roles` to build the request forms.
6. **When acting as a role** (for example the seller dashboard): send `X-Active-Role: SELLER`.
7. **On logout:** call `POST /api/auth/logout`, then delete the stored tokens.
