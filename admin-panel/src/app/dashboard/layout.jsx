import { Suspense } from "react";
import { AdminShell } from "@/components/auth/AdminShell";
import { FullPageLoader } from "@/components/common/FullPageLoader";

/**
 * Shell for every /dashboard/* page. Signed-out visitors are sent to /login;
 * the sidebar shows only the modules the signed-in admin may open.
 *
 * The shell reads the URL (path, query string and dynamic ids such as
 * /dashboard/users/[publicId]). With Cache Components that data only exists at
 * request time, so the shell sits inside a Suspense boundary whose fallback is
 * the same full-page loader shown while the session is being restored.
 */
export default function DashboardLayout({ children }) {
  return (
    <Suspense fallback={<FullPageLoader />}>
      <AdminShell>{children}</AdminShell>
    </Suspense>
  );
}
