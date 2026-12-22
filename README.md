# PARA BANDHU SEVA

A multi-service marketplace platform: local and legal services, doctors, advocates, jobs, shopping, food delivery and rides.

One shared backend serves both the **Customer Mobile App** and the **Super Admin Panel**.

## Repository layout

| Path | Purpose |
| --- | --- |
| `backend/` | Node.js + Express.js REST API (CommonJS) on port 5000 |
| `backend/docs/API.md` | **API reference** with request and response examples for mobile app and admin panel integration |
| `admin-panel/` | Next.js + React + Tailwind CSS admin dashboard (from Phase 5) |
| `database/schema.sql` | The original MariaDB schema. **Never edited.** |
| `database/migrations/` | Approved additions to the schema, applied in name order. Each runs once per database and is recorded in the `schema_migrations` table. |
| `database/migrations/rollback/` | Manual rollback scripts. Never run automatically; read the warnings inside and back up first. |

## Requirements

- Node.js 22 or later
- XAMPP with MariaDB 10.4.x, with the MySQL module started

## Backend quick start

```powershell
cd backend
npm install
copy .env.example .env        # then edit .env (see "Environment variables")
npm run migrate               # applies database/migrations to DB_NAME (safe to repeat)
npm run dev                   # restarts automatically when code changes
```

Open http://localhost:5000/api/health and http://localhost:5000/api/health/db to check it's running.

