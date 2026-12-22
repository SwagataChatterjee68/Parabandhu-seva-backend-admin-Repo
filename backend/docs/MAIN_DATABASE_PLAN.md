# Single main database: audit and migration plan

> **HISTORY ONLY: superseded by the single-database policy (Phase 6.2).** Steps 0, A and C below were completed on 2026-12-08. Restore checks, rehearsals and test databases described here are no longer permitted. Current rules and commands: [../PRISMA_MIGRATION_WORKFLOW.md](../PRISMA_MIGRATION_WORKFLOW.md).

> **Status (2026-12-08): plan only.** `parabandhu_seva` was inspected **read-only** (`npm run db:audit`).
> Nothing has been changed in it.
> Every step marked **[APPROVAL]** needs explicit approval before it is run, and each step is run and checked separately.

## 1. Audit of `parabandhu_seva` (read-only, 2026-12-08)

`npm run db:audit` runs inside `START TRANSACTION READ ONLY`. It uses only `SELECT` and `SHOW`, and prints counts, never personal data. It compares every table's `SHOW CREATE TABLE` text, line by line, with the verified Prisma baseline `prisma/migrations/0_init`.

| Item | Found |
| --- | --- |
| Server | MariaDB 10.4.32 on localhost:3306; database default `utf8mb4` / `utf8mb4_unicode_ci` |
| Tables | 75 (the baseline has 77) |
| Views, triggers, routines, events | none |
| `schema_migrations` (legacy runner history) | **missing**: no file is recorded as applied |
| Migration 001 (`auth_sessions`) | **structure present and identical** to the baseline (applied before tracking existed) |
| Migration 002 | **not applied** |
| `_prisma_migrations` | not present (not baselined) |
| Everything else from `schema.sql` | **identical** to the baseline, line for line |

**Conclusion:** `parabandhu_seva` = `schema.sql` + migration 001. The only differences from the target schema are exactly what migration 002 and the migration runner add.

## 2. Differences from the verified baseline `0_init`

| Kind | Missing in `parabandhu_seva` |
| --- | --- |
| Tables (2) | `user_role_profiles` (from 002); `schema_migrations` (created by `scripts/migrate.js`) |
| Columns (8) | `roles`: `description`, `is_active`, `is_system`, `self_requestable`, `approval_required`, `profile_schema`, `sort_order`, `updated_at` |
| CHECK constraints (1 of 45) | `roles.chk_roles_customer_protected` (44 of 45 are present) |
| ON UPDATE CURRENT_TIMESTAMP (2 of 14) | `roles.updated_at`, `user_role_profiles.updated_at` (12 of 14 are present) |
| JSON_VALID (2 of 10) | `roles.profile_schema`, `user_role_profiles.profile_data` (8 of 10 are present) |
| ENUM change (1) | `employer_profiles.verification_status` lacks `'SUSPENDED'` |
| Indexes and foreign keys | only those of `user_role_profiles`: unique `uq_user_role_profiles_user_role`; indexes `idx_user_role_profiles_role_status` and `idx_user_role_profiles_reviewer`; FKs to `users` (CASCADE), `roles` (RESTRICT) and `users` as reviewer (SET NULL). Every other index and foreign key is already identical. |
| Extra objects not in the baseline | none |

**Missing migrations:** only **002**. 001 is structurally present but not recorded, because the tracking table does not exist yet.

## 3. Existing data (row counts; must all be preserved)

| Table | Rows | Effect of migration 002 |
| --- | --- | --- |
| `users` | 1 (ACTIVE) | none |
| `user_profiles` | 1 | none |
| `admin_users` | 1 (ACTIVE) | none |
| `admin_user_roles` | 1 | none |
| `admin_roles` | 1 | none |
| `admin_permissions` | 22 | none |
| `admin_role_permissions` | 22 | none |
| `admin_audit_logs` | 5 | none |
| `auth_sessions` | 2 | none (001 is re-run as `CREATE TABLE IF NOT EXISTS`, which does nothing) |
| `roles` | 9 (ids 1–9, the built-in roles) | gains 8 columns. The 9 rows get the policy values below; `id`, `role_key`, `display_name` and `created_at` are unchanged. |
| `user_roles` | 0 (the admin account deliberately holds no marketplace role) | none |
| `employer_profiles` | 0 | ENUM value appended; no rows exist |
| all other tables | 0 | none |

