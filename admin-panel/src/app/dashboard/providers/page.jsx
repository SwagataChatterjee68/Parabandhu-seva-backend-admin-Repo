import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { ServiceProvidersView } from "@/features/service-providers/ServiceProvidersView";
import { PAGE_TITLE } from "@/features/service-providers/provider-list";

// Rendered only after the admin session is restored in the browser (AdminShell);
// opt out of the dev-only instant navigation check.
export const instant = false;

export const metadata = { title: PAGE_TITLE };

export default function ServiceProvidersPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.PROVIDERS_MANAGE, PERMISSIONS.ROLES_REVIEW]}>
      <ServiceProvidersView />
    </PermissionGuard>
  );
}
