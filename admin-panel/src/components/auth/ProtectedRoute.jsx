"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { FullPageLoader } from "@/components/common/FullPageLoader";
import { ErrorState } from "@/components/common/ErrorState";
import { useAdminSession } from "@/features/auth/AdminSessionProvider";
import { loginUrl } from "@/lib/auth/redirects";

/**
 * Renders `children` only for a signed-in admin.
 * Signed-out visitors are sent to /login (remembering where they were going).
 * This is a UX guard: the backend still authorises every API request.
 */
export function ProtectedRoute({ children }) {
  const { status, error, endReason, retry } = useAdminSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === "unauthenticated") {
      const next = endReason === "signed-out" ? undefined : pathname;
      router.replace(loginUrl({ next, reason: endReason ?? undefined }));
    }
  }, [status, endReason, pathname, router]);

  if (status === "authenticated") return children;

  if (status === "error") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background p-6">
        <ErrorState title="Could not check your session" error={error} onRetry={retry} />
      </div>
    );
  }

  return <FullPageLoader label={status === "unauthenticated" ? "Redirecting to sign in…" : undefined} />;
}
