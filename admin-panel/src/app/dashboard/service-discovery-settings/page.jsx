import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { DiscoverySettingsView } from "@/features/discovery-settings/DiscoverySettingsView";
import { PAGE_TITLE } from "@/features/discovery-settings/page-text";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

// The URL stays /dashboard/service-discovery-settings (bookmarks, navigation);
// only the visible name changed.
export const metadata = { title: PAGE_TITLE };

// Read access: services.approve (Super Admins have every permission).
// Saving is limited to Super Admins by the backend and hidden for others.
export default function ServiceDiscoverySettingsPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
      <DiscoverySettingsView />
    </PermissionGuard>
  );
}
