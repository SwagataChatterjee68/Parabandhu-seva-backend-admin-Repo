import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { ServiceListingDetailRoute } from "@/features/service-listings/ServiceListingDetailRoute";

export const instant = false;

export const metadata = { title: "Service Listing details" };

export default function ServiceListingDetailPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
      <ServiceListingDetailRoute />
    </PermissionGuard>
  );
}

