"use client";

import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, Scale } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { SearchInput } from "@/components/common/SearchInput";
import { StatusBadge } from "@/components/common/StatusBadge";
import { MAX_SEARCH_LENGTH, ROLE_REQUEST_TABS } from "@/constants/users";
import { formatDate, readRoleRequestFilters, toRoleRequestListQuery } from "@/features/users/user-filters";
import { listRoleRequests, roleRequestKeys } from "@/lib/api/role-requests";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { LEGAL_PAGES, advocateHref } from "./legal-text";
import { DataList, FilterTabs, UrlPagination } from "./legal-ui";

/** Applications and approved advocates: the role-request list, for the ADVOCATE role only. */
export function AdvocatesView() {
  const { searchParams, update } = useUrlState();
  const filters = { ...readRoleRequestFilters(searchParams), role: "ADVOCATE" };
  const query = toRoleRequestListQuery(filters);
  const list = useQuery({ queryKey: roleRequestKeys.list(query), queryFn: ({ signal }) => listRoleRequests(query, signal), placeholderData: keepPreviousData });
  const items = list.data?.items ?? [];

  const columns = [
    {
      header: "Advocate",
      cell: ({ user }) => (
        <>
          <Link href={advocateHref(user.id)} className="font-medium text-foreground hover:underline">{user.fullName}</Link>
          <p className="text-xs text-muted-foreground">{user.email || user.phone}</p>
        </>
      ),
    },
    { header: "Status", cell: (i) => <StatusBadge status={i.status} /> },
    { header: "Account", cell: (i) => <StatusBadge status={i.user.status} /> },
    { header: "Applied", cell: (i) => formatDate(i.requestedAt) },
    {
      header: "",
      cell: ({ user }) => (
        <Button asChild variant="outline" size="sm">
          <Link href={advocateHref(user.id)} aria-label={`Review ${user.fullName}`}>
            Review
            <ChevronRight data-icon="inline-end" aria-hidden="true" />
          </Link>
        </Button>
      ),
    },
  ];

  let body;
  if (list.isPending) body = <LoadingSkeleton count={5} />;
  else if (list.isError) body = <ErrorState title="Could not load the advocates" error={list.error} onRetry={list.refetch} />;
  else if (!items.length) body = <EmptyState icon={Scale} title="No advocates here" description={filters.q ? "Try another search." : "Nobody has this status at the moment."} />;
  else {
    body = (
      <>
        <DataList caption="Advocates" items={items} rowKey={(i) => i.user.id} columns={columns} />
        <UrlPagination pagination={list.data.pagination} update={update} itemLabel="advocates" disabled={list.isPlaceholderData} />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={LEGAL_PAGES.advocates.title} description={LEGAL_PAGES.advocates.description} />
      <Card>
        <CardContent className="space-y-4">
          <FilterTabs label="Status" tabs={ROLE_REQUEST_TABS} value={filters.status} onChange={(status) => update({ status })} panelId="advocates-panel" />
          <SearchInput value={filters.q} onSearch={(q) => update({ q })} label="Search advocates" placeholder="Name, email or phone" maxLength={MAX_SEARCH_LENGTH} className="sm:max-w-xs" />
          <div id="advocates-panel" role="tabpanel" aria-label="Advocates" className="space-y-4">{body}</div>
        </CardContent>
      </Card>
    </div>
  );
}
