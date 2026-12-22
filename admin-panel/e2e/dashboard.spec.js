import { expect, test } from "@playwright/test";
import { ACCOUNTS, API_URL, signIn } from "./support/helpers";

// The isolated test database is rebuilt before every run and contains only the
// test admin accounts (no orders, payments or listings). So these tests check
// real numbers against the real API, and the real empty states.

const statList = (page) => page.getByRole("list", { name: "Key statistics" });
const statCard = (page, label) => statList(page).getByRole("listitem", { name: label });
const inr = new Intl.NumberFormat("en-IN");

/** Reads the dashboard API directly with a separate API sign-in (no browser state involved). */
async function apiAs(request, account) {
  const login = await request.post(`${API_URL}/admin/auth/login`, { data: { email: account.email, password: account.password } });
  expect(login.status()).toBe(200);
  const token = (await login.json()).data.tokens.accessToken;
  const get = async (path) => {
    const res = await request.get(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status()).toBe(200);
    return (await res.json()).data;
  };
  return { get };
}

test.describe("dashboard as the Super Admin", () => {
  test("every statistic card shows the database's real value", async ({ page, playwright }) => {
    await signIn(page);
    await expect(statCard(page, "Total Users")).toBeVisible();

    const request = await playwright.request.newContext();
    const { sections } = await (await apiAs(request, ACCOUNTS.superAdmin)).get("/admin/dashboard/summary");
    await request.dispose();

    for (const label of [
      "Total Users",
      "Total Customers",
      "Total Providers",
      "Total Riders",
      "Pending Role Requests",
      "Active Services",
      "Pending Products",
      "Active Jobs",
      "Restaurants",
      "Food Orders",
      "Shopping Orders",
      "Total Payments",
      "Net Collected",
      "Platform Commission",
    ]) {
      await expect(statCard(page, label)).toBeVisible();
    }
    await expect(statCard(page, "Total Users")).toContainText(inr.format(sections.users.total));
    await expect(statCard(page, "Pending Role Requests")).toContainText(String(sections.roleRequests.pending));
    await expect(statCard(page, "Total Payments")).toContainText(String(sections.payments.total));
    // The test database has no payments or commission: real empty values, not fake money.
    expect(sections.payments.amounts).toEqual([]);
    await expect(statCard(page, "Net Collected")).toContainText("No payments yet");
    await expect(statCard(page, "Platform Commission")).toContainText("None recorded");
  });

  test("trend charts: real registrations, empty states elsewhere, and the period filter", async ({ page }) => {
    await signIn(page);
    const registrations = page.getByRole("region", { name: "User registrations" });
    await expect(registrations).toContainText("in the last 30 days");
    // The test admins were registered today, so this chart has data and is drawn.
    await expect(registrations.locator("svg .recharts-area")).toBeVisible();

    for (const title of ["Orders", "Payments", "Revenue (commission)"]) {
      await expect(page.getByRole("region", { name: title })).toContainText("No data in this period");
    }

    await page.getByRole("button", { name: "7 days" }).click();
    await expect(page.getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");
    await expect(registrations).toContainText("in the last 7 days");
    await page.getByRole("button", { name: "90 days" }).click();
    await expect(registrations).toContainText("in the last 90 days");
  });

  test("approval queues, recent activity and system status", async ({ page }) => {
    await signIn(page);
    const queues = page.getByRole("list", { name: "Approval queues" });
    await expect(queues.getByRole("listitem")).toHaveCount(6);
    const activity = page.getByRole("list", { name: "Recent admin activity" });
    await expect(activity).toContainText("Admin login success");
    const status = page.locator("[data-slot=card]").filter({ hasText: "System Status" });
    await expect(status.getByText("Online").first()).toBeVisible();
  });
});

test.describe("dashboard for limited admins", () => {
  test("users.view: only the user cards and the registrations chart", async ({ page }) => {
    await signIn(page, ACCOUNTS.analyst);
    await expect(statCard(page, "Total Users")).toBeVisible();
    await expect(statList(page).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("region", { name: "User registrations" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Payments" })).toHaveCount(0);
    await expect(page.getByText("Pending approvals")).toHaveCount(0);
    await expect(page.getByText("Recent activity")).toHaveCount(0);
    await expect(page.getByText(/₹/)).toHaveCount(0);
  });

  test("audit_logs.view: recent activity only, no statistics or trends", async ({ page }) => {
    await signIn(page, ACCOUNTS.auditor);
    await expect(page.getByRole("list", { name: "Recent admin activity" })).toBeVisible();
    await expect(statList(page)).toHaveCount(0);
    await expect(page.getByText("Trends")).toHaveCount(0);
    await expect(page.locator("[data-slot=card]").filter({ hasText: "System Status" })).toBeVisible();
  });

  test("the backend itself withholds what the admin may not see", async ({ playwright }) => {
    const request = await playwright.request.newContext();
    const analyst = await apiAs(request, ACCOUNTS.analyst);
    expect(Object.keys((await analyst.get("/admin/dashboard/summary")).sections)).toEqual(["users"]);
    expect(Object.keys((await analyst.get("/admin/dashboard/trends?days=7")).series)).toEqual(["registrations"]);
    const auditor = await apiAs(request, ACCOUNTS.auditor);
    expect(Object.keys((await auditor.get("/admin/dashboard/summary")).sections)).toEqual(["recentActivity"]);
    expect((await auditor.get("/admin/dashboard/trends")).series).toEqual({});
    await request.dispose();
  });
});
