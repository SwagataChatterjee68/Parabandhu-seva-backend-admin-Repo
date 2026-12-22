"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { hasAnyPermission } from "@/lib/auth/permissions";

export const ACCESS_DENIED_PATH = "/dashboard/access-denied";

/**
 * Shows `children` only if the signed-in admin holds ANY of `anyOf`
 * (or is the Super Admin when `superAdminOnly`). Otherwise redirects to the
 * access-denied page. UI only: the backend enforces the same rule.
 *
 * @param {{ anyOf?: string[], superAdminOnly?: boolean, children: import("react").ReactNode }} props
 */
export function PermissionGuard({ anyOf = [], superAdminOnly = false, children }) {
  const access = useAdminAccess();
  const router = useRouter();
  const pathname = usePathname();

  const allowed = Boolean(access) && (superAdminOnly ? access.isSuperAdmin === true : hasAnyPermission(access, anyOf));

  useEffect(() => {
    if (access && !allowed) router.replace(`${ACCESS_DENIED_PATH}?from=${encodeURIComponent(pathname)}`);
  }, [access, allowed, pathname, router]);

  if (allowed) return children;
  return <LoadingSkeleton />;
}
