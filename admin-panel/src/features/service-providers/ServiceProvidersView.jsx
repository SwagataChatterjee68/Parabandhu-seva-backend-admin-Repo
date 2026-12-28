"use client";

import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Star, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { NativeSelect } from "@/components/common/NativeSelect";
import { PageHeader } from "@/components/common/PageHeader";
import { Pagination } from "@/components/common/Pagination";
import { SearchInput } from "@/components/common/SearchInput";
import { StatusBadge } from "@/components/common/StatusBadge";
import { PERMISSIONS } from "@/constants/permissions";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { formatMoney } from "@/features/dashboard/dashboard-data";
import { roleRequestHref } from "@/features/users/links";
import { listServiceProviders, serviceProviderKeys } from "@/lib/api/service-providers";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { PAGE_DESCRIPTION, PAGE_SIZES, PAGE_TITLE, SORT_OPTIONS, STATUS_OPTIONS, readProviderFilters, toProviderQuery } from "./provider-list";

const nameOf = (p) => p.displayName || p.fullName;

function Rating({ rating }) {
  if (!rating.count) return <span className="text-muted-foreground">No reviews</span>;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <Star className="size-3.5 fill-amber-400 text-amber-400" aria-hidden="true" />
      {rating.average.toFixed(1)} <span className="text-muted-foreground">({rating.count})</span>
    </span>
  );
}

function Complaints({ complaints }) {
  return (
    <>
      {complaints.total}
      {complaints.open > 0 && <span className="ml-1 font-medium text-destructive">({complaints.open} open)</span>}
    </>
  );
}

export function ServiceProvidersView() {
  const access = useAdminAccess();
  const canOpenProfile = hasAnyPermission(access, [PERMISSIONS.ROLES_REVIEW]);
  const canOpenBookings = hasAnyPermission(access, [PERMISSIONS.SERVICES_APPROVE]);
  const { searchParams, update } = useUrlState();
  const filters = readProviderFilters(searchParams);
  const apiQuery = toProviderQuery(filters);

  const query = useQuery({
    queryKey: serviceProviderKeys.list(apiQuery),
    queryFn: ({ signal }) => listServiceProviders(apiQuery, signal),
    placeholderData: keepPreviousData,
  });
  const items = query.data?.items ?? [];
  const counts = query.data?.statusCounts;
  const showMoney = items.some((p) => p.money);
  const statusOptions = STATUS_OPTIONS.map((o) => {
    if (!counts) return o;
    const n = o.value ? counts[o.value] : Object.values(counts).reduce((a, b) => a + b, 0);
    return { ...o, label: `${o.label} (${n})` };
  });

  const columns = [
    { key: "status", label: "Status", cell: (p) => <StatusBadge status={p.verificationStatus} /> },
    { key: "rating", label: "Rating", cell: (p) => <Rating rating={p.rating} /> },
    { key: "bookings", label: "Bookings", cell: (p) => p.bookings.total },
    { key: "completed", label: "Completed", cell: (p) => p.bookings.completed },
    { key: "cancelled", label: "Cancelled", cell: (p) => p.bookings.cancelled },
    { key: "unanswered", label: "Not answered", cell: (p) => p.bookings.unanswered },
    { key: "complaints", label: "Complaints", cell: (p) => <Complaints complaints={p.complaints} /> },
    ...(showMoney
      ? [
          { key: "collected", label: "Collected", cell: (p) => (p.money ? formatMoney(p.money.collected, p.money.currency) : "—") },
          { key: "commission", label: "Commission", cell: (p) => (p.money ? formatMoney(p.money.commission, p.money.currency) : "—") },
        ]
      : []),
  ];

  const nameCell = (p) => (
    <>
      {canOpenProfile ? (
        <Link href={roleRequestHref(p.publicId, "SERVICE_PROVIDER")} className="font-medium text-foreground hover:underline">
          {nameOf(p)}
        </Link>
      ) : (
        <span className="font-medium text-foreground">{nameOf(p)}</span>
      )}
      <span className="block text-xs text-muted-foreground">
        {p.categoryName ?? "No category"}
        {p.accountStatus !== "ACTIVE" && ` · account ${p.accountStatus.toLowerCase()}`}
      </span>
    </>
  );
  const bookingsLink = (p) =>
    canOpenBookings && p.bookings.total > 0 ? (
      <Button variant="outline" size="sm" asChild>
        <Link href={`/dashboard/service-bookings?q=${encodeURIComponent(nameOf(p))}`} aria-label={`Bookings of ${nameOf(p)}`}>
          Bookings
        </Link>
      </Button>
    ) : null;

  let body;
  if (query.isLoading) body = <LoadingSkeleton count={5} />;
  else if (query.isError) body = <ErrorState title="Could not load service providers" error={query.error} onRetry={query.refetch} />;
  else if (items.length === 0) {
    body = (
      <EmptyState
        icon={Wrench}
        title={filters.q || filters.status ? "No matching providers" : "No service providers yet"}
        description={filters.q || filters.status ? "Try another status or name." : "Providers appear here when they apply in the app."}
      />
    );
  } else {
    body = (
      <>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[960px] text-left text-sm">
            <caption className="sr-only">{PAGE_TITLE}</caption>
            <thead>
              <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase">
                <th scope="col" className="px-3 py-2.5 font-medium">Provider</th>
                {columns.map((c) => (
                  <th key={c.key} scope="col" className="px-3 py-2.5 font-medium">{c.label}</th>
                ))}
                <th scope="col" className="px-3 py-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((p) => (
                <tr key={p.publicId} className="hover:bg-muted/40">
                  <td className="px-3 py-3">{nameCell(p)}</td>
                  {columns.map((c) => (
                    <td key={c.key} className="px-3 py-3 tabular-nums">{c.cell(p)}</td>
                  ))}
                  <td className="px-3 py-3 text-right">{bookingsLink(p)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul aria-label={PAGE_TITLE} className="grid gap-3 md:hidden">
          {items.map((p) => (
            <li key={p.publicId} className="rounded-lg border border-border p-4 text-sm">
              {nameCell(p)}
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                {columns.map((c) => (
                  <div key={c.key} className="contents">
                    <dt className="text-muted-foreground">{c.label}</dt>
                    <dd>{c.cell(p)}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-3">{bookingsLink(p)}</div>
            </li>
          ))}
        </ul>
        <Pagination
          page={query.data.pagination.page}
          pageSize={query.data.pagination.pageSize}
          total={query.data.pagination.total}
          pageSizes={PAGE_SIZES}
          itemLabel="providers"
          onPageChange={(page) => update({ page }, { resetPage: false })}
          onPageSizeChange={(pageSize) => update({ pageSize, page: 1 })}
        />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={PAGE_TITLE} description={PAGE_DESCRIPTION} />
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="grid gap-3 md:grid-cols-3 lg:flex lg:items-end">
            <SearchInput value={filters.q} onSearch={(q) => update({ q })} placeholder="Provider name…" label="Search providers" maxLength={100} className="lg:w-72" />
            <NativeSelect label="Status" hideLabel value={filters.status} onChange={(status) => update({ status })} options={statusOptions} className="lg:w-48" />
            <NativeSelect label="Sort" hideLabel value={filters.sort} onChange={(sort) => update({ sort })} options={SORT_OPTIONS} className="lg:w-56" />
          </div>
          {body}
        </CardContent>
      </Card>
    </div>
  );
}
