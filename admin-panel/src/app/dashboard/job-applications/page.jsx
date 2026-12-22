import { PermissionGuard } from "@/components/auth/PermissionGuard";
import { PERMISSIONS } from "@/constants/permissions";
import { JobApplicationsView } from "@/features/job-applications/JobApplicationsView";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: "Job Applications" };

export default function JobApplicationsPage() {
  return (
    <PermissionGuard anyOf={[PERMISSIONS.JOBS_MANAGE]}>
      <JobApplicationsView />
    </PermissionGuard>
  );
}
