import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against REAL servers:
 *  - the shared backend on port 5100, connected to the TEST database
 *    (parabandhu_seva_test). Before it starts, the test database is rebuilt
 *    (`npm run test:db`) and the e2e admin accounts are created
 *    (e2e/support/seed-test-db.cjs). The real database is never touched.
 *  - the admin panel (production build) on port 3100.
 * Different ports from `npm run dev` (3000 / 5000) so they can run side by side.
 */
const PANEL_PORT = 3100;
const API_PORT = 5100;
const TEST_DB = "parabandhu_seva_test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  timeout: 30_000,
  use: {
    baseURL: `http://localhost:${PANEL_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      name: "backend",
      command: "npm run test:db && node ../admin-panel/e2e/support/seed-test-db.cjs && node server.js",
      cwd: "../backend",
      url: `http://localhost:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NODE_ENV: "development",
        PORT: String(API_PORT),
        DB_NAME: TEST_DB,
        CORS_ORIGINS: `http://localhost:${PANEL_PORT}`,
        REDIS_URL: "",
        // Many sign-ins and reloads from one IP during the run.
        RATE_LIMIT_GLOBAL_MAX: "5000",
        RATE_LIMIT_REFRESH_MAX: "5000",
        RATE_LIMIT_ADMIN_LOGIN_MAX: "50",
      },
    },
    {
      name: "admin-panel",
      command: `npx next build && npx next start -p ${PANEL_PORT}`,
      url: `http://localhost:${PANEL_PORT}/login`,
      reuseExistingServer: false,
      timeout: 240_000,
      env: {
        NEXT_DIST_DIR: ".next-e2e",
        NEXT_PUBLIC_API_URL: `http://localhost:${API_PORT}/api`,
      },
    },
  ],
});
