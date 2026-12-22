import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { ServiceBookingSettingsView } from "@/features/service-booking-settings/ServiceBookingSettingsView";
import { PAGE_TITLE } from "@/features/service-booking-settings/page-text";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: PAGE_TITLE };

// Read access: services.approve (Super Admins have every permission).
// Saving is limited to Super Admins by the backend and hidden for others.
export default function ServiceBookingSettingsPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.SERVICES_APPROVE]}>
      <ServiceBookingSettingsView />
    </PermissionGuard>
  );
}
