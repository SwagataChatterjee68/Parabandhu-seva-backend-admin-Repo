import { ClipboardCheck, CheckCircle2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PENDING_APPROVAL_ACCESS, PENDING_APPROVAL_LABELS, ROLE_LABELS, SUMMARY_ACCESS } from "@/constants/dashboard";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { DASH_CARD, DASH_TITLE } from "./dashboard-ui";
import { formatCount } from "./dashboard-data";

/** Approval queues the admin may act on AND the backend returned. */
export function visibleApprovalQueues(sections, access) {
  return (sections?.pendingApprovals ?? []).filter((q) => PENDING_APPROVAL_ACCESS[q.key] && hasAnyPermission(access, PENDING_APPROVAL_ACCESS[q.key]));
}

/**
 * "What is waiting for me?" Each row comes from a SQL COUNT on the backend.
 * @param {{ sections: Record<string, any>, access: any }} props
 */
export function PendingApprovals({ sections, access }) {
  const queues = visibleApprovalQueues(sections, access);
  if (queues.length === 0) return null;

  const byRole =
    sections.roleRequests && hasAnyPermission(access, SUMMARY_ACCESS.roleRequests)
      ? Object.entries(sections.roleRequests.byRole).filter(([, count]) => count > 0)
      : [];
  const nothingWaiting = queues.every((q) => q.count === 0);

  return (
    <Card className={DASH_CARD}>
      <CardHeader>
        <CardTitle className={DASH_TITLE}>
          <ClipboardCheck className="size-[18px] text-brand-orange" aria-hidden="true" />
          Pending approvals
        </CardTitle>
        <CardDescription>Items waiting for an admin decision.</CardDescription>
      </CardHeader>
      <CardContent>
        {nothingWaiting && (
          <p className="mb-3 flex items-center gap-2 rounded-lg bg-brand-green-soft px-3 py-2 text-sm text-brand-green">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            Nothing is waiting for approval.
          </p>
        )}
        <ul aria-label="Approval queues" className="divide-y divide-border">
          {queues.map((q) => (
            <li key={q.key} aria-label={PENDING_APPROVAL_LABELS[q.key]} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm text-foreground">{PENDING_APPROVAL_LABELS[q.key]}</span>
                <Badge
                  variant="secondary"
                  className={q.count > 0 ? "bg-brand-orange-soft text-brand-orange tabular-nums" : "text-muted-foreground tabular-nums"}
                >
                  {formatCount(q.count)}
                </Badge>
              </div>
              {q.key === "ROLE_REQUESTS" && byRole.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {byRole.map(([role, count]) => `${ROLE_LABELS[role] ?? role}: ${formatCount(count)}`).join(" · ")}
                </p>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
