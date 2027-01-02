import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { AdvocateReviewRoute } from "@/features/legal/AdvocateReviewView";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: "Advocate review" };

export default function AdvocateReviewPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.ROLES_REVIEW]}>
      <AdvocateReviewRoute />
    </PermissionGuard>
  );
}