**Assessment:** 002 only adds structures. It deletes, moves and renames nothing.
- **Backfill.** The only data written is the roles backfill (`is_system=1, is_active=1, sort_order=id`, plus the role policy). It runs before the CUSTOMER CHECK is added, so the CHECK is satisfied.
- **Brief locks.** `ALTER TABLE roles` rebuilds a 9-row table, which takes milliseconds. Stop the API during the change so no request waits on the lock.

**Expected values after 002.** These are identical to the verified test database and to the baseline's reference rows:

| role_key | is_active | is_system | self_requestable | approval_required | sort_order |
| --- | --- | --- | --- | --- | --- |
| CUSTOMER | 1 | 1 | 0 | 0 | 1 |
| SERVICE_PROVIDER | 1 | 1 | 1 | 1 | 2 |
| SELLER | 1 | 1 | 1 | 1 | 3 |
| JOB_SEEKER | 1 | 1 | 1 | 0 | 4 |
| EMPLOYER | 1 | 1 | 1 | 1 | 5 |
| DOCTOR | 1 | 1 | 1 | 1 | 6 |
| ADVOCATE | 1 | 1 | 1 | 1 | 7 |
| RIDER | 1 | 1 | 1 | 1 | 8 |
| RESTAURANT_OWNER | 1 | 1 | 1 | 0 | 9 |

## 4. Migration sequence

Run every command in PowerShell, inside `backend/`. Each step ends with a check. **Do not continue if a check fails.**

### Step 0: backup and restore proof [APPROVAL]

```powershell
New-Item -ItemType Directory -Force "D:\Backups\parabandhu_seva" | Out-Null
node scripts/db-audit.js --json | Out-File -Encoding utf8 "D:\Backups\parabandhu_seva\audit_2026-12-08_before-002.json"
& "C:\xampp\mysql\bin\mysqldump.exe" --user=root --password `
  --single-transaction --routines --triggers --events --hex-blob --default-character-set=utf8mb4 `
  --result-file="D:\Backups\parabandhu_seva\parabandhu_seva_2026-12-08_before-002.sql" parabandhu_seva
npm run db:backup-verify -- "D:\Backups\parabandhu_seva\parabandhu_seva_2026-12-08_before-002.sql"
```

- **Password.** `--password` asks for it at the keyboard (press Enter if root has none); it is never stored in a file.
- **No `--databases` flag, on purpose.** The dump then has no `CREATE DATABASE` / `USE`, so restoring it elsewhere can never overwrite `parabandhu_seva`. `db:backup-verify` refuses a dump that has them.
- **What `db:backup-verify` does.** It restores the dump into a temporary database, `parabandhu_seva_restorecheck_test`. It compares the full structure and every row count with `parabandhu_seva` (read-only), then drops the temporary database.
- **Expected:** `[backup-verify] OK: the backup restores to an identical database (75 tables, 65 rows)`.
- **Backup location:** `D:\Backups\parabandhu_seva\`, outside the project folder, so it can never be committed. It contains password hashes and session hashes: keep it private.

### Step A: apply migration 002 with the existing runner [APPROVAL]

1. Stop the API (`npm run dev` / `npm start`).
2. Run:
   ```powershell
   npm run migrate -- --dry-run
   ```
   **Expected:**
   - `Target database: parabandhu_seva`
   - `Pending: 001_auth_sessions.sql, 002_dynamic_marketplace_roles.sql`
   - 001 is listed because the tracking table does not exist yet. Re-running it is a no-op (`CREATE TABLE IF NOT EXISTS`).
3. Run:
   ```powershell
   npm run migrate
   ```
   **Expected:** `Applied 001_auth_sessions.sql`, then `Applied 002_dynamic_marketplace_roles.sql`.

**Expected schema changes:** exactly the items in section 2, nothing else.

### Step B: verify the schema and the data [read-only]

```powershell
npm run db:audit
```

**Expected:**
- `77 tables`
- `001 ... recorded`, `002 ... recorded`
- `Structure versus baseline 0_init: IDENTICAL`
- `CHECK 45/45, ON UPDATE 14/14, JSON_VALID 10/10`
- Row counts equal to the Step 0 audit. The only differences are `schema_migrations=2`, and the roles showing the policy values in section 3.

Then start the API and check:
- `GET http://localhost:5000/api/health/db`
- an admin panel sign-in
- the users and role-requests pages

