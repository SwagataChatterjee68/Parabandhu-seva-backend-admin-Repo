import { History } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/common/EmptyState";
import { SUMMARY_ACCESS } from "@/constants/dashboard";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { DASH_CARD, DASH_TITLE } from "./dashboard-ui";
import { formatDateTime, humanizeAction } from "./dashboard-data";

/**
 * The latest admin audit-log entries (needs audit_logs.view).
 * @param {{ sections: Record<string, any>, access: any }} props
 */
export function RecentActivity({ sections, access }) {
  const items = sections?.recentActivity;
  if (!items || !hasAnyPermission(access, SUMMARY_ACCESS.recentActivity)) return null;

  return (
    <Card className={DASH_CARD}>
      <CardHeader>
        <CardTitle className={DASH_TITLE}>
          <History className="size-[18px] text-brand-green" aria-hidden="true" />
          Recent activity
        </CardTitle>
        <CardDescription>Latest entries in the admin audit log.</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <EmptyState icon={History} title="No activity yet" description="Admin actions will appear here." className="py-6" />
        ) : (
          <ol aria-label="Recent admin activity" className="space-y-3">
            {items.map((item) => (
              <li key={item.id} className="flex gap-3">
                <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-green" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">{humanizeAction(item.action)}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {item.admin?.fullName ?? "System"}
                    {" · "}
                    <time dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time>
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
