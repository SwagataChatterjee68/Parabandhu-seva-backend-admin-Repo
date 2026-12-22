import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { ServiceListingsView } from "@/features/service-listings/ServiceListingsView";

export const instant = false;

export const metadata = { title: "Service Listings" };

export default function ServiceListingsPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
      <ServiceListingsView />
    </PermissionGuard>
  );
}

