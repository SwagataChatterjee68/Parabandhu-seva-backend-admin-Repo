"use client";

import { useId } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { LineChart as LineChartIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { TREND_ACCESS, TREND_PERIODS } from "@/constants/dashboard";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { DASH_CARD, DASH_TITLE } from "./dashboard-ui";
import {
  chartCurrency,
  formatCount,
  formatMoney,
  isEmptySeries,
  orderByPrimaryCurrency,
  toAmountRows,
  toCountRows,
  toOrderRows,
} from "./dashboard-data";

const CHART_HEIGHT = 240;
const DOT = { r: 3, strokeWidth: 2, fill: "var(--card)" };
const ACTIVE_DOT = { r: 5, strokeWidth: 2, fill: "var(--card)" };
const ANIMATION_MS = 500;
const AXIS = { fontSize: 12, fill: "var(--muted-foreground)" };
const TOOLTIP_STYLE = {
  background: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 10,
  color: "var(--popover-foreground)",
  fontSize: 12,
};

/** The trend series this admin may see AND the backend returned. */
export function visibleTrends(series, access) {
  const visible = {};
  for (const [key, anyOf] of Object.entries(TREND_ACCESS)) {
    if (series?.[key] && hasAnyPermission(access, anyOf)) visible[key] = series[key];
  }
  return visible;
}

/** Can this admin see at least one trend? (decides whether the section exists at all) */
export function canSeeAnyTrend(access) {
  return Object.values(TREND_ACCESS).some((anyOf) => hasAnyPermission(access, anyOf));
}

export function PeriodToggle({ value, onChange, disabled }) {
  return (
    <div role="group" aria-label="Trend period" className="inline-flex rounded-lg border border-border bg-muted/50 p-0.5">
      {TREND_PERIODS.map((days) => (
        <Button
          key={days}
          type="button"
          size="sm"
          variant={value === days ? "default" : "ghost"}
          aria-pressed={value === days}
          disabled={disabled}
          className="h-7 px-3 text-xs"
          onClick={() => onChange(days)}
        >
          {days} days
        </Button>
      ))}
    </div>
  );
}

function ChartPanel({ title, summary, empty, emptyText, children }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col rounded-xl border border-border/70 bg-card p-4 shadow-xs">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-base font-bold text-foreground">{title}</h3>
        {summary && <p className="text-xs text-muted-foreground">{summary}</p>}
      </div>
      {empty ? (
        <EmptyState icon={LineChartIcon} title="No data in this period" description={emptyText} className="py-10" />
      ) : (
        <figure aria-label={`${title} chart`} className="m-0" style={{ height: CHART_HEIGHT }}>
          {children}
        </figure>
      )}
    </section>
  );
}

