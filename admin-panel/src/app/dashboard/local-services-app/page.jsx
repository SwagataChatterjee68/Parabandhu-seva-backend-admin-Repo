import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { LocalServicesAppView } from "@/features/local-services-app/LocalServicesAppView";
import { PAGE_TITLE } from "@/features/local-services-app/page-text";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: PAGE_TITLE };

// Read access: services.approve. Saving is limited to Super Admins by the backend.
export default function LocalServicesAppPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
      <LocalServicesAppView />
    </PermissionGuard>
  );
}
