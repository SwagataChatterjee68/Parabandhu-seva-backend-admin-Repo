import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { PendingApprovalsView } from "@/features/service-listings/PendingApprovalsView";

export const instant = false;

export const metadata = { title: "Pending Approvals" };

export default function PendingApprovalsPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
      <PendingApprovalsView />
    </PermissionGuard>
  );
}

