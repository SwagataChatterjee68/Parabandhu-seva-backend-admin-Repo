import { setupServer } from "msw/node";

/** Base URL the unit tests use (set in vitest.config.mjs). */
export const API = "http://api.test.local/api";

// No default handlers: each test declares exactly the responses it needs.
export const server = setupServer();
