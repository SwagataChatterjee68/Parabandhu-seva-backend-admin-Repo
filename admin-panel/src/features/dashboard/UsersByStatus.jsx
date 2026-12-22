"use client";

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { Users } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SUMMARY_ACCESS } from "@/constants/dashboard";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { formatCount } from "./dashboard-data";
import { DASH_CARD, DASH_TITLE } from "./dashboard-ui";

/** Account statuses from the summary, in legend order. */
const STATUSES = [
  { key: "ACTIVE", label: "Active", color: "var(--chart-1)" },
  { key: "PENDING", label: "Pending", color: "var(--chart-2)" },
  { key: "SUSPENDED", label: "Suspended", color: "var(--chart-5)" },
];

const TOOLTIP_STYLE = {
  background: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 10,
  color: "var(--popover-foreground)",
  fontSize: 12,
};

/**
 * Donut of user accounts by status. Every number (the total and each status
 * count) comes from the summary; nothing is added up here.
 * @param {{ sections?: Record<string, any>, access: any }} props
 */
export function UsersByStatus({ sections, access }) {
  const users = sections?.users;
  if (!users || !hasAnyPermission(access, SUMMARY_ACCESS.users)) return null;

  const rows = STATUSES.map((s) => ({ ...s, count: users.byStatus?.[s.key] ?? 0 }));
  const empty = users.total === 0;

  return (
    <Card className={DASH_CARD}>
      <CardHeader>
        <CardTitle className={DASH_TITLE}>Users by Status</CardTitle>
        <CardDescription>All registered accounts.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col items-center gap-6 sm:flex-row xl:flex-col 2xl:flex-row">
          <figure aria-label="Users by status chart" className="relative m-0 size-48 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={empty ? [{ key: "none", count: 1 }] : rows}
                  dataKey="count"
                  nameKey="label"
                  innerRadius="68%"
                  outerRadius="100%"
                  paddingAngle={empty ? 0 : 2}
                  stroke="none"
                  isAnimationActive={false}
                >
                  {(empty ? [{ key: "none", color: "var(--muted)" }] : rows).map((r) => (
                    <Cell key={r.key} fill={r.color} />
                  ))}
                </Pie>
                {!empty && <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v, name) => [formatCount(v), name]} />}
              </PieChart>
            </ResponsiveContainer>
            <figcaption className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="text-xs text-muted-foreground">Total</span>
              <span className="text-2xl font-extrabold tabular-nums">{formatCount(users.total)}</span>
              <span className="text-xs text-muted-foreground">Users</span>
            </figcaption>
          </figure>
          <ul aria-label="Users by status" className="flex w-full flex-col gap-2.5">
            {rows.map((r) => (
              <li key={r.key} aria-label={r.label} className="flex items-center gap-3 text-sm">
                <span className="size-3 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden="true" />
                <span className="flex-1 text-foreground">{r.label}</span>
                <span className="font-semibold tabular-nums">{formatCount(r.count)}</span>
              </li>
            ))}
            <li aria-label="Customers" className="mt-1 flex items-center gap-3 border-t border-border pt-2.5 text-sm">
              <Users className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="flex-1 text-muted-foreground">Customers</span>
              <span className="font-semibold tabular-nums">{formatCount(users.customers)}</span>
            </li>
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