function CountAreaChart({ rows, dataKey, name, color }) {
  const gradientId = useId().replace(/:/g, "");
  return (
    <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
      <AreaChart data={rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={48} />
        <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [formatCount(v), name]} />
        <Area type="monotone" dataKey={dataKey} name={name} stroke={color} strokeWidth={3} dot={rows.length <= 31 ? DOT : false} activeDot={ACTIVE_DOT} fill={`url(#${gradientId})`} animationDuration={ANIMATION_MS} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function MoneyAreaChart({ rows, currency, name, color }) {
  const gradientId = useId().replace(/:/g, "");
  return (
    <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
      <AreaChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <stop offset="100%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis
          tick={AXIS}
          tickLine={false}
          axisLine={false}
          width={72}
          tickFormatter={(v) => new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 }).format(v)}
        />
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          formatter={(v, _key, item) => {
            const count = item?.payload?.count;
            return [count !== undefined ? `${formatMoney(v, currency)} (${formatCount(count)} payments)` : formatMoney(v, currency), name];
          }}
        />
        <Area type="monotone" dataKey="amount" name={name} stroke={color} strokeWidth={3} dot={rows.length <= 31 ? DOT : false} activeDot={ACTIVE_DOT} fill={`url(#${gradientId})`} animationDuration={ANIMATION_MS} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function OrdersBarChart({ rows, showShopping, showFood }) {
  return (
    <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
      <BarChart data={rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} minTickGap={16} />
        <YAxis tick={AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={48} />
        <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "var(--muted)" }} formatter={(v, name) => [formatCount(v), name]} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {showShopping && <Bar dataKey="shopping" name="Shopping orders" fill="var(--chart-1)" radius={[4, 4, 0, 0]} animationDuration={ANIMATION_MS} />}
        {showFood && <Bar dataKey="food" name="Food orders" fill="var(--chart-2)" radius={[4, 4, 0, 0]} animationDuration={ANIMATION_MS} />}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** "₹1,200.00 · US$10.00" from SQL period totals. */
const moneyTotals = (totals) => orderByPrimaryCurrency(totals).map((t) => formatMoney(t.amount, t.currency)).join(" · ");

function otherCurrencyNote(currencies, shown) {
  const others = currencies.filter((c) => c !== shown);
  return others.length ? ` Chart shows ${shown}; also recorded in ${others.join(", ")}.` : "";
}

/**
 * @param {{ query: import("@tanstack/react-query").UseQueryResult<any>, days: number, onDaysChange: (d: number) => void, access: any }} props
 */
export function TrendCharts({ query, days, onDaysChange, access }) {
  const periodText = `last ${days} days`;

  let body;
  if (query.isPending) {
    body = (
      <div className="grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Loading trends">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-[300px] rounded-xl" />
        ))}
      </div>
    );
  } else if (query.isError) {
    body = <ErrorState title="Could not load trends" error={query.error} onRetry={() => query.refetch()} />;
  } else {
    const s = visibleTrends(query.data?.series, access);
    const panels = [];

    if (s.registrations) {
      panels.push(
        <ChartPanel
          key="registrations"
          title="User registrations"
          summary={`${formatCount(s.registrations.total)} in the ${periodText}`}
          empty={isEmptySeries(s.registrations)}
          emptyText={`No new accounts were registered in the ${periodText}.`}
        >
          <CountAreaChart rows={toCountRows(s.registrations)} dataKey="count" name="Registrations" color="var(--chart-1)" />
        </ChartPanel>
      );
    }

    if (s.serviceBookings) {
      panels.push(
        <ChartPanel
          key="service-bookings"
          title="Service bookings"
          summary={`${formatCount(s.serviceBookings.total)} in the ${periodText}`}
          empty={isEmptySeries(s.serviceBookings)}
          emptyText={`No service was booked in the ${periodText}.`}
        >
          <CountAreaChart rows={toCountRows(s.serviceBookings)} dataKey="count" name="Bookings" color="var(--chart-2)" />
        </ChartPanel>
      );
    }

    if (s.shoppingOrders || s.foodOrders) {
      const parts = [
        s.shoppingOrders && `${formatCount(s.shoppingOrders.total)} shopping`,
        s.foodOrders && `${formatCount(s.foodOrders.total)} food`,
      ].filter(Boolean);
      const empty = [s.shoppingOrders, s.foodOrders].filter(Boolean).every(isEmptySeries);
      panels.push(
        <ChartPanel key="orders" title="Orders" summary={`${parts.join(" · ")} in the ${periodText}`} empty={empty} emptyText={`No orders were placed in the ${periodText}.`}>
          <OrdersBarChart rows={toOrderRows(s.shoppingOrders, s.foodOrders)} showShopping={Boolean(s.shoppingOrders)} showFood={Boolean(s.foodOrders)} />
        </ChartPanel>
      );
    }

    if (s.payments) {
      const currency = chartCurrency(s.payments.currencies);
      panels.push(
        <ChartPanel
          key="payments"
          title="Payments"
          summary={
            isEmptySeries(s.payments)
              ? null
              : `${formatCount(s.payments.total)} captured · ${moneyTotals(s.payments.totals)}${otherCurrencyNote(s.payments.currencies, currency)}`
          }
          empty={isEmptySeries(s.payments)}
          emptyText={`No payments were captured in the ${periodText}.`}
        >
          <MoneyAreaChart rows={toAmountRows(s.payments, currency)} currency={currency} name="Captured" color="var(--chart-3)" />
        </ChartPanel>
      );
    }

    if (s.revenue) {
      const currency = chartCurrency(s.revenue.currencies);
      panels.push(
        <ChartPanel
          key="revenue"
          title="Revenue (commission)"
          summary={isEmptySeries(s.revenue) ? null : `${moneyTotals(s.revenue.totals)} in the ${periodText}${otherCurrencyNote(s.revenue.currencies, currency)}`}
          empty={isEmptySeries(s.revenue)}
          emptyText={`No commission was recorded in the ${periodText}.`}
        >
          <MoneyAreaChart rows={toAmountRows(s.revenue, currency)} currency={currency} name="Commission" color="var(--chart-2)" />
        </ChartPanel>
      );
    }

    body = panels.length ? <div className="grid gap-4 lg:grid-cols-2">{panels}</div> : null;
  }

  return (
    <Card className={DASH_CARD}>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className={DASH_TITLE}>Trends</CardTitle>
            <CardDescription className="mt-1.5">
              Daily figures for the {periodText}
              {query.data?.utcOffset ? ` (days in UTC${query.data.utcOffset})` : ""}.
            </CardDescription>
          </div>
          <PeriodToggle value={days} onChange={onDaysChange} disabled={query.isFetching && !query.isPending} />
        </div>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
