import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { CommissionView } from "@/features/commissions/CommissionView";
import { PAGE_TITLE } from "@/features/commissions/page-text";

// Rendered only after the admin session is restored in the browser (AdminShell);
// opt out of the dev-only instant navigation check.
export const instant = false;

export const metadata = { title: PAGE_TITLE };

export default function CommissionsPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.COMMISSIONS_MANAGE]}>
      <CommissionView />
    </PermissionGuard>
  );
}