### All commands (run inside `backend/`)

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the API in development mode, with automatic restart |
| `npm start` | Start the API |
| `npm run migrate` | Apply pending `database/migrations/*.sql` files to the database in `DB_NAME` (already-applied files are skipped) |
| `npm run migrate -- --dry-run` | Only list the pending migrations; changes nothing |
| `npm run seed:super-admin -- --email ... --name "..." --phone ...` | Create the first Super Admin (see below) |
| `npm run test:safe` | Run the backend tests that need **no database** (single-database policy, see [Testing](#testing)) |
| `npm run test:db` | **Disabled** (single-database policy): refuses to create a separate test database |
| `npm test` | Stops at `npm run test:db` (disabled). Use `npm run test:safe`. |
| `npm run prisma:generate` | Generate the Prisma Client into `backend/generated/prisma` (also runs automatically after `npm install`) |
| `npm run prisma:validate` | Check that `prisma/schema.prisma` is valid |
| `npm run prisma:check` | Validate the schema and compare it with the **test** database; fails if they differ |
| `npm run db:audit` | **Read-only** report on the database in `DB_NAME`: structure compared with the Prisma baseline, migration history, row counts (no personal data). Changes nothing. |
| `npm run db:backup-verify -- "<dump.sql>"` | **Disabled** (single-database policy): it needed a temporary restore database |
| `npm run prisma:baseline` | **Disabled** (single-database policy): it needed a throwaway database. `0_init` is already applied and must not change. |
| `npm run prisma:baseline:check` | **Disabled** (single-database policy): it rebuilt the schema in a throwaway database |
| `npm run prisma:migration:create -- <name>` | Draft a new Prisma migration from `schema.prisma` changes (marked `-- REVIEW REQUIRED`; applies nothing). See [backend/PRISMA_MIGRATION_WORKFLOW.md](backend/PRISMA_MIGRATION_WORKFLOW.md). |
| `npm run prisma:migration:check` | Static review of the migration files (review marker, destructive SQL, `prisma validate`, annotation counts). No database connection. |

## Environment variables (`backend/.env`)

`.env` holds secrets and is ignored by Git. Commit only `.env.example`, and never put real secrets in documentation.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | Set `production` on a live server |
| `PORT` | `5000` | API port |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated browser origins allowed to call the API (the admin panel). `*` is refused in production. |
| `TRUST_PROXY` | `false` | Number of reverse-proxy hops in front of the API. See [Deployment](#proxy-https-and-deployment). |
| `HTTPS_ENABLED` | `false` | `true` in production behind HTTPS. Turns on HSTS. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_CONNECTION_LIMIT` | localhost, 3306, root, (empty), parabandhu_seva, 10 | MariaDB connection |
| `DB_PRISMA_CONNECTION_LIMIT` | 5 | Size of the separate Prisma ORM pool (opened only when Prisma is used) |
| `JWT_ACCESS_SECRET` | none (**required**) | Random value of at least 32 characters. The API won't start without it. |
| `JWT_ISSUER` | `parabandhu-seva-api` | JWT `iss` claim |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | Access token lifetime (15 minutes) |
| `APP_REFRESH_TOKEN_TTL_DAYS` | `30` | Mobile app session lifetime |
| `ADMIN_REFRESH_TOKEN_TTL_HOURS` | `12` | Admin session lifetime |
| `REPORTING_UTC_OFFSET` | `+05:30` | Time zone offset used for the dashboard's daily trends (e.g. `+05:30`, `-04:00`) |
| `ADMIN_COOKIE_SECURE` | `true` in production | Marks the admin refresh cookie HTTPS-only. Set `false` only for local http development; production refuses `false`. |
| `BCRYPT_ROUNDS` | `12` | bcrypt cost. Values below 10 are refused outside tests. |
| `DEFAULT_PHONE_COUNTRY_CODE` | `91` | Added to 10-digit phone numbers |
| `REDIS_URL` | (empty) | Shared rate-limit store. **Required when running more than one API instance.** |
| `RATE_LIMIT_GLOBAL_WINDOW_MS` / `_MAX` | 900000 / 100 | All API calls |
| `RATE_LIMIT_LOGIN_WINDOW_MS` | 900000 | Login window (15 minutes) |
| `RATE_LIMIT_LOGIN_MAX` | 5 | Failed logins per IP + email |
| `RATE_LIMIT_LOGIN_ACCOUNT_MAX` | 20 | Failed logins per email, from any IP |
| `RATE_LIMIT_LOGIN_IP_MAX` | 30 | Failed logins per IP, across any emails |
| `RATE_LIMIT_ADMIN_LOGIN_*` | same as login | Admin login, counted separately |
| `RATE_LIMIT_REGISTER_WINDOW_MS` / `_MAX` | 3600000 / 5 | Registrations per IP |
| `RATE_LIMIT_REFRESH_WINDOW_MS` / `_MAX` | 900000 / 30 | Token refreshes per IP |
| `RATE_LIMIT_ADMIN_API_WINDOW_MS` / `_MAX` | 900000 / 600 | Signed-in admin panel calls, per admin (instead of the global limit) |
| `RATE_LIMIT_OTP_*`, `RATE_LIMIT_PASSWORD_RESET_*` | 3 per 10 min, 3 per 15 min | Reserved; no OTP or reset endpoints exist yet |

To generate a JWT secret:

```powershell
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

## Database changes

- `database/schema.sql` is the original schema and is never edited.
- Approved changes are separate migration files:

| Migration | Approved | What it adds |
| --- | --- | --- |
| `001_auth_sessions.sql` | Phase 4, decision D4 | Table `auth_sessions`: login sessions for refresh tokens, logout and revocation. Only SHA-256 hashes of refresh tokens are stored. |

**Connection settings.** Each API database connection sets `sql_mode` to strict and `time_zone` to `+00:00` (decision D5). This affects only the API's own connections, not the server's global settings. Too-long or invalid values raise errors instead of being silently cut off, and all times are stored in UTC.

## Prisma ORM (foundation only)

Prisma is being adopted step by step. **Phase P1 added only the foundation.** No API code uses Prisma yet: every query still goes through `mysql2` (`src/config/database.js`), and the SQL migration files above (`npm run migrate`) remain the only way the database schema changes.

**Versions.** `prisma`, `@prisma/client` and `@prisma/adapter-mariadb` are pinned to exactly **7.10.1**.
- npm's `latest` tag for Prisma points to a Prisma 8 release candidate. So never run an unpinned `npx prisma@latest`; use the `npm run prisma:*` scripts, which use the installed 7.10.1.
- Prisma 8 changes the client workflow, so upgrading to it will be a separate, planned migration.

**Generator.** The schema uses the `prisma-client-js` generator because it produces plain JavaScript that works with CommonJS `require`.
- Prisma marks this generator as deprecated (legacy). Its replacement, `prisma-client`, generates TypeScript only.
- A future Prisma upgrade may require moving to the new generator as a separate migration.

**Files.**

| Path | Purpose |
| --- | --- |
| `backend/prisma/schema.prisma` | Prisma schema for every table, introspected from the database and given readable names. `@@map`/`@map` keep the real table and column names. |
| `backend/prisma.config.js` | Prisma CLI settings. The CLI uses **only** `parabandhu_seva` (from `DB_NAME`) and refuses destructive commands (`migrate dev`, `migrate reset`, `db push`, …) before connecting. See [backend/PRISMA_MIGRATION_WORKFLOW.md](backend/PRISMA_MIGRATION_WORKFLOW.md). |
| `backend/src/config/prisma.js` | One shared Prisma Client (`getPrisma()`), created on first use, using the MariaDB adapter. It has its own small pool (`DB_PRISMA_CONNECTION_LIMIT`). Each connection runs the same strict `sql_mode` and UTC time zone as mysql2 (`src/config/dbSession.js`). `disconnectPrisma()` is called on shutdown. |
| `backend/generated/prisma/` | Generated client. Ignored by Git; recreated by `npm install` or `npm run prisma:generate`. |

**What Prisma's schema format cannot express.** These features are kept in the database by the SQL migrations, and recorded in `schema.prisma` as `///` comments:

| Feature | Comment in `schema.prisma` |
| --- | --- |
| CHECK constraints (45) | `/// @check <name>: <clause>` above the model |
| `ON UPDATE CURRENT_TIMESTAMP` columns (14) | `/// @onUpdate CURRENT_TIMESTAMP` above the field |
| JSON columns (10), mapped as `String` | `/// @json` above the field |

`tests/prismaSchema.test.js` compares these comments with `information_schema`, and fails on any difference. Do not replace database-managed timestamps with `@updatedAt`.

**Baseline (phase P2, prepared, not yet used on the real database).** `backend/prisma/migrations/0_init` is the complete current schema, taken from MariaDB itself. It includes all CHECK, ON UPDATE and JSON_VALID definitions.
- It has been proven only on throwaway `*_test` databases:
  - a new database gets it with `prisma migrate deploy`
  - an existing database is marked with `prisma migrate resolve --applied 0_init`
- A proposed, guarded production path exists (`prisma.deploy.config.js`, `scripts/prisma-deploy.js`), but it is **not approved yet**.
- Details, commands and expected results: [backend/docs/PRISMA_MIGRATIONS.md](backend/docs/PRISMA_MIGRATIONS.md).

**Update (main database Steps A–D).** Migration 002 was applied to `parabandhu_seva` and the baseline `0_init` is registered there (`_prisma_migrations`). The old SQL runner is frozen: future schema changes are Prisma migrations, made and deployed only as described in [backend/PRISMA_MIGRATION_WORKFLOW.md](backend/PRISMA_MIGRATION_WORKFLOW.md). Deploying a migration to `parabandhu_seva` needs explicit approval each time.

**Single-database policy (Phase 6.2).** `parabandhu_seva` is the only permitted database. No test, temporary or shadow database may be created or used, and automated tests may not access the database. The application, the Prisma CLI and every script refuse a missing or different `DB_NAME`. The commands, the forbidden actions and how to verify the active database are all in [backend/PRISMA_MIGRATION_WORKFLOW.md](backend/PRISMA_MIGRATION_WORKFLOW.md). Wherever an earlier section of this README mentions a test database, it describes the old setup.

**Not allowed.**
- Do not run `prisma migrate dev`, `migrate reset` or `db push` anywhere.
- Do not run `migrate deploy` or `migrate resolve` against the real database without explicit approval.
- `npm run migrate` (the SQL files) remains the active migration system until the transition is approved.
- Do not edit `prisma/migrations/0_init/migration.sql` by hand; regenerate it with `npm run prisma:baseline`.

**Differences from mysql2 results** (relevant when modules are converted later):
- `BIGINT` ids come back as `BigInt`. `JSON.stringify` fails on them, so they must be converted before responding.
- `DECIMAL` comes back as a `Decimal` object.
- `TINYINT(1)` comes back as `true`/`false` instead of `1`/`0`.
- Errors use Prisma codes: duplicate key is `P2002`, and a CHECK failure is `P2039` (MariaDB errno 4025 inside `meta`). mysql2 uses `ER_DUP_ENTRY`/errno instead.

## Authentication architecture

```
             Mobile app                          Admin panel
                 │                                    │
   /api/auth/*  (audience pbs-app)    /api/admin/auth/*  (audience pbs-admin)
                 │                                    │
         ┌───────┴────────────────────────────────────┴───────┐
         │ Identity provider: "which user is this?"            │  services/auth/providers/
         │   email + password (bcrypt) · Google (Firebase)     │
         └───────────────────────┬─────────────────────────────┘
                                 │ userId
         ┌───────────────────────┴─────────────────────────────┐
         │ Shared, MariaDB is the source of truth:              │
         │   account status · sessions (auth_sessions) · tokens │
         │   app roles (roles, user_roles, *_profiles)          │
         │   admin RBAC (admin_users, admin_roles, ...)         │
         └──────────────────────────────────────────────────────┘
```

- **One account per person.** Admins are normal `users` rows that also have an ACTIVE `admin_users` row and at least one admin role.
- **Admin login is fully separate from app login.** It has its own endpoint, token audience, session type and rate limits. App tokens are rejected on admin endpoints and admin tokens are rejected on app endpoints.
- **Every protected request re-checks the database:**
  - the session still exists and isn't revoked or expired
  - the account is `ACTIVE`
  - roles and permissions are loaded fresh

  Nothing about authorization is taken from the token or the client.

### JWT and session lifecycle

| | Access token | Refresh token |
| --- | --- | --- |
| Format | JWT, HS256 only (`alg: none` and other algorithms are rejected) | 48 random bytes (not a JWT) |
| Lifetime | 15 minutes | App 30 days / admin 12 hours, fixed from login |
| Contains | `sub` (user public UUID), `sid` (session id), `aud`, `iss`, `typ`, `iat`, `exp`. No email, phone or roles. | — |
| Stored in the database | No | Only its SHA-256 hash, in `auth_sessions` |

- **Refresh** (`/refresh`) returns a new access token **and a new refresh token**. The old refresh token stops working.
- **Reuse detection.** If an old refresh token is presented again, the token was probably stolen, so the whole session is revoked.
- **Logout** revokes the session at once. Because every request checks the session, the access token stops working immediately.
- **Logout-all and password change** revoke the user's other sessions.
- **Suspending an account** blocks all of its tokens on the very next request.

### Application roles (from the `roles` table)

| Role | How a user gets it | Active when |
| --- | --- | --- |
| CUSTOMER | Automatically at registration | Immediately |
| JOB_SEEKER | Self-request | Immediately |
| RESTAURANT_OWNER | Self-request | Immediately. Each restaurant needs separate approval. |
| SERVICE_PROVIDER, SELLER, EMPLOYER, DOCTOR, ADVOCATE, RIDER | Self-request with profile details | An admin approves the profile (`verification_status = APPROVED`) |

- **Where the rules live:** `backend/src/constants/rolePolicy.js`. Any role in the database without a policy there is treated as not requestable.
- **Roles that don't exist:** ADMIN, SUPER_ADMIN and DRIVER are not application roles. RIDER covers rides and deliveries.
- **Status:** a role is usable only when it's `ACTIVE`; the other states are `PENDING`, `REJECTED` and `SUSPENDED`.
- **Role switching.** The optional `X-Active-Role` header picks one of the user's active roles; it can never add one.
- **App permissions.** The schema has no permission table for app roles, so app access is decided by role plus ownership checks: every user endpoint is `/me`-scoped.

### Admin RBAC (from the existing admin tables)

- **Access chain:** `admin_users` (ACTIVE / DISABLED) → `admin_user_roles` → `admin_roles` → `admin_role_permissions` → `admin_permissions`.
- **Super Admin.** `SUPER_ADMIN` holds every permission, and endpoints marked "Super Admin only" require that role.
- **Permission list:** `backend/src/constants/adminPermissions.js` (22 permissions, for example `roles.review`, `audit_logs.view`, `payments.refund`).
- **Audit log.** Admin logins (success and failure), logouts and role decisions are written to `admin_audit_logs`. Decisions are recorded in the same transaction as the change itself. Keys that look sensitive (password, token, secret, otp, hash) are removed from audit metadata.

## First Super Admin setup

Do this once per database (decision D7). Run it yourself in a terminal:

```powershell
cd backend
npm run seed:super-admin -- --email admin@yourdomain.com --name "Your Name" --phone 9876543210
```

1. **The script asks for the password twice, in a hidden prompt.** It's never written to disk, logged or printed; only its bcrypt hash is stored. Password rules: 8–72 characters, at least one letter and one digit.
2. **Type `YES` to confirm.**
3. **In one transaction, the script:**
   - adds the permission list to `admin_permissions`
   - adds the `SUPER_ADMIN` admin role and links every permission to it
   - creates the user (status ACTIVE)
   - adds `admin_users` and `admin_user_roles` rows
   - writes `SUPER_ADMIN_INITIALIZED` to the audit log
4. **Running it again changes nothing.** It stops with "An active Super Admin already exists".

Options:
- **`--link-existing`** promotes an existing user found by `--email`. Their password isn't changed.
- **`--sync-permissions`** only refreshes the permission list, for example after new permissions are added in code.
- **On servers without a terminal**, `SUPER_ADMIN_PASSWORD` can be set for **one** run. Remove it immediately afterwards.

The Super Admin then logs in through `POST /api/admin/auth/login`.

## Security middleware (applied in this order)

1. **Helmet:**
   - CSP `default-src 'none'; frame-ancestors 'none'` (the API returns JSON only)
   - `X-Content-Type-Options: nosniff`
   - `Referrer-Policy: no-referrer`
   - `Cross-Origin-Resource-Policy: same-site`
   - `Cross-Origin-Opener-Policy: same-origin`
   - HSTS (1 year) **only** when `NODE_ENV=production` and `HTTPS_ENABLED=true`
2. **CORS:** only the origins in `CORS_ORIGINS`, credentials allowed, never `*`. CORS doesn't protect against non-browser clients; authentication does. Mobile apps send no `Origin` header and are unaffected.
3. **Global rate limit:** see below.
4. **Body parsing:** a 1 MB limit on JSON and form bodies (`413 PAYLOAD_TOO_LARGE` above that).
5. **`Cache-Control: no-store`** on every `/api` response.
6. **Zod validation on every input.** Unknown fields are rejected, which prevents mass assignment. Emails are lowercased and phone numbers converted to E.164. Ids, numbers, enums and dates are validated.
7. **Authentication and RBAC middleware:** `authenticateUser`, `authenticateAdmin`, `requireRole`, `requirePermission`, `requireSuperAdmin`.
8. **Central error handler:**
   - one JSON error format with stable `code` values
   - no stack traces or messages for 500 errors in production
   - database errors never return SQL text
   - "access denied" database messages are never logged with the database username

**SQL injection protection.** Every query uses `?` placeholders. The only SQL identifiers built in code (table and column names) come from fixed constants, never from user input.

### Rate limiting

| Limiter | Default | Counted by |
| --- | --- | --- |
| Global | 100 / 15 min | Signed-in users per user (people sharing one carrier IP don't block each other); anonymous requests per IP |
| Login, per IP + email | 5 failed / 15 min | Successful logins don't count |
| Login, per email | 20 failed / 15 min | Stops attacks spread over many IPs. Temporary, so no permanent lockout. |
| Login, per IP | 30 failed / 15 min | Stops one IP trying many accounts |
| Admin login | Same three limits, counted separately | |
| Registration | 5 / hour per IP | |
| Refresh | 30 / 15 min per IP | |
| Change password | 5 failed / 15 min per user | |

- **Responses:** `429` with `{ success: false, code, retryAfterSeconds }`, plus standard `RateLimit` and `RateLimit-Policy` headers.
- **Storage:** counters are kept in memory locally. In production, set `REDIS_URL` so every API instance shares the counters.
- **Lockout trade-off:** the per-email limit lets an attacker temporarily (15 minutes) block new password attempts for one targeted email. It never locks the account permanently, and existing sessions keep working.

## Proxy, HTTPS and deployment

- **Proxy and real IPs.** Rate limits and audit logs use the client IP from `req.ip`.
  - Behind Nginx or a load balancer, set `TRUST_PROXY` to the **exact number of proxies** in front of the API (usually `1`). Express then reads the real IP from `X-Forwarded-For`.
  - If it's left at `false` behind a proxy, every user appears to have the proxy's IP and they all share one rate limit.
  - **Never** set `true`: clients could then fake their IP with their own `X-Forwarded-For` header and bypass the limits.
- **HTTPS is required in production.** Tokens are bearer credentials. Terminate TLS at the proxy and set `HTTPS_ENABLED=true` and `NODE_ENV=production`.
- **Secrets.** Store `JWT_ACCESS_SECRET`, `DB_PASSWORD` and `REDIS_URL` in the hosting provider's secret manager or environment, not in files in the repository. Changing `JWT_ACCESS_SECRET` immediately invalidates every access token; refresh tokens keep working.
- **Database account.** The XAMPP `root` account without a password is for local development only, and the API refuses to start in production with `DB_USER=root` or an empty `DB_PASSWORD`. Create a dedicated user limited to `parabandhu_seva` with SELECT, INSERT, UPDATE and DELETE (plus CREATE, ALTER and INDEX only for the account that runs migrations).
- **Redis.** Use a password-protected Redis reachable only from the API servers, for example `REDIS_URL=redis://:password@redis-host:6379` (or `rediss://` for TLS).

## Google Login (Firebase Authentication)

`POST /api/auth/google` signs app users in with Google. The Flutter app signs in with Google and Firebase and sends the **Firebase ID token**. The backend verifies it and returns its own session, exactly like email + password login. Phone or SMS OTP is not implemented.

- **Provider.** `services/auth/providers/google.provider.js` verifies the token with the Firebase Admin SDK (`verifyIdToken(token, true)`). That covers signature, expiry, project audience, issuer, revocation and disabled users. It also requires `sign_in_provider = google.com`. The identity comes only from the verified token. `src/config/firebase.js` initialises the SDK once, lazily.
- **Accounts.**
  - A first Google sign-in creates one ACTIVE `CUSTOMER` account: no password, no phone, `email_verified_at` set. It is linked in `user_auth_identities` by Firebase UID.
  - Later sign-ins match on that UID, never on email.
  - An email that already belongs to an email + password account is **not** linked automatically: `409 ACCOUNT_LINK_REQUIRED`.
  - Simultaneous first sign-ins still create one account (UNIQUE keys plus a re-check).
  - Everything after identification is unchanged: account status, roles, sessions, JWTs and refresh tokens.
- **Schema.** Prisma migration `20261209150009_google_auth_identities` makes `users.phone` and `users.password_hash` NULL-able and adds `user_auth_identities`. The password provider refuses accounts without a password hash.
- **Configuration.** Set `FIREBASE_PROJECT_ID`, plus either `FIREBASE_SERVICE_ACCOUNT_PATH` (a key file kept outside version control, such as `backend/secrets/`) or `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY`. See `backend/.env.example`. Without them the endpoint answers `503 GOOGLE_AUTH_NOT_CONFIGURED` and nothing else is affected.
- **Rate limit.** `RATE_LIMIT_GOOGLE_LOGIN_*`, failed attempts per IP, default 30 per 15 minutes.

Details and error codes: `backend/docs/API.md` › `POST /api/auth/google`.

## Testing

```powershell
cd backend
npm run test:safe
```

- **Single-database policy (Phase 6.2).** There is no separate test database any more, and tests may never use `parabandhu_seva`, which holds real data. Tests run with `NODE_ENV=test`, so the mysql2 pool, the Prisma Client and direct driver connections refuse to connect.
- **`npm run test:safe`** runs the test files that need no database: `databasePolicy`, `unit` (one database check skipped), `docs`, `adminServices`, `prismaSchema`, `prismaBaseline`, `prismaWorkflow`.
- **`npm test`** stops at `npm run test:db`, which refuses. Every other file in the table below creates users, sessions, admins or databases, so it **cannot run under the policy**. These files are kept unchanged. The admin panel's Playwright E2E tests cannot run either; its Vitest tests can.

The table below lists every test file. Its descriptions were written for the earlier test-database setup.

| File | Covers |
| --- | --- |
| `tests/phase3.test.js` | The 46 Phase 3 checks: health, 404, bad JSON, CORS, pool, recovery, error handler, credentials, shutdown, schema |
| `tests/auth.test.js` | Registration, login, password hashing, JWT checks (signature, expiry, `alg:none`, issuer, audience), refresh rotation and reuse detection, logout, account status, profile, password change |
| `tests/googleAuth.test.js` | Google Login: account creation, same account on later sign-ins, no duplicates (including concurrent first sign-ins), invalid / expired / revoked / foreign tokens, disabled Firebase users, unverified email, account status, no automatic linking by email, transaction rollback, passwordless accounts, Firebase configuration handling (offline, throwaway keys) and that tokens are never logged |
| `tests/roles.test.js` | Role discovery from the database, eligibility, requests, approval, multiple roles, role switching, escalation prevention, suspension |
| `tests/admin.test.js` | Super Admin setup and idempotency, admin login, disabled / non-admin / no-role admins, permissions, Super Admin checks, audit log |
| `tests/security.test.js` | Helmet, CORS, body size, validation, SQL injection, mass assignment, IDOR / cross-account access, safe errors, secrets never logged |
| `tests/rateLimit.test.js` | Global (per user / per IP), login (IP + account, account across IPs, IP across accounts), admin login, registration, temporary blocks |
| `tests/unit.test.js` | Phone and email normalization, password policy, tokens, configuration safety, strict SQL mode |
| `tests/prismaSchema.test.js` | Prisma: pinned versions, `prisma validate`, generated client, schema vs test database (`migrate diff` plus fresh introspection), CHECK / ON UPDATE / JSON comments vs `information_schema`, detection self-tests, client session settings and shutdown |
| `tests/prismaBaseline.test.js` | Prisma baseline `0_init` on throwaway `*_test` databases: up to date, full structure equal to the SQL-built schema (incl. 45 CHECK, 14 ON UPDATE, 10 JSON_VALID), reference data, `migrate resolve` on an existing database without changes, P3005 without resolve, and the proposed deployment guard |

## Known limitations

- **No email verification** yet. Accounts are ACTIVE with `emailVerified: false`. The flow and an email provider need approval.
- **No password reset and no OTP** yet. Both need an approved provider and design. Their rate limits are already configured.
- **Phone numbers are collected but not verified.** Google-only accounts have no phone number at all.
- **No account linking.** An existing email + password account can't add Google sign-in yet: Google sign-in with its email returns `409 ACCOUNT_LINK_REQUIRED`. A Google-only account can't set a password (`PASSWORD_NOT_SET`).
- **Doctors and advocates can't upload documents.** The schema only has document tables for providers and riders.
- **Suspending an employer sets REJECTED,** because `employer_profiles.verification_status` has no SUSPENDED value.
- **Restaurant approval, user suspension, and other admin modules** come in Phases 8–9.
- **Expired session rows** remain in `auth_sessions` and need a periodic clean-up job later.
- **Registration reveals that an email or phone is taken** (one generic message, rate-limited). That's unavoidable without an email-verification flow.
- **Admin audit-log entries include the internal numeric `targetId`.** This is visible only to admins with `audit_logs.view`.
