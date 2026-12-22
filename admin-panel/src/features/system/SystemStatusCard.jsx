"use client";

import { useQuery } from "@tanstack/react-query";
import { Activity, Database, RefreshCw, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/common/StatusBadge";
import { getApiHealth, getDbHealth } from "@/lib/api/health";
import { DASH_CARD, DASH_TITLE } from "@/features/dashboard/dashboard-ui";

export const healthKeys = {
  api: ["health", "api"],
  db: ["health", "db"],
};

function StatusRow({ icon: Icon, label, query, renderDetail }) {
  let badge;
  if (query.isPending) badge = <Skeleton className="h-5 w-16 rounded-full" />;
  else if (query.isError) badge = <StatusBadge status="OFFLINE" label="Offline" />;
  else badge = <StatusBadge status="ONLINE" label="Online" />;

  let detail = null;
  if (query.isError) detail = query.error?.data?.reason ?? query.error?.message;
  else if (query.isSuccess) detail = renderDetail(query.data);

  return (
    <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="size-[18px]" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium text-foreground">{label}</p>
          {badge}
        </div>
        {detail && <p className="mt-0.5 truncate text-xs text-muted-foreground">{detail}</p>}
      </div>
    </li>
  );
}

/**
 * Live backend + database status from the public health endpoints.
 * This is real data, not a placeholder.
 */
export function SystemStatusCard() {
  const api = useQuery({
    queryKey: healthKeys.api,
    queryFn: ({ signal }) => getApiHealth(signal),
    refetchInterval: 60_000,
    retry: false,
  });
  const db = useQuery({
    queryKey: healthKeys.db,
    queryFn: ({ signal }) => getDbHealth(signal),
    refetchInterval: 60_000,
    retry: false,
  });

  const refreshing = api.isFetching || db.isFetching;

  return (
    <Card className={DASH_CARD}>
      <CardHeader>
        <CardTitle className={DASH_TITLE}>
          <Activity className="size-5 text-brand-green" aria-hidden="true" />
          System Status
        </CardTitle>
        <CardAction>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh system status"
            disabled={refreshing}
            onClick={() => {
              api.refetch();
              db.refetch();
            }}
          >
            <RefreshCw className={refreshing ? "animate-spin" : undefined} />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          <StatusRow
            icon={Server}
            label="Backend API"
            query={api}
            renderDetail={(d) => (d?.uptimeSeconds != null ? `Uptime ${formatUptime(d.uptimeSeconds)}` : null)}
          />
          <StatusRow
            icon={Database}
            label="Database"
            query={db}
            renderDetail={(d) =>
              [d?.version && `MariaDB ${d.version}`, d?.responseTimeMs != null && `${d.responseTimeMs} ms`]
                .filter(Boolean)
                .join(" · ")
            }
          />
        </ul>
      </CardContent>
    </Card>
  );
}

/** 3725 -> "1h 2m" */
export function formatUptime(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}
