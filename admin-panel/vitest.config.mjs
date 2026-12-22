import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit and component tests (Vitest + React Testing Library + MSW).
// End-to-end tests live in ./e2e and run with Playwright instead.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  oxc: {
    jsx: { runtime: "automatic" },
  },
  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["./tests/setup.js"],
    include: ["tests/**/*.test.{js,jsx}"],
    env: {
      NEXT_PUBLIC_API_URL: "http://api.test.local/api",
    },
    restoreMocks: true,
  },
});
