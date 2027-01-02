import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { LegalOverviewView } from "@/features/legal/LegalOverviewView";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: "Legal overview" };

export default function LegalOverviewPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.ADVOCATES_MANAGE, PERMISSIONS.ROLES_REVIEW]}>
      <LegalOverviewView />
    </PermissionGuard>
  );
}
