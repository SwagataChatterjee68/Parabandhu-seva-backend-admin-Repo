import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { LegalComplaintDetailRoute } from "@/features/legal/LegalComplaintDetailView";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: "Legal complaint" };

export default function LegalComplaintPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.ADVOCATES_MANAGE]}>
      <LegalComplaintDetailRoute />
    </PermissionGuard>
  );
}