**If anything differs, stop and use the rollback below.**

### Step C: register the Prisma baseline [APPROVAL, separate from A]

Only after Step B shows `IDENTICAL`, and with a fresh backup (repeat Step 0 with the file name `..._before-prisma-baseline.sql`):

```powershell
$env:PRISMA_DEPLOY_DATABASE_URL = "mysql://root:YOUR_PASSWORD@localhost:3306/parabandhu_seva"   # typed locally, never saved
node scripts/prisma-deploy.js verify   --confirm parabandhu_seva
node scripts/prisma-deploy.js baseline --confirm parabandhu_seva --backup-done
node scripts/prisma-deploy.js status   --confirm parabandhu_seva
Remove-Item Env:PRISMA_DEPLOY_DATABASE_URL
```

If root has no password, the URL is `mysql://root@localhost:3306/parabandhu_seva`.

**Expected output**

| Command | Expected |
| --- | --- |
| `verify` | `CHECK constraints 45/45, ON UPDATE columns 14/14, JSON_VALID 10/10`, `No difference detected.`, `verify: database matches the baseline` |
| `baseline` | `Migration 0_init marked as applied.` |
| `status` | `Database schema is up to date!` |

`baseline` refuses unless:
- 001 and 002 are recorded with matching checksums, and
- `verify` passes.

It **does not run** the baseline SQL. It only creates `_prisma_migrations` with one row. This was proven on throwaway databases in phase P2, with structure and data unchanged.

### Step D: future schema changes with Prisma Migrate [APPROVAL of the transition]

> **Superseded.** The prepared workflow, with the exact commands (`--backup <file.sql>` instead of `--backup-done`), is in [../PRISMA_MIGRATION_WORKFLOW.md](../PRISMA_MIGRATION_WORKFLOW.md). The list below is the original plan, kept as history.

After Step C:
1. **The SQL runner is frozen.** No new files go into `database/migrations`. `schema.sql`, 001, 002 and the rollback scripts stay as history.
2. **Each future change is written as a migration file:** `prisma/migrations/<YYYYMMDDHHMMSS>_<name>/migration.sql`.
   - Draft it with the read-only `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`.
   - Review it by hand, and add any CHECK, ON UPDATE or JSON_VALID it needs (Prisma cannot generate those).
   - Update `schema.prisma` and its `///` annotations.
3. **Test it automatically** on the temporary test database (section 6). The tests apply `0_init` plus the new migration and compare the result.
4. **Back up** (Step 0), then run:
   ```powershell
   node scripts/prisma-deploy.js deploy --confirm parabandhu_seva --backup-done
   ```
   Then run `npm run db:audit`.
5. **Never against `parabandhu_seva`:** `prisma db push`, `prisma migrate reset`, `prisma migrate dev`. The deployment configuration refuses them.

## 5. Rollback

| Step | Rollback |
| --- | --- |
| A (002) | Stop the API, then run `& "C:\xampp\mysql\bin\mysql.exe" --user=root --password parabandhu_seva -e "source D:/Teqsonic Projects/Parabandhu-seva Backend-Admin Repo/database/migrations/rollback/002_dynamic_marketplace_roles.down.sql"`. Right after Step A this loses nothing: the new table and the new ENUM value hold no data yet, and the new role columns hold only the policy values from the backfill. `schema_migrations` then keeps only the 001 row (harmless). Check with `npm run db:audit`: the result must match the Step 0 audit, apart from `schema_migrations`. |
| C (baseline) | `& "C:\xampp\mysql\bin\mysql.exe" --user=root --password parabandhu_seva -e "DROP TABLE _prisma_migrations"`. Nothing else was changed by Step C. |
| Any step, emergency | Restore the Step 0 dump. This means emptying and reloading `parabandhu_seva`, so it needs its own explicit approval, and the API must be stopped. |

