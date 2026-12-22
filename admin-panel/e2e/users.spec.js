import { expect, test } from "@playwright/test";
import { ACCOUNTS, API_URL, APP_USERS, adminApi, openSidebarSection, signIn, visibleText } from "./support/helpers";

// Stage E - user management against the REAL backend and the isolated test
// database. The people used here are test-only rows created by
// e2e/support/seed-test-db.cjs (see APP_USERS in accounts.cjs).

const usersTable = (page) => page.getByRole("table", { name: "Users" });
const userRow = (page, name) => usersTable(page).getByRole("row").filter({ hasText: name });
const toast = (page, text) => page.locator("[data-sonner-toast]").filter({ hasText: text });

/** Opens a user's details page through the list search. */
async function openUser(page, name) {
  await page.goto(`/dashboard/users?q=${encodeURIComponent(name)}`);
  await userRow(page, name).getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

/** Signs a test app user in through the mobile-app API (like the app would). */
async function appLogin(request, user) {
  return request.post(`${API_URL}/auth/login`, { data: { email: user.email, password: user.password } });
}

test.describe("users list (Super Admin)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("sidebar links open the list; search is debounced and kept in the URL", async ({ page }) => {
    await openSidebarSection(page, "User Management");
    await page.locator("aside").getByRole("link", { name: "All Users" }).click();
    await expect(page).toHaveURL(/\/dashboard\/users$/);
    await expect(page.getByRole("heading", { level: 1, name: "Users" })).toBeVisible();
    await expect(userRow(page, "E2E Member")).toBeVisible();

    await page.getByRole("searchbox", { name: "Search users" }).fill("e2e.member@");
    await expect(page).toHaveURL(/\?q=e2e\.member%40$/);
    await expect(usersTable(page).getByRole("row")).toHaveCount(2); // header + one user
    await expect(userRow(page, "E2E Member")).toContainText("Customer");

    // The search lives in the URL, so a reload keeps it.
    await page.reload();
    await expect(page.getByRole("searchbox", { name: "Search users" })).toHaveValue("e2e.member@");
    await expect(usersTable(page).getByRole("row")).toHaveCount(2);
  });

  test("filters by status, role (sidebar shortcut) and registration date", async ({ page }) => {
    await page.goto("/dashboard/users");
    await page.getByLabel("Status").selectOption("SUSPENDED");
    await expect(page).toHaveURL(/status=SUSPENDED/);
    await expect(userRow(page, "E2E Suspended")).toBeVisible();
    await expect(userRow(page, "E2E Member")).toHaveCount(0);

    await page.locator("aside").getByRole("link", { name: "Job Seekers" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Job Seekers" })).toBeVisible();
    await expect(userRow(page, "E2E Seeker")).toBeVisible();
    await expect(usersTable(page).getByRole("row")).toHaveCount(2);
    // Exactly one sidebar entry is highlighted.
    await expect(page.locator("aside").getByRole("link", { name: "Job Seekers" })).toHaveAttribute("aria-current", "page");
    await expect(page.locator("aside").getByRole("link", { name: "All Users" })).not.toHaveAttribute("aria-current");

    await page.goto("/dashboard/users?from=2025-01-01&to=2025-01-31");
    await expect(page.getByLabel("Registered from")).toHaveValue("2025-01-01");
    await expect(userRow(page, "E2E Seeker")).toBeVisible();
    await expect(usersTable(page).getByRole("row")).toHaveCount(2);

    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard\/users$/);
  });

  test("paginates with an accurate total", async ({ page }) => {
    await page.goto("/dashboard/users?pageSize=10");
    const pager = page.getByRole("navigation", { name: "Pagination" });
    await expect(pager).toContainText("Showing 1–10 of");
    const total = Number((await pager.textContent()).match(/of (\d+) users/)[1]);
    expect(total).toBeGreaterThan(10);

    await pager.getByRole("button", { name: "Next page" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(pager).toContainText(`Showing 11–${Math.min(20, total)} of ${total} users`);
    await expect(usersTable(page).getByRole("row")).toHaveCount(Math.min(10, total - 10) + 1);
    await expect(pager.getByRole("button", { name: "Previous page" })).toBeEnabled();
  });

  test("an empty search shows the empty state; an unknown user id shows 'not found'", async ({ page }) => {
    await page.goto("/dashboard/users?q=no-such-person-xyz");
    await expect(visibleText(page, "No users match these filters")).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(userRow(page, "E2E Member")).toBeVisible();

    await page.goto("/dashboard/users/00000000-0000-4000-8000-000000000000");
    // (Next.js also renders an empty role="alert" route announcer, so look inside <main>.)
    await expect(page.getByRole("main").getByRole("alert")).toContainText("User not found");
  });

  test("user details show profile, roles with statuses and account data", async ({ page }) => {
    await openUser(page, "E2E Advocate");
    // Next.js keeps the previous page mounted but hidden, so only count visible text.
    await expect(visibleText(page, APP_USERS.advocate.email)).toBeVisible();
    const roles = page.getByRole("list", { name: "User roles" });
    await expect(roles.getByRole("listitem").filter({ hasText: "Customer" })).toContainText("Active");
    const advocate = roles.getByRole("listitem").filter({ hasText: "Advocate" });
    await expect(advocate).toContainText("Pending");
    await advocate.getByRole("link", { name: "Review Advocate request" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Advocate request" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("button", { name: "Suspend account" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "breadcrumb" })).toContainText("Details");
  });

  test("the session survives a refresh on a deep link, and no token is readable by page scripts", async ({ page }) => {
    await openUser(page, "E2E Advocate");
    const url = page.url();
    await page.reload();
    await expect(page).toHaveURL(url);
    await expect(page.getByRole("heading", { level: 1, name: "E2E Advocate" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Suspend account" })).toBeVisible();
    const readable = await page.evaluate(
      () => JSON.stringify({ ...window.localStorage }) + JSON.stringify({ ...window.sessionStorage }) + document.cookie
    );
    expect(readable).not.toMatch(/eyJ|pbs_admin_rt/); // no JWT, no refresh cookie
  });

  test("the admin's own account and other admin accounts cannot be suspended", async ({ page, playwright }) => {
    await openUser(page, ACCOUNTS.superAdmin.name);
    await expect(visibleText(page, "This is your own account")).toBeVisible();
    await expect(page.getByRole("button", { name: /suspend account/i })).toHaveCount(0);

    await openUser(page, "E2E analyst");
    await expect(visibleText(page, "This is an admin account")).toBeVisible();
    await expect(page.getByRole("button", { name: /suspend account/i })).toHaveCount(0);

    // The backend refuses both, whatever the UI shows.
    const request = await playwright.request.newContext();
    const api = await adminApi(request, ACCOUNTS.superAdmin);
    const list = await (await api.get("/admin/users?q=test.example.com&pageSize=100")).json();
    const self = list.data.items.find((u) => u.email === ACCOUNTS.superAdmin.email);
    const analyst = list.data.items.find((u) => u.email === ACCOUNTS.analyst.email);
    const own = await api.post(`/admin/users/${self.id}/status`, { status: "SUSPENDED", reason: "E2E self check" });
    expect(own.status()).toBe(403);
    expect((await own.json()).code).toBe("CANNOT_CHANGE_OWN_STATUS");
    const other = await api.post(`/admin/users/${analyst.id}/status`, { status: "SUSPENDED", reason: "E2E admin check" });
    expect(other.status()).toBe(403);
    expect((await other.json()).code).toBe("CANNOT_CHANGE_ADMIN_STATUS");
    await request.dispose();
  });
});

test.describe("suspend and reactivate (users.manage)", () => {
  test("suspending signs the user out everywhere, blocks login, and is audit-logged", async ({ page, playwright }) => {
    const app = await playwright.request.newContext();
    const login = await appLogin(app, APP_USERS.member);
    expect(login.status()).toBe(200);
    const appToken = (await login.json()).data.tokens.accessToken;
    const me = () => app.get(`${API_URL}/auth/me`, { headers: { Authorization: `Bearer ${appToken}` } });
    expect((await me()).status()).toBe(200);

    await signIn(page, ACCOUNTS.manager);
    await openUser(page, "E2E Member");
    await expect(visibleText(page, "1 app")).toBeVisible(); // the session opened above

    await page.getByRole("button", { name: "Suspend account" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("signed out of every device");
    // A reason is required before the suspension can be confirmed.
    await expect(dialog.getByRole("button", { name: "Suspend account" })).toBeDisabled();
    await dialog.getByLabel(/reason/i).fill("E2E test: suspension check");
    await dialog.getByRole("button", { name: "Suspend account" }).click();

    await expect(toast(page, "Account suspended")).toContainText("1 active session signed out.");
    await expect(dialog).toBeHidden();
    await expect(visibleText(page, "Account suspended").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Reactivate account" })).toBeVisible();
    await expect(visibleText(page, "0 app")).toBeVisible();

    // The app session is gone and the account cannot sign in.
    expect((await me()).status()).toBe(401);
    const blocked = await appLogin(app, APP_USERS.member);
    expect(blocked.status()).toBe(403);
    expect((await blocked.json()).code).toBe("ACCOUNT_SUSPENDED");
    await app.dispose();

    // Audit log entry written by the same transaction (read as the Super Admin).
    const request = await playwright.request.newContext();
    const api = await adminApi(request, ACCOUNTS.superAdmin);
    const logs = await (await api.get("/admin/audit-logs?action=USER_SUSPENDED")).json();
    const entry = logs.data.items.find((i) => i.metadata?.reason === "E2E test: suspension check");
    expect(entry).toBeTruthy();
    expect(entry.metadata).toMatchObject({ from: "ACTIVE", to: "SUSPENDED", sessionsRevoked: 1 });
    expect(JSON.stringify(logs)).not.toMatch(/password|\$2b\$|refreshToken/i);
    await request.dispose();
  });

  test("reactivating lets the user sign in again", async ({ page, playwright }) => {
    await signIn(page, ACCOUNTS.manager);
    await openUser(page, "E2E Suspended");
    await page.getByRole("button", { name: "Reactivate account" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Reactivate account" }).click();
    await expect(toast(page, "Account reactivated")).toBeVisible();
    await expect(page.getByRole("button", { name: "Suspend account" })).toBeVisible();

    const app = await playwright.request.newContext();
    expect((await appLogin(app, APP_USERS.suspended)).status()).toBe(200);
    await app.dispose();
  });

  test("cancelling the confirmation changes nothing", async ({ page }) => {
    await signIn(page, ACCOUNTS.manager);
    await openUser(page, "E2E Seeker");
    await page.getByRole("button", { name: "Suspend account" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toBeHidden();
    await page.reload();
    await expect(visibleText(page, "Account active")).toBeVisible();
  });
});

test.describe("permissions", () => {
  test("users.view only: can browse, cannot change status (UI and API)", async ({ page, playwright }) => {
    await signIn(page, ACCOUNTS.analyst);
    const sidebar = page.locator("aside");
    await openSidebarSection(page, "User Management");
    await expect(sidebar.getByRole("link", { name: "All Users" })).toBeVisible();
    await expect(sidebar.getByText("Role Management")).toHaveCount(0);

    await openUser(page, "E2E Seeker");
    await expect(page.getByRole("button", { name: /suspend|reactivate/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /review/i })).toHaveCount(0);

    await page.goto("/dashboard/role-requests");
    await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();

    const request = await playwright.request.newContext();
    const api = await adminApi(request, ACCOUNTS.analyst);
    const list = await (await api.get(`/admin/users?q=${encodeURIComponent(APP_USERS.seeker.email)}`)).json();
    const res = await api.post(`/admin/users/${list.data.items[0].id}/status`, { status: "SUSPENDED", reason: "E2E permission check" });
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe("PERMISSION_DENIED");
    await request.dispose();
  });

  test("roles.review only: no user management", async ({ page }) => {
    await signIn(page, ACCOUNTS.reviewer);
    await expect(page.locator("aside").getByText("User Management")).toHaveCount(0);
    await page.goto("/dashboard/users");
    await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  });

  test("the API rejects invalid input", async ({ playwright }) => {
    const request = await playwright.request.newContext();
    const api = await adminApi(request, ACCOUNTS.superAdmin);
    for (const path of ["/admin/users?status=BANNED", "/admin/users?registeredFrom=2026-02-30", "/admin/users/not-a-uuid"]) {
      const res = await api.get(path);
      expect(res.status(), path).toBe(400);
      expect((await res.json()).code).toBe("VALIDATION_ERROR");
    }
    await request.dispose();
  });
});

test.describe("mobile layout", () => {
  test("the users list becomes cards without sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await page.goto("/dashboard/users");
    const cards = page.getByRole("list", { name: "Users" });
    await expect(cards.getByRole("link").filter({ hasText: "E2E Member" })).toBeVisible();
    await expect(usersTable(page)).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);

    await cards.getByRole("link").filter({ hasText: "E2E Advocate" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "E2E Advocate" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
  });
});
