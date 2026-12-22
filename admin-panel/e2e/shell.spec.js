import { expect, test } from "@playwright/test";
import { signIn } from "./support/helpers";

const VIEWPORTS = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 768, height: 1024 },
  laptop: { width: 1280, height: 800 },
  desktop: { width: 1536, height: 900 },
};

/** True when the page scrolls sideways (a layout bug on small screens). */
async function hasHorizontalOverflow(page) {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
}

test.describe("admin shell (signed in as the Super Admin)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("redirects / to the dashboard and sends security headers", async ({ page }) => {
    const response = await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await expect(page).toHaveTitle("Dashboard | Para Bandhu Seva Admin");

    const headers = response?.headers() ?? {};
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-powered-by"]).toBeUndefined();
  });

  test("desktop sidebar shows the logo, groups and the active page", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.desktop);
    await page.goto("/dashboard");
    const sidebar = page.locator("aside");
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByAltText("Para Bandhu Seva logo")).toBeVisible();
    await expect(sidebar.getByText("Financial Management")).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");

    const soon = sidebar.getByLabel("Audit Logs (coming soon)");
    await expect(soon).toHaveAttribute("aria-disabled", "true");
    expect(await soon.evaluate((el) => el.tagName)).toBe("SPAN");
  });

  test("System Status shows the real backend and test database online", async ({ page }) => {
    const card = page.locator("[data-slot=card]").filter({ hasText: "System Status" });
    await expect(card.locator("li").filter({ hasText: "Backend API" }).getByText("Online")).toBeVisible();
    await expect(card.locator("li").filter({ hasText: "Database" }).getByText("Online")).toBeVisible();
    await expect(card.getByText(/MariaDB/)).toBeVisible();
  });

  test("the sidebar collapse is remembered after reload", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.laptop);
    const sidebar = page.locator("aside");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");
    // The width animates for 200 ms; wait for it to settle.
    await expect.poll(async () => (await sidebar.boundingBox())?.width).toBeLessThan(100);

    await page.reload();
    await expect(page.locator("aside")).toHaveAttribute("data-collapsed", "true");
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.locator("aside")).toHaveAttribute("data-collapsed", "false");
  });

  test("mobile uses a navigation drawer", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS.mobile);
    await page.goto("/dashboard");
    await expect(page.locator("aside")).toBeHidden();

    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText("System Management")).toBeVisible();

    await drawer.getByRole("link", { name: "Dashboard" }).click();
    await expect(drawer).toBeHidden();
  });

  for (const [name, size] of Object.entries(VIEWPORTS)) {
    test(`no horizontal scrolling on ${name} (${size.width}px)`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto("/dashboard");
      await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
      expect(await hasHorizontalOverflow(page)).toBe(false);
    });
  }

  test("dark mode can be switched on and is remembered", async ({ page }) => {
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    await page.getByRole("button", { name: "Switch to dark theme" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.getByRole("button", { name: "Switch to light theme" }).click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
  });

  test("unknown pages show the not-found screen", async ({ page }) => {
    const response = await page.goto("/dashboard/does-not-exist");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await page.getByRole("link", { name: "Back to dashboard" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});
