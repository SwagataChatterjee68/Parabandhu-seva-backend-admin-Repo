import { expect, test } from "@playwright/test";
import { ACCOUNTS, API_URL, COOKIE_NAME, PANEL_ORIGIN, signIn } from "./support/helpers";

const sidebarItems = async (page) =>
  (await page.locator("aside nav li").allInnerTexts()).map((t) => t.replace(/\s*Soon$/i, "").trim());

test.describe("signed-out visitors", () => {
  test("are redirected from the dashboard to /login, remembering the page", async ({ page }) => {
    await page.goto("/dashboard/access-denied");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Faccess-denied$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.locator("aside nav")).toHaveCount(0);
  });

  test("see validation messages for an empty or invalid form", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Email is required")).toBeVisible();
    await expect(page.getByText("Password is required")).toBeVisible();
    await page.getByLabel("Email").fill("not-an-email");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("Enter a valid email address")).toBeVisible();
  });

  test("get one generic message for a wrong password", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(ACCOUNTS.superAdmin.email);
    await page.getByLabel("Password", { exact: true }).fill("WrongPassw0rd!");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText("Invalid email or password.");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
  });

  test("a disabled admin cannot sign in", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(ACCOUNTS.disabled.email);
    await page.getByLabel("Password", { exact: true }).fill(ACCOUNTS.disabled.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("form").getByRole("alert")).toContainText("disabled");
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe("signing in", () => {
  test("the Super Admin lands on the dashboard and sees every module", async ({ page }) => {
    await signIn(page);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await expect(page.getByRole("banner").getByText(ACCOUNTS.superAdmin.name)).toBeVisible();
    await expect(page.getByRole("banner").getByText("Super Admin", { exact: true })).toBeVisible();
    const items = await sidebarItems(page);
    expect(items).toEqual(expect.arrayContaining(["Dashboard", "All Users", "Payments", "Permissions", "Audit Logs"]));
  });

  test("a limited admin only sees the modules their permissions allow", async ({ page }) => {
    await signIn(page, ACCOUNTS.auditor);
    expect(await sidebarItems(page)).toEqual(["Dashboard", "Audit Logs"]);
  });

  test("the refresh token is an HttpOnly cookie that JavaScript cannot read", async ({ page, context }) => {
    await signIn(page);
    const cookie = (await context.cookies()).find((c) => c.name === COOKIE_NAME);
    expect(cookie).toBeTruthy();
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe("Strict");
    expect(cookie.path).toBe("/api/admin/auth");

    const visible = await page.evaluate(() => ({
      cookies: document.cookie,
      local: JSON.stringify({ ...localStorage }),
      session: JSON.stringify({ ...sessionStorage }),
    }));
    expect(visible.cookies).not.toContain(COOKIE_NAME);
    for (const store of [visible.local, visible.session]) {
      expect(store).not.toContain(cookie.value);
      expect(store).not.toMatch(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\./); // no JWT
    }
  });

  test("the session survives a page reload", async ({ page }) => {
    await signIn(page);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await expect(page.getByRole("banner").getByText(ACCOUNTS.superAdmin.name)).toBeVisible();
  });

  test("continues to the remembered page after signing in", async ({ page }) => {
    await page.goto("/dashboard/access-denied");
    await page.getByLabel("Email").fill(ACCOUNTS.superAdmin.email);
    await page.getByLabel("Password", { exact: true }).fill(ACCOUNTS.superAdmin.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard\/access-denied$/);
    await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  });

  test("ignores an external ?next= destination (no open redirect)", async ({ page }) => {
    await signIn(page, ACCOUNTS.superAdmin, { next: "//evil.example.com" });
    await expect(page).toHaveURL(`${PANEL_ORIGIN}/dashboard`);
  });

  test("/login sends an already signed-in admin to the dashboard", async ({ page }) => {
    await signIn(page);
    await page.goto("/login");
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});

test.describe("signing out and ended sessions", () => {
  test("sign out ends the session; a reload does not bring it back", async ({ page, context }) => {
    await signIn(page);
    await page.getByRole("banner").getByText(ACCOUNTS.superAdmin.name).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();

    await expect(page).toHaveURL(/\/login\?reason=signed-out$/);
    await expect(page.getByRole("status")).toContainText("You have been signed out");
    expect((await context.cookies()).find((c) => c.name === COOKIE_NAME)).toBeUndefined();

    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard$/);
  });

  test("a session ended elsewhere is not restored", async ({ page, context }) => {
    await signIn(page);
    // End the session through the API, exactly like another tab's sign-out would.
    const res = await context.request.post(`${API_URL}/admin/auth/logout`, {
      headers: { Origin: PANEL_ORIGIN, "X-Requested-With": "XMLHttpRequest" },
    });
    expect(res.status()).toBe(200);
    await page.reload();
    await expect(page).toHaveURL(/\/login/);
  });

  test("signing out in one tab signs out the other tabs", async ({ page, context }) => {
    await signIn(page);
    const second = await context.newPage();
    await second.goto("/dashboard");
    await expect(second.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

    await page.getByRole("banner").getByText(ACCOUNTS.superAdmin.name).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(second).toHaveURL(/\/login\?reason=signed-out$/);
  });

  test("a permission denial (403 PERMISSION_DENIED) does not sign the admin out", async ({ page, context }) => {
    // Sign in through the API in this browser context: the real HttpOnly cookie lands in the browser.
    const login = await context.request.post(`${API_URL}/admin/auth/login`, {
      data: { email: ACCOUNTS.auditor.email, password: ACCOUNTS.auditor.password },
    });
    expect(login.status()).toBe(200);
    const { accessToken } = (await login.json()).data.tokens;

    const denied = await context.request.get(`${API_URL}/admin/role-requests`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(denied.status()).toBe(403);
    expect((await denied.json()).code).toBe("PERMISSION_DENIED");
    expect(denied.headers()["set-cookie"]).toBeUndefined();

    // The refresh cookie survived, so the panel restores the session.
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    expect(await sidebarItems(page)).toEqual(["Dashboard", "Audit Logs"]); // the auditor's own session
  });

  test("two tabs reloading at the same time both stay signed in (no false reuse detection)", async ({ page, context }) => {
    await signIn(page);
    const second = await context.newPage();
    await second.goto("/dashboard");
    await expect(second.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

    for (let round = 0; round < 3; round += 1) {
      // Each reload refreshes (and rotates) the cookie; the cross-tab lock serialises them.
      await Promise.all([page.reload(), second.reload()]);
      for (const tab of [page, second]) {
        await expect(tab.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
        await expect(tab).toHaveURL(/\/dashboard$/);
      }
    }
  });

  test("the backend refuses a cookie refresh from another site (CSRF)", async ({ page, context }) => {
    await signIn(page);
    const res = await context.request.post(`${API_URL}/admin/auth/refresh`, {
      headers: { Origin: "http://evil.example.com", "X-Requested-With": "XMLHttpRequest" },
    });
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe("CSRF_CHECK_FAILED");
    // The real session is unaffected.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  });
});
