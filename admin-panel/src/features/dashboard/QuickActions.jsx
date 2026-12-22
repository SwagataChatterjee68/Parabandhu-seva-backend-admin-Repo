import Link from "next/link";
import { ClipboardCheck, FolderPlus, PackagePlus, Users, Zap } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PERMISSIONS as P } from "@/constants/permissions";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { DASH_CARD, DASH_TITLE } from "./dashboard-ui";

/** Shortcuts to pages that exist, each shown only with the permission that page needs. */
export const QUICK_ACTIONS = [
  { key: "service", label: "Add Service", href: "/dashboard/services", icon: PackagePlus, permissions: [P.SERVICES_APPROVE] },
  { key: "category", label: "Add Category", href: "/dashboard/service-categories", icon: FolderPlus, permissions: [P.SERVICES_APPROVE] },
  { key: "requests", label: "Review Requests", href: "/dashboard/role-requests", icon: ClipboardCheck, permissions: [P.ROLES_REVIEW] },
  { key: "users", label: "Manage Users", href: "/dashboard/users", icon: Users, permissions: [P.USERS_VIEW] },
];

/** @param {{ access: any }} props */
export function QuickActions({ access }) {
  const actions = QUICK_ACTIONS.filter((a) => hasAnyPermission(access, a.permissions));
  if (actions.length === 0) return null;

  return (
    <Card className={DASH_CARD}>
      <CardHeader>
        <CardTitle className={DASH_TITLE}>
          <Zap className="size-5 fill-brand-green text-brand-green" aria-hidden="true" />
          Quick Actions
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul aria-label="Quick actions" className="grid grid-cols-2 gap-3">
          {actions.map(({ key, label, href, icon: Icon }) => (
            <li key={key}>
              <Link
                href={href}
                className="flex h-full min-h-24 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card p-3 text-center text-sm font-semibold shadow-xs transition hover:-translate-y-0.5 hover:border-brand-green hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Icon className="size-7 text-brand-green" aria-hidden="true" />
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
