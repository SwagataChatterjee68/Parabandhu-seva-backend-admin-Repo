# PARA BANDHU SEVA: Admin Panel

The admin panel for Para Bandhu Seva. It is built with Next.js (App Router) in **JavaScript only**: there are no TypeScript files and no `tsconfig.json`.

It talks to the shared backend in `../backend` through its REST API. The panel has no database access of its own and no business logic. The backend checks every permission; the panel only uses permissions to decide what to show.

## Requirements

- Node.js 22 or later (tested with 24)
- The backend running (`cd ../backend && npm run dev`, on http://localhost:5000)

## Setup

```powershell
cd admin-panel
npm install
copy .env.example .env.local   # then adjust if needed
npm run dev                    # http://localhost:3000
```

| Variable | Example | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:5000/api` | The backend's base URL. It is public: it's embedded in the browser bundle at build time. Never put secrets in a `NEXT_PUBLIC_` variable. |

The backend's `CORS_ORIGINS` must include the panel's address (by default `http://localhost:3000`).

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server on port 3000 |
| `npm run build` / `npm start` | Builds for production, then serves that build |
| `npm run lint` | Runs ESLint |
| `npm test` | Runs the unit and component tests (Vitest + React Testing Library; MSW fakes the API in these tests only) |
| `npm run test:e2e` | **Cannot run under the single-database policy (Phase 6.2):** the backend refuses the test database, see `backend/PRISMA_MIGRATION_WORKFLOW.md`. Previously: runs the end-to-end tests (Playwright). These start the **real backend on port 5100 against the test database `parabandhu_seva_test`** and the panel on port 3100. Your real database is never used. The first time, run `npx playwright install chromium`. |
| `npm run check:js-only` | Fails if any `.ts`/`.tsx` file or `tsconfig.json` appears |

## Structure

```
src/
  app/                 routes (App Router)
    layout.jsx         root layout: fonts, metadata, providers
    providers.jsx      theme, TanStack Query, tooltips, toasts
    page.jsx           "/" redirects to /dashboard
    dashboard/         the admin shell and dashboard pages
    not-found.jsx
  components/
    ui/                shadcn/ui primitives (JavaScript)
    layout/            AdminLayout, AdminSidebar, SidebarNav, AdminHeader, Breadcrumbs, ThemeToggle, ProfileMenu
    common/            BrandLogo, PageHeader, StatCard, StatusBadge, EmptyState, ErrorState, LoadingSkeleton
  features/            feature modules (system status now; users, roles and others later)
  constants/           permissions (a mirror of the backend's), navigation
  lib/
    api/               the single HTTP client and endpoint helpers
    auth/              UI permission helpers
    config.js          reads NEXT_PUBLIC_API_URL
    query-client.js    TanStack Query defaults
tests/                 Vitest unit and component tests
e2e/                   Playwright end-to-end tests
```

## Design system

- **Colours** come from the logo: green (`--brand-green`, primary) and orange (`--brand-orange`, accent).
- **Surfaces:** a light grey page, white cards and a light green sidebar.
- **Dark mode** is optional and is switched from the header.
- **Tokens** live in `src/app/globals.css`. Use the Tailwind classes built on them (for example `bg-primary`, `text-brand-orange`, `bg-sidebar`) rather than raw colours.
- **Statuses** always use `StatusBadge`, so every module shows the same status in the same colour.

## Navigation and permissions

`src/constants/navigation.js` lists every module and the permissions that unlock it:

- **Permission rule:** an admin needs any one of the listed permissions.
- **Unfinished modules** show a "Soon" label and can't be clicked.
- **Super Admin:** an admin with `isSuperAdmin: true` (as reported by the backend) sees everything.

A test checks that every permission used here exists in `backend/src/constants/adminPermissions.js`.

## Dashboard

`/dashboard` (`src/features/dashboard/`) shows live figures from `GET /api/admin/dashboard/summary` and `/trends`.

- **Permissions:**
  - The backend returns only the sections the admin may see.
  - The panel checks again with `src/constants/dashboard.js`, an exact mirror of the backend map; a test keeps them equal.
  - A card is shown only when both checks agree. Hidden statistics are never shown as zero.
- **No calculations in the browser:**
  - Totals, sums and money all come from SQL.
  - `dashboard-data.js` only formats values and reshapes series for the charts.
- **States:**
  - Loading placeholders while data loads.
  - A retry button when a request fails.
  - "No data in this period" for empty trends.
  - "No payments yet" and "None recorded" when no money has been recorded.
  - An explanation when the admin's role has no dashboard statistics.
- **Charts** use Recharts with the theme's `--chart-*` colours, so they follow light and dark mode. Amounts in different currencies are never plotted on the same axis.

## Users and role requests

| Page | Permission | What it does |
| --- | --- | --- |
| `/dashboard/users` | `users.view` | Searchable, filterable, paginated list of app users |
| `/dashboard/users/{publicId}` | `users.view` (suspend/reactivate also needs `users.manage`) | Profile, roles with their profile details, account status and actions |
| `/dashboard/role-requests` | `roles.review` | Tabs for All, Pending, Approved, Rejected and Suspended requests, with search and a role filter |
| `/dashboard/role-requests/{userPublicId}/{roleKey}` | `roles.review` | Applicant, application details, latest decision, and approve / reject / suspend |

- **Filters live in the URL** (`src/lib/hooks/use-url-state.js`), so a filtered list can be bookmarked or reloaded. Search is debounced (350 ms); Enter searches straight away.
- **Every action asks for confirmation** (`components/common/ConfirmDialog.jsx`). Suspending an account requires a reason; decision notes are optional. Results appear as toasts, and the affected lists refresh.
- **Buttons follow the backend.** Only the actions the backend lists (`allowedActions`, `allowedDecisions`) are offered. Your own account and admin accounts can't be suspended here.
- **States:** loading skeletons, "no results" messages with a way to clear filters, and errors with a retry button.

## Sign-in and sessions

Admins sign in at `/login` with an existing admin account. The panel has no sign-up, and it never creates accounts. Create the first Super Admin with the backend's `npm run create:super-admin`.

| Token | Where it lives |
| --- | --- |
| Access token (15 minutes) | **Memory only** (`src/lib/auth/token-store.js`). Never in localStorage, sessionStorage or a readable cookie. |
| Refresh token (12 hours) | The backend's **HttpOnly cookie** `pbs_admin_rt` (SameSite=Strict, Path=/api/admin/auth, Secure in production). The panel's JavaScript never sees it. |

**How it works:**
- **On page load** `AdminSessionProvider` calls `POST /admin/auth/refresh`, then `GET /admin/auth/me`, to restore the session. A loader shows meanwhile.
- **Every API call** goes through `apiRequest` in `src/lib/api/client.js`.
  - With `{ auth: true }` it sends the access token.
  - On `401 TOKEN_EXPIRED` or `INVALID_TOKEN` it refreshes **once** and retries **once**. If another request has already refreshed, it reuses that token instead of rotating the cookie again.
  - Only one refresh runs at a time, shared across tabs with the Web Locks API, so the token can't be rotated twice.
- **Cookie calls** send `credentials: "include"` and `X-Requested-With: XMLHttpRequest`. The backend also checks `Origin` against `CORS_ORIGINS`.
- **The session ends** (clear the token, go to `/login?reason=…`) only for specific backend error **codes**, never for an HTTP status alone (see `src/lib/auth/session-events.js`):
  - authentication failures: `SESSION_EXPIRED`, `SESSION_REVOKED`, `REFRESH_TOKEN_REUSED`, `INVALID_REFRESH_TOKEN`, `REFRESH_TOKEN_MISSING`, and so on;
  - removed admin access: `ADMIN_DISABLED`, `ADMIN_NO_ROLES`, `ADMIN_ACCESS_DENIED`, `ACCOUNT_SUSPENDED`, `ACCOUNT_PENDING`.
- **These keep the admin signed in:** `PERMISSION_DENIED`, `SUPER_ADMIN_REQUIRED`, `CSRF_CHECK_FAILED`, `429` and network errors only show a message.
  - `CSRF_CHECK_FAILED` during a session restore shows the "could not check your session" screen with a retry button.
  - It usually means the panel's address is missing from the backend's `CORS_ORIGINS`.
- **Signing out** in one tab signs out every open tab (BroadcastChannel).
- **After sign-in** the admin goes back to the page they asked for (`?next=`). Only `/dashboard…` paths are accepted, so there are no open redirects.

**Known, accepted limitations** (reviewed and accepted in Stage C):
- **Browsers without the Web Locks API** (Chrome before 69, Firefox before 96, Safari before 15.4) can't make tabs take turns refreshing.
  - If two tabs refresh at the same instant, the backend sees the same refresh token twice. It treats that as reuse and ends the session, so the admin must sign in again.
  - Within one tab, refreshes are still single-flight.
- **A lost refresh response:** the server may rotate the cookie, but the response never reaches the browser (for example, the network drops).
  - The browser then still holds the old token. The next refresh is treated as reuse, and the admin must sign in again.
  - This fails safe: the session is never left open.

**Protecting pages:**
- Everything under `/dashboard` is wrapped by `ProtectedRoute` (in `components/auth/AdminShell.jsx`).
- To restrict a page to certain permissions, wrap it in `PermissionGuard`. Admins without access are sent to `/dashboard/access-denied`.
- The sidebar shows only the modules the admin's permissions allow.
- These checks only decide what to show. The backend enforces every permission on every request.

**Local development:**
- The panel must be served from an origin listed in the backend's `CORS_ORIGINS`.
- Over plain `http://localhost` the cookie can't be `Secure`, so the backend leaves it off outside production (`ADMIN_COOKIE_SECURE`).

**End-to-end tests:**
- They reset `parabandhu_seva_test`, then create test admins in it (a Super Admin, a limited auditor, a disabled admin, a users manager and a role reviewer) plus a few fictional app users with role requests.
- The test accounts are defined in `e2e/support/accounts.cjs`. Their passwords exist only for the test database.
- The seed script refuses to run unless the database name ends in `_test`.
