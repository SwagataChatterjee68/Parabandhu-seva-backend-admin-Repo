"use client";

import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { MessageSquareWarning } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { NativeSelect } from "@/components/common/NativeSelect";
import { PageHeader } from "@/components/common/PageHeader";
import { SearchInput } from "@/components/common/SearchInput";
import { formatDateTime } from "@/features/users/user-filters";
import { legalKeys, listLegalComplaints } from "@/lib/api/legal";
import { useUrlState } from "@/lib/hooks/use-url-state";
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_CATEGORY_OPTIONS,
  COMPLAINT_STATUSES,
  COMPLAINT_TABS,
  COMPLAINT_TONES,
  LEGAL_PAGES,
  complaintHref,
  oneOfKeys,
  readCode,
  readPaging,
} from "./legal-text";
import { DataList, FilterTabs, LabelledStatus, UrlPagination } from "./legal-ui";

export function LegalComplaintsView() {
  const { searchParams, update } = useUrlState();
  const status = oneOfKeys(searchParams.get("status"), COMPLAINT_STATUSES);
  const category = oneOfKeys(searchParams.get("category"), COMPLAINT_CATEGORIES);
  const search = searchParams.get("code") ?? "";
  const { code, incomplete } = readCode(search, "LP");
  const query = { status, category, code, ...readPaging(searchParams) }; // empty values are left out by the API client
  const list = useQuery({ queryKey: legalKeys.complaints(query), queryFn: ({ signal }) => listLegalComplaints(query, signal), placeholderData: keepPreviousData, enabled: !incomplete });
  const items = list.data?.items ?? [];

  const columns = [
    {
      header: "Complaint",
      cell: (c) => (
        <>
          <Link href={complaintHref(c.complaintCode)} className="font-mono text-xs font-medium text-foreground hover:underline">{c.complaintCode}</Link>
          <p className="text-sm text-foreground">{COMPLAINT_CATEGORIES[c.category] ?? c.category}</p>
        </>
      ),
    },
    { header: "Client", cell: (c) => c.complainant.fullName },
    { header: "Advocate", cell: (c) => c.advocate.fullName },
    { header: "About", cell: (c) => <span className="font-mono text-xs">{[c.appointment?.appointmentCode, c.case?.caseCode].filter(Boolean).join(", ")}</span> },
    { header: "Sent", cell: (c) => formatDateTime(c.createdAt) },
    { header: "Status", cell: (c) => <LabelledStatus status={c.status} labels={COMPLAINT_STATUSES} tones={COMPLAINT_TONES} /> },
  ];

  let body;
  if (incomplete) body = <p role="alert" className="text-sm text-destructive">Type the complete code, for example LP4H8T2WXM.</p>;
  else if (list.isPending) body = <LoadingSkeleton count={5} />;
  else if (list.isError) body = <ErrorState title="Could not load the complaints" error={list.error} onRetry={list.refetch} />;
  else if (!items.length) body = <EmptyState icon={MessageSquareWarning} title="No complaints here" description={status || category || code ? "Try other filters." : "Complaints that clients send in the app appear here."} />;
  else {
    body = (
      <>
        <DataList caption="Complaints" items={items} rowKey={(c) => c.complaintCode} columns={columns} />
        <UrlPagination pagination={list.data.pagination} update={update} itemLabel="complaints" disabled={list.isPlaceholderData} />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={LEGAL_PAGES.complaints.title} description={LEGAL_PAGES.complaints.description} />
      <Card>
        <CardContent className="space-y-4">
          <FilterTabs label="Status" tabs={COMPLAINT_TABS} value={status} onChange={(value) => update({ status: value })} panelId="legal-complaints-panel" />
          <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SearchInput value={search} onSearch={(value) => update({ code: value })} label="Find a complaint code" placeholder="Code, e.g. LP4H8T2WXM" maxLength={20} />
            <NativeSelect label="Category" value={category} onChange={(value) => update({ category: value })} options={COMPLAINT_CATEGORY_OPTIONS} />
          </div>
          <div id="legal-complaints-panel" role="tabpanel" aria-label="Complaints" className="space-y-4">{body}</div>
        </CardContent>
      </Card>
    </div>
  );
}
