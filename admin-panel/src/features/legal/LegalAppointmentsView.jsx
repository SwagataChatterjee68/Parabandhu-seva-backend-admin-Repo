"use client";

import { useId } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CalendarCheck, FilterX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { NativeSelect } from "@/components/common/NativeSelect";
import { PageHeader } from "@/components/common/PageHeader";
import { SearchInput } from "@/components/common/SearchInput";
import { isCalendarDate } from "@/features/users/user-filters";
import { legalKeys, listLegalAppointments } from "@/lib/api/legal";
import { useUrlState } from "@/lib/hooks/use-url-state";
import {
  APPOINTMENT_STATUSES,
  APPOINTMENT_STATUS_OPTIONS,
  APPOINTMENT_TONES,
  APPOINTMENT_VIEWS,
  CONSULTATION_TYPES,
  LEGAL_PAGES,
  appointmentHref,
  formatIndiaTime,
  oneOfKeys,
  readCode,
  readPaging,
} from "./legal-text";
import { DataList, FilterTabs, LabelledStatus, UrlPagination } from "./legal-ui";

const CLEARED = { status: "", code: "", from: "", to: "", advocate: "" };

function readFilters(params) {
  const view = params.get("view");
  const date = (name) => (isCalendarDate(params.get(name) ?? "") ? params.get(name) : "");
  return {
    view: APPOINTMENT_VIEWS.some((v) => v.value === view) ? view : "ALL",
    status: oneOfKeys(params.get("status"), APPOINTMENT_STATUSES),
    search: params.get("code") ?? "",
    from: date("from"),
    to: date("to"),
    advocate: params.get("advocate") ?? "",
    ...readPaging(params),
  };
}

export function LegalAppointmentsView() {
  const { searchParams, update } = useUrlState();
  const ids = { from: useId(), to: useId() };
  const f = readFilters(searchParams);
  const { code, incomplete } = readCode(f.search, "LA");
  const wrongRange = Boolean(f.from && f.to && f.from > f.to);
  const problem = incomplete ? "Type the complete code, for example LA8F3KQ2ZT." : wrongRange ? "The last day must not be before the first day." : "";
  // Empty values are left out by the API client.
  const query = { view: f.view, status: f.status, code, from: f.from, to: f.to, advocatePublicId: f.advocate, page: f.page, pageSize: f.pageSize };
  const list = useQuery({ queryKey: legalKeys.appointments(query), queryFn: ({ signal }) => listLegalAppointments(query, signal), placeholderData: keepPreviousData, enabled: !problem });
  const items = list.data?.items ?? [];
  const filtered = Object.keys(CLEARED).some((key) => searchParams.get(key));

  const columns = [
    { header: "Appointment", cell: (a) => <Link href={appointmentHref(a.appointmentCode)} className="font-mono text-xs font-medium text-foreground hover:underline">{a.appointmentCode}</Link> },
    { header: "Date and time (India)", cell: (a) => formatIndiaTime(a.startsAt) },
    { header: "Advocate", cell: (a) => a.advocate.fullName },
    { header: "Client", cell: (a) => a.client.fullName },
    { header: "Type", cell: (a) => CONSULTATION_TYPES[a.consultationType] ?? a.consultationType },
    { header: "Status", cell: (a) => <LabelledStatus status={a.status} labels={APPOINTMENT_STATUSES} tones={APPOINTMENT_TONES} /> },
  ];

  const dateField = (name, label) => (
    <div className="grid gap-1">
      <Label htmlFor={ids[name]} className="text-xs text-muted-foreground">{label}</Label>
      <Input id={ids[name]} type="date" value={f[name]} onChange={(event) => update({ [name]: event.target.value })} />
    </div>
  );

  let body;
  if (problem) body = <p role="alert" className="text-sm text-destructive">{problem}</p>;
  else if (list.isPending) body = <LoadingSkeleton count={5} />;
  else if (list.isError) body = <ErrorState title="Could not load the appointments" error={list.error} onRetry={list.refetch} />;
  else if (!items.length) body = <EmptyState icon={CalendarCheck} title="No appointments here" description={filtered ? "Try other filters." : "Appointments appear here after booking is opened in the app."} />;
  else {
    body = (
      <>
        <DataList caption="Appointments" items={items} rowKey={(a) => a.appointmentCode} columns={columns} />
        <UrlPagination pagination={list.data.pagination} update={update} itemLabel="appointments" disabled={list.isPlaceholderData} />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={LEGAL_PAGES.appointments.title} description={LEGAL_PAGES.appointments.description} />
      <Card>
        <CardContent className="space-y-4">
          <FilterTabs label="Period" tabs={APPOINTMENT_VIEWS} value={f.view} onChange={(view) => update({ view })} panelId="legal-appointments-panel" />
          <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <SearchInput value={f.search} onSearch={(value) => update({ code: value })} label="Find an appointment code" placeholder="Code, e.g. LA8F3KQ2ZT" maxLength={20} />
            <NativeSelect label="Status" value={f.status} onChange={(status) => update({ status })} options={APPOINTMENT_STATUS_OPTIONS} />
            {dateField("from", "From")}
            {dateField("to", "To")}
            {filtered && (
              <Button variant="ghost" onClick={() => update(CLEARED)}>
                <FilterX data-icon="inline-start" aria-hidden="true" />
                Clear filters
              </Button>
            )}
          </div>
          {f.advocate && <p className="text-sm text-muted-foreground">Only the appointments of one advocate{items[0] ? `: ${items[0].advocate.fullName}` : ""}.</p>}
          <div id="legal-appointments-panel" role="tabpanel" aria-label="Appointments" className="space-y-4">{body}</div>
        </CardContent>
      </Card>
    </div>
  );
}
