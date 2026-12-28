import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { ServiceBookingsView } from "@/features/service-bookings/ServiceBookingsView";
import { PAGE_TITLE } from "@/features/service-bookings/booking-format";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: PAGE_TITLE };

// Bookings and support actions: services.approve (Super Admins have every permission).
export default function ServiceBookingsPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
      <ServiceBookingsView />
    </PermissionGuard>
  );
}
