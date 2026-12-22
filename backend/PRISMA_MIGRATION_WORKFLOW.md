# Prisma Migration Workflow — Single-Database Policy

How the database is configured, checked and changed in PARA BANDHU SEVA.

- **Who this is for:** anyone who runs Prisma commands, scripts or tests in this project.
- **Policy (Phase 6.2, decided by the project owner):** the **only** permitted database is **`parabandhu_seva`**. No test, temporary, shadow, restore-check or rehearsal database may be created or used.
- **Status:** the safeguards below are implemented and tested. Any command that changes `parabandhu_seva` needs explicit approval each time; those are marked **[APPROVAL]**.

This document replaces the earlier test-database workflow (Step D). [docs/PRISMA_MIGRATIONS.md](docs/PRISMA_MIGRATIONS.md) and [docs/MAIN_DATABASE_PLAN.md](docs/MAIN_DATABASE_PLAN.md) are kept as history only.

---

## 1. Configuration

Required in `backend/.env`. Names only; never put values in documentation.

| Variable | Required | Notes |
| --- | --- | --- |
| `DB_NAME` | **yes** | Must be exactly `parabandhu_seva`. Missing or any other value: every script, the API and the Prisma CLI stop at start-up with a `[database-policy]` error. There is no fallback. |
| `DB_HOST`, `DB_PORT`, `DB_USER` | recommended | Defaults `127.0.0.1`, `3306`, `root` |
| `DB_PASSWORD` | if the server needs one | May be empty only when the MariaDB account has no password (local XAMPP). Required in production. |
| `DB_CONNECTION_LIMIT`, `DB_PRISMA_CONNECTION_LIMIT` | no | Pool sizes |

**Where the rules live**

| File | What it enforces |
| --- | --- |
| `src/config/databasePolicy.js` | The single name `parabandhu_seva`; the refusals and their messages (no secrets in them) |
| `src/config/env.js` | Refuses a missing or different `DB_NAME` when it loads, before anything can connect |
| `src/config/database.js` (mysql2) and `src/config/prisma.js` (Prisma Client) | Both use `env.js`, so the API always uses `DB_NAME`. With `NODE_ENV=test` both refuse every connection. |
| `prisma.config.js` | Prisma CLI → `parabandhu_seva` only, built from the same `DB_*` settings; command allowlist (`scripts/lib/prismaCliGuard.js`) |
| `prisma.deploy.config.js` + `scripts/lib/deployGuard.js` | Guarded path: target `parabandhu_seva` only, `--confirm` by name, small allowlist |
| `scripts/lib/throwawayDatabase.js`, `scripts/lib/restoreCompare.js`, `scripts/setup-test-db.js` | Every helper that would create or drop a database now refuses before sending SQL |

So the Prisma CLI and the application runtime always use the same database. Neither one can silently pick a different one.

---

## 2. Prisma commands

| Command | Use | Allowed? |
| --- | --- | --- |
| `npm run prisma:validate` | Checks `schema.prisma` (no connection) | yes |
| `npm run prisma:generate` | Generates the Prisma Client into `generated/prisma` (no connection) | yes |
| `npm run prisma:check` | `validate` + `migrate diff --from-config-datasource --to-schema … --exit-code`: does `schema.prisma` match `parabandhu_seva`? Read-only. | yes |
| `npx prisma migrate status` | Applied and pending migrations. Read-only. | yes |
| `npx prisma db pull --print` | Prints what Prisma introspects. Read-only; does not change any file. | yes |
| `npm run prisma:migration:create -- <name>` | Drafts `migration.sql` from `schema.prisma` changes with a read-only diff against `parabandhu_seva`. Writes a file only. | yes |
| `npm run prisma:migration:check` | Static review of the migration files: review marker, destructive SQL, validate, annotation counts. No connection. | yes |
| `npx prisma migrate deploy` | Applies pending, reviewed migrations to `parabandhu_seva` | **[APPROVAL]**, only with `PRISMA_MIGRATE_DEPLOY_CONFIRM=parabandhu_seva` (section 4) |
| `npx prisma db pull` (without `--print`) | Would overwrite `schema.prisma` and its `///` annotations | **refused** |
| `npx prisma db push` | Changes the schema without a migration; can drop data | **refused** |
| `npx prisma migrate dev` | Needs a shadow database; can reset data | **refused** |
| `npx prisma migrate reset` | Drops all tables and data | **refused** |
| `npx prisma migrate resolve …` | Rewrites migration history | **refused** |
| `npx prisma db execute`, `db seed`, `studio`, `debug` | Arbitrary SQL, data seeding, data editing, configuration output | **refused** |
| `migrate diff --from-migrations / --to-migrations / --shadow-database-url / --from-empty` | Need a shadow database, or skip the configured database | **refused** |

A refusal happens in `prisma.config.js`, **before Prisma opens any connection**, and prints a `[database-policy]` message.

Also never:
- run any Prisma command with an explicit `--url` / `--datasource` to another database
- edit applied migrations or `_prisma_migrations`
- add files to `database/migrations`: the old SQL runner is frozen and accepts only `parabandhu_seva` as its target

---

## 3. How to verify the active database

All read-only:

```powershell
cd backend
npm run prisma:check                                                          # "No difference detected."
npx prisma migrate status                                                     # "Database schema is up to date!"
node scripts/prisma-deploy.js status --use-env-file --confirm parabandhu_seva # applied / pending, legacy 001 + 002
npm run db:audit                                                              # structure, CHECK / ON UPDATE / JSON_VALID counts, row counts (no personal data)
```

