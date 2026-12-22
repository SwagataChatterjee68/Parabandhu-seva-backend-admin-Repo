import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PrivacyPolicyView } from "@/features/privacy-policy/PrivacyPolicyView";
import { PAGE_TITLE } from "@/features/privacy-policy/page-text";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: PAGE_TITLE };

// Every admin can read the policy (it is public in the app). Saving is limited to
// Super Admins by the backend and hidden for others.
export default function PrivacyPolicyPage() {
  return (
    <PermissionGuard anyOf={[]}>
      <PrivacyPolicyView />
    </PermissionGuard>
  );
}
