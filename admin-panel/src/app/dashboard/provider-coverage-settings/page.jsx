import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { ProviderCoverageSettingsView } from "@/features/provider-coverage-settings/ProviderCoverageSettingsView";
import { PAGE_TITLE } from "@/features/provider-coverage-settings/page-text";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: PAGE_TITLE };

// Read access: services.approve (same as GET /api/admin/settings/provider-coverage).
// Saving is limited to Super Admins by the backend and hidden for others.
export default function ProviderCoverageSettingsPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
      <ProviderCoverageSettingsView />
    </PermissionGuard>
  );
}