- `GET /api/health/db` on the running API reports the configured database name and whether the connection works.
- `npm run db:audit` compares against the `0_init` baseline. Differences that come only from later migrations (currently `user_auth_identities`, `service_catalog`, nullable `users.phone` / `users.password_hash`) are expected. `npm run prisma:check` is the authoritative drift check.

---

## 4. Changing the schema [APPROVAL]

**Develop and review** (nothing reaches the database):
1. Edit `prisma/schema.prisma`, including `///` annotations for CHECK (`/// @check name: clause`), `/// @onUpdate CURRENT_TIMESTAMP` and `/// @json`.
2. `npm run prisma:validate`
3. `npm run prisma:migration:create -- <snake_case_name>`. This writes a draft marked `-- REVIEW REQUIRED`.
4. Review the SQL by hand with the MariaDB checklist (section 6). Then delete the `-- REVIEW REQUIRED` line.
5. `npm run prisma:migration:check`. It must end with `[migration:check] OK`.
6. `npm run test:safe`

**Apply to `parabandhu_seva`** (only after explicit approval of that migration):
1. Stop the API. Check that nothing listens on its port: `netstat -ano | findstr LISTENING`.
2. Back up, outside the project folder. The password is prompted locally and is never typed into a file:
   ```powershell
   & "C:\xampp\mysql\bin\mysqldump.exe" --user=root --password --single-transaction --routines --triggers --events --hex-blob --default-character-set=utf8mb4 --result-file="D:\Backups\parabandhu_seva\parabandhu_seva_YYYY-MM-DD_before-<migration>.sql" parabandhu_seva
   node scripts/db-audit.js --json | Out-File -Encoding utf8 "D:\Backups\parabandhu_seva\audit_YYYY-MM-DD_before-<migration>.json"
   ```
   Check that the dump ends with `-- Dump completed`.
3. `npx prisma migrate status`. Only the approved migration may be pending.
4. Apply:
   ```powershell
   $env:PRISMA_MIGRATE_DEPLOY_CONFIRM = "parabandhu_seva"
   npx prisma migrate deploy
   Remove-Item Env:PRISMA_MIGRATE_DEPLOY_CONFIRM
   ```
5. Afterwards: `npx prisma migrate status`, `npm run prisma:check`, `npm run db:audit`. Compare with the saved audit. Then start the API and check the affected admin pages.

> **Limitation of this policy:** migrations can no longer be rehearsed on a copy, and a backup can no longer be restore-tested on this server. Both would need a second database. The first time a migration runs is on `parabandhu_seva`. Keep migrations small and additive, and back up every time.

The guarded `scripts/prisma-deploy.js verify | baseline | deploy` commands are **disabled**, because they build temporary databases. Only `status` remains.

---

## 5. Testing under the policy

| Command | What it does |
| --- | --- |
| `npm run test:safe` | Runs only the backend test files that need **no database**: `databasePolicy`, `unit`, `docs`, `adminServices`, `prismaSchema`, `prismaBaseline`, `prismaWorkflow`. They run with `NODE_ENV=test`, so any attempt to connect fails instead of reaching `parabandhu_seva`. One unit test that reads the database is skipped, with the reason shown. |
| `npm test` | **Stops at `npm run test:db`**, which refuses to create the old test database. The other backend test files create users, sessions, admins and databases, so they cannot run under this policy. They are kept unchanged, not deleted. |
| admin panel `npm test` (Vitest), `npm run lint`, `npm run check:js-only` | No database (mocked API). Allowed. |
| admin panel `npm run test:e2e` (Playwright) | **Cannot run.** It rebuilds a test database and seeds test admins. The backend refuses to start with that configuration. |

Rules:
- Never create test users, bookings or other records in `parabandhu_seva`.
- Never point a test at `parabandhu_seva`, and never disable a database guard to make a test pass.
- Test new logic with pure functions and mocked Prisma/mysql2 clients, as `tests/adminServices.test.js` does.

---

## 6. MariaDB review checklist for every migration

| Check | What to look for |
| --- | --- |
| `MODIFY` / `CHANGE` | MariaDB replaces the whole column definition. Restate `DEFAULT`, `ON UPDATE CURRENT_TIMESTAMP`, `CHECK` and `JSON_VALID`, or they are lost. |
| New tables | `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`, `BIGINT UNSIGNED` ids, `DATETIME(3)` timestamps |
| JSON | `LONGTEXT` + `CHECK (json_valid(col))` and `/// @json` |
| CHECK | Prisma never generates them; write them by hand and add `/// @check` |
| ENUM | Only add values, at the end |
| DROP / RENAME / DELETE / TRUNCATE | Not without a written reason and separate approval; `prisma:migration:check` blocks them |
| `NOT NULL` on existing tables | Needs a default |
| Non-transactional DDL | MariaDB commits each DDL statement. A failure halfway leaves the migration partly applied. Keep each migration small. |

---

## 7. Recovery

| Situation | Action |
| --- | --- |
| A command was refused | Nothing was changed. Read the `[database-policy]` message. |
| A migration applied but is unwanted | Write a new forward migration through section 4. Never edit or delete the applied one. |
| `migrate deploy` failed halfway | Stop the API. `npx prisma migrate status` shows it as failed. Restore the section 4 backup [APPROVAL, separate]: `& "C:\xampp\mysql\bin\mysql.exe" --user=root --password parabandhu_seva -e "source D:/Backups/parabandhu_seva/<dump>.sql"`, then the checks in section 3. |
