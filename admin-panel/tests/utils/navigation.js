/**
 * A working stand-in for "next/navigation" in component tests: router.replace
 * really changes the URL that usePathname / useSearchParams return, and the
 * components re-render, just like in the browser.
 *
 * Usage in a test file:
 *   vi.mock("next/navigation", async () => (await import("../utils/navigation")).navigationMock);
 */
import { useMemo, useSyncExternalStore } from "react";
import { vi } from "vitest";

let state = { pathname: "/dashboard", search: "" };
const listeners = new Set();
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const go = (url) => {
  const parsed = new URL(url, "http://admin.test.local");
  navigation.set(parsed.pathname, parsed.search.replace(/^\?/, ""));
};

export const navigation = {
  /** Sets the current URL (and re-renders subscribers). */
  set(pathname, search = "") {
    state = { pathname, search };
    for (const listener of listeners) listener();
  },
  get current() {
    return state;
  },
  router: { replace: vi.fn(go), push: vi.fn(go), prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() },
  params: {},
  /** Call in beforeEach. */
  reset(pathname = "/dashboard", search = "", params = {}) {
    state = { pathname, search };
    navigation.params = params;
    navigation.router.replace.mockClear();
    navigation.router.push.mockClear();
  },
};

export const navigationMock = {
  usePathname: () => useSyncExternalStore(subscribe, () => state).pathname,
  useSearchParams: () => {
    const search = useSyncExternalStore(subscribe, () => state).search;
    return useMemo(() => new URLSearchParams(search), [search]);
  },
  useRouter: () => navigation.router,
  useParams: () => navigation.params,
};
