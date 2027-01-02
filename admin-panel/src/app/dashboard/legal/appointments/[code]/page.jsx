import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { LegalAppointmentDetailRoute } from "@/features/legal/LegalAppointmentDetailView";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: "Legal appointment" };

export default function LegalAppointmentPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.ADVOCATES_MANAGE]}>
      <LegalAppointmentDetailRoute />
    </PermissionGuard>
  );
}
