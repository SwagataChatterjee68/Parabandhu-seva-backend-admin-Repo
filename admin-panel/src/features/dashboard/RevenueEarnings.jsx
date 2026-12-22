import { IndianRupee } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SUMMARY_ACCESS } from "@/constants/dashboard";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { formatMoney, orderByPrimaryCurrency } from "./dashboard-data";
import { visibleTrends } from "./TrendCharts";
import { DASH_CARD, DASH_TITLE } from "./dashboard-ui";

/** Main amount (primary currency first) and any other currencies as a note. */
function MoneyFigure({ label, entries, emptyText, loading }) {
  const ordered = orderByPrimaryCurrency(entries ?? []);
  const [main, ...others] = ordered;
  return (
    <li aria-label={label} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 py-3">
      <span className="text-sm font-medium text-muted-foreground">{label}</span>
      {loading ? (
        <Skeleton className="h-7 w-24" />
      ) : main ? (
        <span className="text-lg font-extrabold tracking-tight tabular-nums">{formatMoney(main.amount, main.currency)}</span>
      ) : (
        <span className="text-sm font-semibold text-muted-foreground">{emptyText}</span>
      )}
      {!loading && others.length > 0 && (
        <span className="w-full text-right text-xs text-muted-foreground">Also {others.map((o) => formatMoney(o.amount, o.currency)).join(" · ")}</span>
      )}
    </li>
  );
}

/**
 * Money figures from the backend: amounts collected and commission in the
 * selected trend period (SQL period totals), and commission recorded so far
 * (summary). Shown only to admins who may see payments.
 * @param {{ sections?: Record<string, any>, summaryPending: boolean, trends: import("@tanstack/react-query").UseQueryResult<any>, days: number, access: any }} props
 */
export function RevenueEarnings({ sections, summaryPending, trends, days, access }) {
  if (!hasAnyPermission(access, SUMMARY_ACCESS.revenue)) return null;

  const series = trends.isSuccess ? visibleTrends(trends.data?.series, access) : {};
  const loading = trends.isPending;
  const commission = sections?.revenue?.commission?.map((c) => ({ currency: c.currency, amount: c.amount }));

  return (
    <Card className={DASH_CARD}>
      <CardHeader>
        <CardTitle className={DASH_TITLE}>
          <span className="flex size-7 items-center justify-center rounded-full bg-brand-green text-white">
            <IndianRupee className="size-4" aria-hidden="true" />
          </span>
          Revenue &amp; Earnings
        </CardTitle>
        <CardDescription>Collected payments and platform commission.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul aria-label="Revenue and earnings" className="divide-y divide-border rounded-xl border border-border bg-muted/30">
          <MoneyFigure label={`Collected (${days} days)`} entries={series.payments?.totals} emptyText="None" loading={loading} />
          <MoneyFigure label={`Commission (${days} days)`} entries={series.revenue?.totals} emptyText="None" loading={loading} />
          <MoneyFigure label="Commission (all time)" entries={commission} emptyText="None recorded" loading={summaryPending} />
        </ul>
      </CardContent>
    </Card>
  );
}
