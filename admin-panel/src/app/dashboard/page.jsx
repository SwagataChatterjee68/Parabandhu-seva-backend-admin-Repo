import { DashboardView } from "@/features/dashboard/DashboardView";

// Dashboard pages render only after the admin session is restored in the browser
// (AdminShell), so there is no server-rendered page for Next.js to check for an
// instant navigation. Opt out of that dev-only check (see Next.js "instant" docs).
export const instant = false;

export const metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return <DashboardView />;
}
