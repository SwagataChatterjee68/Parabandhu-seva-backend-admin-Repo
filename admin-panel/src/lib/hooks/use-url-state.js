"use client";

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * List filters live in the URL query string, so a filtered list can be
 * bookmarked, shared, refreshed and navigated with Back/Forward.
 *
 * `update({ status: "SUSPENDED", q: "" })` sets or removes keys (empty values
 * are removed) and, unless `{ resetPage: false }`, returns to page 1 because
 * the old page number may not exist for the new filters.
 *
 * Must be rendered inside a Suspense boundary (useSearchParams).
 */
export function useUrlState() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();

  const update = useCallback(
    (changes, { resetPage = true } = {}) => {
      const next = new URLSearchParams(searchParams?.toString() ?? "");
      for (const [key, value] of Object.entries(changes)) {
        if (value === undefined || value === null || value === "") next.delete(key);
        else next.set(key, String(value));
      }
      if (resetPage && !("page" in changes)) next.delete("page");
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  return { searchParams: searchParams ?? new URLSearchParams(), update };
}
