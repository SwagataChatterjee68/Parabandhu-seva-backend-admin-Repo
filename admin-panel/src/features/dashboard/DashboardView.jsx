"use client";

import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, ShieldQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { SystemStatusCard } from "@/features/system/SystemStatusCard";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { DEFAULT_TREND_DAYS } from "@/constants/dashboard";
import { dashboardKeys, getDashboardSummary, getDashboardTrends } from "@/lib/api/dashboard";
import { StatGrid, visibleStatCards } from "./StatGrid";
import { TrendCharts, canSeeAnyTrend } from "./TrendCharts";
import { PendingApprovals, visibleApprovalQueues } from "./PendingApprovals";
import { RecentActivity } from "./RecentActivity";
import { UsersByStatus } from "./UsersByStatus";
import { PlatformServices } from "./PlatformServices";
import { QuickActions } from "./QuickActions";
import { RevenueEarnings } from "./RevenueEarnings";
import { SUMMARY_ACCESS } from "@/constants/dashboard";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { formatDateTime } from "./dashboard-data";

const STALE_MS = 60_000;

/**
 * The admin dashboard. Every number comes from
 * GET /api/admin/dashboard/summary and /trends, already filtered by the
 * admin's permissions on the server. Nothing here is sample data.
 */
export function DashboardView() {
  const access = useAdminAccess();
  const queryClient = useQueryClient();
  const [days, setDays] = useState(DEFAULT_TREND_DAYS);
  const showTrends = canSeeAnyTrend(access);

  const summary = useQuery({
    queryKey: dashboardKeys.summary(),
    queryFn: ({ signal }) => getDashboardSummary(signal),
    staleTime: STALE_MS,
    enabled: Boolean(access),
  });

  const trends = useQuery({
    queryKey: dashboardKeys.trends(days),
    queryFn: ({ signal }) => getDashboardTrends(days, signal),
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
    enabled: Boolean(access) && showTrends,
  });

  const sections = summary.data?.sections;
  const hasSummaryContent =
    summary.isSuccess &&
    (visibleStatCards(sections, access).length > 0 ||
      visibleApprovalQueues(sections, access).length > 0 ||
      (sections?.recentActivity !== undefined));
  const nothingToShow = summary.isSuccess && !hasSummaryContent && !showTrends;
  const refreshing = summary.isFetching || trends.isFetching;

  const showUsersDonut = summary.isSuccess && sections?.users !== undefined && hasAnyPermission(access, SUMMARY_ACCESS.users);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight text-green-950 sm:text-3xl dark:text-foreground">Para Bandhu Admin Dashboard</h1>
          <p className="mt-1 text-sm font-medium text-muted-foreground sm:text-base">
            Manage users, services, approvals and payments. Live figures, limited to what your permissions allow.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {summary.data?.generatedAt && (
            <span className="text-xs text-muted-foreground">
              Updated <time dateTime={summary.data.generatedAt}>{formatDateTime(summary.data.generatedAt)}</time>
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => queryClient.invalidateQueries({ queryKey: dashboardKeys.all })}
          >
            <RefreshCw data-icon="inline-start" className={refreshing ? "animate-spin" : undefined} />
            Refresh
          </Button>
        </div>
      </div>

      {summary.isError ? (
        <Card>
          <CardContent>
            <ErrorState title="Could not load dashboard statistics" error={summary.error} onRetry={() => summary.refetch()} />
          </CardContent>
        </Card>
      ) : (
        <StatGrid sections={sections} access={access} loading={summary.isPending} />
      )}

      {nothingToShow && (
        <Card>
          <CardContent>
            <EmptyState
              icon={ShieldQuestion}
              title="No statistics for your permissions"
              description="Your admin role does not include any dashboard statistics. Ask a Super Admin if you need access."
            />
          </CardContent>
        </Card>
      )}

      {(showTrends || showUsersDonut) && (
        <div className={showTrends && showUsersDonut ? "grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : "grid gap-6"}>
          {showTrends && <TrendCharts query={trends} days={days} onDaysChange={setDays} access={access} />}
          {showUsersDonut && <UsersByStatus sections={sections} access={access} />}
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <PlatformServices access={access} />
        {summary.isSuccess && <PendingApprovals sections={sections} access={access} />}
        {summary.isSuccess && <RecentActivity sections={sections} access={access} />}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2 xl:grid-cols-3">
        <RevenueEarnings sections={sections} summaryPending={summary.isPending} trends={trends} days={days} access={access} />
        <QuickActions access={access} />
        <SystemStatusCard />
      </div>
    </div>
  );
}
