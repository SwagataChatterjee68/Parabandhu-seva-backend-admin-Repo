import { expect, test } from "@playwright/test";
import { ACCOUNTS, APP_USERS, adminApi, openSidebarSection, signIn, visibleText } from "./support/helpers";

// Stage E - role-request review against the REAL backend and the isolated test
// database. Applicants are test-only rows from e2e/support/seed-test-db.cjs:
//   E2E Rider (RIDER, pending)  - approved below
//   E2E Seller (SELLER, pending) - rejected below
//   E2E Advocate (ADVOCATE, pending), E2E Doctor (DOCTOR, approved) - read only

const table = (page) => page.getByRole("table", { name: "Role requests" });
const row = (page, name) => table(page).getByRole("row").filter({ hasText: name });
const tab = (page, name) => page.getByRole("tab", { name });
const toast = (page, text) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test.describe("role requests (roles.review)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ACCOUNTS.reviewer);
  });

  test("status tabs and sidebar shortcuts filter the queue", async ({ page }) => {
    const sidebar = page.locator("aside");
    await expect(sidebar.getByText("User Management")).toHaveCount(0);
    await openSidebarSection(page, "Role Management");
    await sidebar.getByRole("link", { name: "Role Requests" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Role requests" })).toBeVisible();

    await expect(tab(page, "Pending")).toHaveAttribute("aria-selected", "true");
    for (const name of ["E2E Rider", "E2E Seller", "E2E Advocate"]) await expect(row(page, name)).toBeVisible();
    await expect(row(page, "E2E Doctor")).toHaveCount(0);

    await tab(page, "All").click();
    await expect(page).toHaveURL(/status=ALL/);
    await expect(row(page, "E2E Doctor")).toContainText("Approved");
    await expect(row(page, "E2E Rider")).toBeVisible();

    await sidebar.getByRole("link", { name: "Active Roles" }).click();
    await expect(tab(page, "Approved")).toHaveAttribute("aria-selected", "true");
    await expect(row(page, "E2E Doctor")).toBeVisible();
    await expect(row(page, "E2E Rider")).toHaveCount(0);
    await expect(sidebar.getByRole("link", { name: "Active Roles" })).toHaveAttribute("aria-current", "page");
    await expect(sidebar.getByRole("link", { name: "Role Requests" })).not.toHaveAttribute("aria-current");

    // Keyboard: arrow keys move between tabs.
    await tab(page, "Approved").focus();
    await page.keyboard.press("ArrowRight");
    await expect(tab(page, "Rejected")).toBeFocused();
    await expect(page).toHaveURL(/status=REJECTED/);
  });

  test("search and role filter", async ({ page }) => {
    await page.goto("/dashboard/role-requests?status=ALL");
    await page.getByRole("searchbox", { name: "Search role requests" }).fill(APP_USERS.seller.email);
    await expect(page).toHaveURL(/q=e2e\.seller/);
    await expect(table(page).getByRole("row")).toHaveCount(2);
    await expect(row(page, "E2E Seller")).toContainText("Seller");

    await page.getByRole("button", { name: "Clear search" }).click();
    await page.getByLabel("Role", { exact: true }).selectOption("RIDER");
    await expect(page).toHaveURL(/role=RIDER/);
    await expect(row(page, "E2E Rider")).toBeVisible();
    await expect(row(page, "E2E Seller")).toHaveCount(0);

    await page.goto("/dashboard/role-requests?q=nobody-matches-this");
    await expect(visibleText(page, "No requests match these filters")).toBeVisible();
  });

  test("approve with a note: role becomes active and the decision is audit-logged", async ({ page, playwright }) => {
    await page.goto("/dashboard/role-requests");
    await row(page, "E2E Rider").getByRole("link", { name: "E2E Rider", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Rider request" })).toBeVisible();
    await expect(visibleText(page, "Motorcycle")).toBeVisible();
    await expect(visibleText(page, "E2E-0001")).toBeVisible();
    await expect(page.getByRole("link", { name: /view full user profile/i })).toHaveCount(0); // no users.view

    await page.getByRole("button", { name: "Approve" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByLabel("Note (optional)").fill("E2E: documents verified");
    await dialog.getByRole("button", { name: "Approve request" }).click();

    await expect(toast(page, "Role request approved")).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Suspend role" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);

    const request = await playwright.request.newContext();
    const api = await adminApi(request, ACCOUNTS.superAdmin);
    const users = await (await api.get(`/admin/users?q=${encodeURIComponent(APP_USERS.rider.email)}`)).json();
    expect(users.data.items[0].activeRoles).toContain("RIDER");
    const logs = await (await api.get("/admin/audit-logs?action=ROLE_REQUEST_APPROVED")).json();
    expect(logs.data.items.some((i) => i.metadata?.note === "E2E: documents verified" && i.metadata?.roleKey === "RIDER")).toBe(true);
    await request.dispose();
  });

  test("reject with a reason: the request moves to the Rejected tab", async ({ page }) => {
    await page.goto(`/dashboard/role-requests?q=${encodeURIComponent(APP_USERS.seller.email)}`);
    await row(page, "E2E Seller").getByRole("link", { name: /review/i }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Seller request" })).toBeVisible();
    await expect(visibleText(page, "E2E Test Shop")).toBeVisible();

    await page.getByRole("button", { name: "Reject" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByLabel("Reason for rejection (optional)").fill("E2E: business name not verifiable");
    await dialog.getByRole("button", { name: "Reject request" }).click();
    await expect(toast(page, "Role request rejected")).toBeVisible();
    // Only re-approval remains possible for a rejected request.
    await expect(page.getByRole("button", { name: "Approve" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);
    // The decision and its reason are shown from the audit log.
    const decision = page.locator("[data-slot=card]").filter({ hasText: "Latest decision" });
    await expect(decision).toContainText("Pending → Rejected");
    await expect(decision).toContainText("E2E: business name not verifiable");
    await expect(decision).toContainText("E2E reviewer");

    await page.locator("aside").getByRole("link", { name: "Rejected Requests" }).click();
    await expect(row(page, "E2E Seller")).toContainText("Rejected");
  });

  test("the API enforces permissions and validates input", async ({ playwright }) => {
    const request = await playwright.request.newContext();
    const reviewer = await adminApi(request, ACCOUNTS.reviewer);
    const denied = await reviewer.get("/admin/users");
    expect(denied.status()).toBe(403);
    expect((await denied.json()).code).toBe("PERMISSION_DENIED");
    for (const path of ["/admin/role-requests?status=all", `/admin/role-requests?q=${"x".repeat(101)}`, "/admin/role-requests?roleKey=CUSTOMER"]) {
      expect((await reviewer.get(path)).status(), path).toBe(400);
    }
    const all = await (await reviewer.get("/admin/role-requests?status=ALL&q=e2e.&pageSize=100")).json();
    expect(all.data.items.map((i) => i.user.fullName)).toEqual(expect.arrayContaining(["E2E Doctor", "E2E Advocate"]));

    const analyst = await adminApi(request, ACCOUNTS.analyst);
    expect((await analyst.get("/admin/role-requests")).status()).toBe(403);
    await request.dispose();
  });

  test("mobile: cards and no sideways scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard/role-requests?status=ALL");
    const cards = page.getByRole("list", { name: "Role requests" });
    await expect(cards.getByRole("link").filter({ hasText: "E2E Advocate" })).toBeVisible();
    await expect(table(page)).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)).toBe(false);
  });
});
