import { QueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "@/lib/api/client";

/**
 * Retry only failures that may be temporary (network errors, 5xx).
 * 4xx answers (validation, auth, permission, not found, rate limit) are final.
 */
export function shouldRetry(failureCount, error) {
  if (error instanceof ApiRequestError && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
}

/** Creates the TanStack Query client used by the whole panel. */
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: shouldRetry,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
