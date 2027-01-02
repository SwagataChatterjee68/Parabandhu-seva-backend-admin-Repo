"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarCheck, CheckCircle2, ClipboardList, Clock3, FolderLock, MessageSquareWarning, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState } from "@/components/common/ErrorState";
import { PageHeader } from "@/components/common/PageHeader";
import { StatCard } from "@/components/common/StatCard";
import { StatusBadge } from "@/components/common/StatusBadge";
import { PERMISSIONS } from "@/constants/permissions";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { getLegalOverview, getLegalSettings, legalKeys } from "@/lib/api/legal";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { APPOINTMENT_STATUSES, CASE_STATUSES, LEGAL_PAGES } from "./legal-text";

const GATE_NAMES = { directory: "Advocate search in the app", booking: "Appointment booking", uploads: "Document upload" };

function Counts({ title, description, labels, counts }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        <dl className="divide-y divide-border text-sm">
          {Object.entries(labels).map(([key, label]) => (
            <div key={key} className="flex justify-between gap-3 py-2">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-semibold text-foreground tabular-nums">{counts?.[key] ?? "—"}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function PublicStatus() {
  const settings = useQuery({ queryKey: legalKeys.settings, queryFn: ({ signal }) => getLegalSettings(signal) });
  const gates = settings.data?.gates;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Open in the app</CardTitle>
        <CardDescription>
          Everything stays closed until the conditions in <Link href={LEGAL_PAGES.settings.href} className="font-medium text-brand-green hover:underline">{LEGAL_PAGES.settings.title}</Link> are met.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {settings.isError ? (
          <ErrorState title="Could not load the settings" error={settings.error} onRetry={settings.refetch} />
        ) : (
          <ul aria-label="Open in the app" className="divide-y divide-border text-sm">
            {Object.entries(GATE_NAMES).map(([key, name]) => (
              <li key={key} className="flex items-center justify-between gap-3 py-2">
                <span className="text-foreground">{name}</span>
                {gates ? <StatusBadge status={gates[key].open ? "OPEN" : "CLOSED"} tone={gates[key].open ? "success" : "neutral"} /> : "—"}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function ManagerOverview() {
  const query = useQuery({ queryKey: legalKeys.overview, queryFn: ({ signal }) => getLegalOverview(signal) });
  if (query.isError && !query.data) return <ErrorState title="Could not load the overview" error={query.error} onRetry={query.refetch} />;
  const d = query.data;
  const loading = !d;
  return (
    <>
      {d?.overlappingAppointments > 0 && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {d.overlappingAppointments} open {d.overlappingAppointments === 1 ? "pair of appointments overlaps" : "pairs of appointments overlap"} in time. This must never happen: please tell the developer.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Waiting applications" value={d?.waitingApplications} icon={ClipboardList} tone="orange" loading={loading} />
        <StatCard label="Upcoming appointments" value={d?.upcomingAppointments} icon={CalendarCheck} tone="green" loading={loading} />
        <StatCard label="New complaints" value={d?.complaints?.OPEN} icon={MessageSquareWarning} tone="rose" loading={loading} />
        <StatCard label="Complaints in review" value={d?.complaints?.IN_REVIEW} icon={Clock3} tone="sky" loading={loading} />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Counts title="Appointments" labels={APPOINTMENT_STATUSES} counts={d?.appointments} />
        <Counts title="Cases" description="Numbers only. Cases, notes and client documents are private between the client and the advocate." labels={CASE_STATUSES} counts={d?.cases} />
        <PublicStatus />
      </div>
    </>
  );
}

export function LegalOverviewView() {
  const access = useAdminAccess();
  const manages = hasAnyPermission(access, [PERMISSIONS.ADVOCATES_MANAGE]);
  const reviews = hasAnyPermission(access, [PERMISSIONS.ROLES_REVIEW]);
  const link = (page, label, Icon) => (
    <Button asChild variant="outline">
      <Link href={LEGAL_PAGES[page].href}>
        <Icon data-icon="inline-start" aria-hidden="true" />
        {label}
      </Link>
    </Button>
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title={LEGAL_PAGES.overview.title}
        description={LEGAL_PAGES.overview.description}
        actions={
          <>
            {reviews && link("advocates", "Review advocates", Scale)}
            {manages && link("complaints", "Complaints", MessageSquareWarning)}
          </>
        }
      />
      {manages ? (
        <ManagerOverview />
      ) : (
        <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          You can check advocate applications. The numbers need the permission to manage advocates.
        </p>
      )}
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <FolderLock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        Admins can never open case details, notes or client documents.
      </p>
    </div>
  );
}