## 6. Single-database configuration and testing (proposal)

### Current state

**Application.**
- `backend/.env` has `DB_NAME=parabandhu_seva`, so the API and every admin panel API call already use the main database.
- The admin panel never connects to MariaDB itself; it only calls the API (`admin-panel/.env.local`).
- Nothing redirects the application to another database.

**Prisma development configuration.** `prisma.config.js` is, by the P1/P2 safety rule, forced to `<DB_NAME>_test`, so `npm run prisma:check` reads `parabandhu_seva_test`. **This is the one place that does not point at the main database.**

**Prisma deployment configuration.** `prisma.deploy.config.js` and `scripts/prisma-deploy.js` target only the explicitly confirmed URL, which would be `parabandhu_seva` in Steps C and D.

**Tests.**
- Backend `npm test` and admin `npm run test:e2e` rebuild and use `parabandhu_seva_test`, and it stays on the server afterwards.
- The Prisma P2 tests and `dynamicRoles` create additional throwaway `*_test` databases and drop them again.

### Why the automated tests cannot use `parabandhu_seva`

The tests are destructive by design. They:
- drop and rebuild their database from `schema.sql`
- create and delete fake users, admins and sessions
- suspend accounts and exhaust rate limits
- apply and roll back migrations

Run against the main database, they would delete or mix with real data. Wrapping them in a transaction and rolling back is not possible: they use many connections, real HTTP requests and DDL statements, and MariaDB commits DDL automatically. **They will never be pointed at `parabandhu_seva`.** The existing `_test` guards in `tests/helpers/setup.js`, the E2E seed and `throwawayDatabase.js` stay.

### Proposed changes [APPROVAL] (not implemented yet)

1. **Temporary test database instead of a permanent one.**
   - `npm test` and `npm run test:e2e` create `parabandhu_seva_test` at the start (as now) and **drop it automatically at the end**, also when tests fail. This would be a small wrapper script for the backend and a Playwright `globalTeardown` for the admin panel.
   - Result: between test runs only `parabandhu_seva` exists. A temporary database exists only while tests run.
   - The other option, a separate disposable MariaDB server (for example in Docker), adds tooling the project does not use yet.
2. **Prisma development configuration points at the main database, read-only.**
   - `prisma.config.js` would target `DB_NAME` (`parabandhu_seva`) for read-only commands only: `validate`, `generate`, `migrate status`, `migrate diff`, `db pull --print`.
   - It would refuse `migrate dev`, `migrate reset`, `db push`, `db execute`, `migrate deploy` and `migrate resolve`, using the same argument guard that `prisma.deploy.config.js` already uses.
   - Only the automated tests could deploy, and only to a `*_test` name.
   - This **replaces the P1 rule** "the Prisma CLI may only reach `*_test`", which is why it needs approval.
3. **One source of truth for deployment.** `scripts/prisma-deploy.js` could build its URL from the same `backend/.env` `DB_*` settings, instead of a separately typed URL. `--confirm parabandhu_seva` and `--backup-done` would still be required.
4. **After Step D:** the test database is built with `prisma migrate deploy` (`0_init` + later migrations) instead of `schema.sql` + the SQL runner.

## 7. Tools added for this plan (all read-only towards `parabandhu_seva`)

| Command | What it does |
| --- | --- |
| `npm run db:audit` | Section 1 report; `--json` for a saved copy |
| `npm run db:backup-verify -- <dump>` | Section 4, Step 0 restore proof (temporary `*_restorecheck_test` database, always dropped) |
| `node scripts/prisma-deploy.js status\|verify ...` | Read-only checks through the guarded deployment configuration |
