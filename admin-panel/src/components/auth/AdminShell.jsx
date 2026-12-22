"use client";

import { useMemo } from "react";
import { toast } from "sonner";
import { AdminLayout } from "@/components/layout/AdminLayout";
import { ProtectedRoute } from "./ProtectedRoute";
import { useAdminAccess, useAdminSession } from "@/features/auth/AdminSessionProvider";
import { NAV_GROUPS } from "@/constants/navigation";
import { filterNavigation } from "@/lib/auth/permissions";

function SignedInLayout({ children }) {
  const { profile, logout } = useAdminSession();
  const access = useAdminAccess();

  // Only the modules this admin may open (permissions come from the backend).
  const navGroups = useMemo(() => filterNavigation(NAV_GROUPS, access), [access]);

  const admin = profile
    ? { fullName: profile.user.fullName, email: profile.user.email, roles: profile.admin.roles }
    : null;

  const handleSignOut = async () => {
    await logout();
    toast.success("You have been signed out.");
  };

  return (
    <AdminLayout navGroups={navGroups} admin={admin} onSignOut={handleSignOut}>
      {children}
    </AdminLayout>
  );
}

/** The authenticated admin shell used by every /dashboard page. */
export function AdminShell({ children }) {
  return (
    <ProtectedRoute>
      <SignedInLayout>{children}</SignedInLayout>
    </ProtectedRoute>
  );
}
