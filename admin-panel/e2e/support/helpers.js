import { expect } from "@playwright/test";
import accounts from "./accounts.cjs";

export const { ACCOUNTS, APP_USERS } = accounts;
export const PANEL_ORIGIN = "http://localhost:3100";
export const API_URL = "http://localhost:5100/api";
export const COOKIE_NAME = "pbs_admin_rt";

/**
 * Visible text only. Next.js (Cache Components) keeps recently visited pages
 * mounted but hidden, so a plain getByText can also match their hidden copies.
 */
export const visibleText = (page, text) => page.getByText(text).filter({ visible: true });

/**
 * Signs in to the admin API directly (no browser state) and returns small
 * request helpers that send the bearer token.
 * @param {import("@playwright/test").APIRequestContext} request
 */
export async function adminApi(request, account) {
  const login = await request.post(`${API_URL}/admin/auth/login`, { data: { email: account.email, password: account.password } });
  expect(login.status()).toBe(200);
  const token = (await login.json()).data.tokens.accessToken;
  const headers = { Authorization: `Bearer ${token}` };
  return {
    get: (path) => request.get(`${API_URL}${path}`, { headers }),
    post: (path, data) => request.post(`${API_URL}${path}`, { headers, data }),
  };
}

/** Signs in through the real login page and waits for the dashboard. */
export async function signIn(page, account = ACCOUNTS.superAdmin, { next } = {}) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  // Wait for the signed-in shell itself (the login page has its own h1, so a
  // bare "any h1" check could pass before the dashboard has rendered).
  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
}

/**
 * Opens a foldable sidebar section ("User Management", ...) if it is closed.
 * Only the section holding the current page starts open.
 * @param {import("@playwright/test").Page} page
 * @param {string} name
 * @param {import("@playwright/test").Locator} [within] the sidebar or the mobile drawer
 */
export async function openSidebarSection(page, name, within = page.locator("aside")) {
  const header = within.getByRole("button", { name, exact: true });
  if ((await header.getAttribute("aria-expanded")) !== "true") await header.click();
}
