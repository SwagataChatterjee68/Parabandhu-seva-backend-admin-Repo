"use client";

import { useId } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CalendarCheck, Eye, FilterX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { NativeSelect } from "@/components/common/NativeSelect";
import { PageHeader } from "@/components/common/PageHeader";
import { Pagination } from "@/components/common/Pagination";
import { SearchInput } from "@/components/common/SearchInput";
import { StatusBadge } from "@/components/common/StatusBadge";
import { formatDateTime } from "@/features/users/user-filters";
import { listServiceBookings, serviceBookingKeys } from "@/lib/api/service-bookings";
import { listServices, serviceCatalogKeys } from "@/lib/api/services";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { cn } from "@/lib/utils";
import {
  BOOKING_SORT_OPTIONS,
  BOOKING_STATUS_TABS,
  BOOKING_STATUS_TONES,
  CLEARED_BOOKING_FILTERS,
  PAGE_DESCRIPTION,
  PAGE_SIZES,
  PAGE_TITLE,
  PRICING_TYPE_LABELS,
  bookingHref,
  bookingStatusLabel,
  formatBookingPrice,
  hasBookingFilters,
  isDateRangeInvalid,
  personName,
  providerName,
  readBookingFilters,
  toBookingListQuery,
} from "./booking-format";

function BookingStatus({ status }) {
  return <StatusBadge status={status} label={bookingStatusLabel(status)} tone={BOOKING_STATUS_TONES[status]} />;
}

function DateFilter({ label, value, onChange, invalid, describedBy }) {
  const id = useId();
  return (
    <div className="grid gap-1 lg:w-40">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        type="date"
        value={value}
        aria-invalid={invalid ? "true" : undefined}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export function ServiceBookingsView() {
  const { searchParams, update } = useUrlState();
  const filters = readBookingFilters(searchParams);
  const apiQuery = toBookingListQuery(filters);
  const rangeInvalid = isDateRangeInvalid(filters);
  const rangeErrorId = useId();

  const listQuery = useQuery({
    queryKey: serviceBookingKeys.list(apiQuery),
    queryFn: ({ signal }) => listServiceBookings(apiQuery, signal),
    placeholderData: keepPreviousData,
    enabled: !rangeInvalid,
  });

  // Catalog services for the service filter (same permission: services.approve).
  const servicesQuery = useQuery({
    queryKey: serviceCatalogKeys.list({ page: 1, pageSize: 100, sort: "name_asc" }),
    queryFn: ({ signal }) => listServices({ page: 1, pageSize: 100, sort: "name_asc" }, signal),
    staleTime: 60_000,
  });
  const serviceOptions = [
    { value: "", label: "All services" },
    ...(servicesQuery.data?.items ?? []).map((s) => ({ value: s.publicId, label: s.name })),
  ];

  const items = listQuery.data?.items ?? [];
  const statusCounts = listQuery.data?.statusCounts ?? null;
  const pagination = listQuery.data?.pagination ?? { page: filters.page, pageSize: filters.pageSize, total: 0 };
  const hasFilters = hasBookingFilters(filters);
  const anyFilter = hasFilters || Boolean(filters.status);
  const totalForTab = (value) =>
    statusCounts ? (value ? statusCounts[value] ?? 0 : Object.values(statusCounts).reduce((a, b) => a + b, 0)) : null;

  const viewLink = (booking) => (
    <Button variant="outline" size="sm" asChild>
      <Link href={bookingHref(booking)} aria-label={`View booking ${booking.bookingCode}`}>
        <Eye className="mr-1 size-3.5" aria-hidden="true" />
        View
      </Link>
    </Button>
  );

  let body;
  if (rangeInvalid) {
    body = null;
  } else if (listQuery.isLoading) {
    body = <LoadingSkeleton count={5} />;
  } else if (listQuery.isError) {
    body = <ErrorState title="Could not load service bookings" error={listQuery.error} onRetry={listQuery.refetch} />;
  } else if (items.length === 0) {
    body = (
      <EmptyState
        icon={CalendarCheck}
        title={anyFilter ? "No matching bookings" : "No service bookings yet"}
        description={anyFilter ? "Try another status tab or clear your filters." : "Bookings appear here when customers book a service provider in the app."}
        action={
          anyFilter ? (
            <Button variant="outline" onClick={() => update({ ...CLEARED_BOOKING_FILTERS, status: "" })}>
              Show all bookings
            </Button>
          ) : null
        }
      />
    );
  } else {
    body = (
      <>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1100px] text-left text-sm">
            <caption className="sr-only">{PAGE_TITLE}</caption>
            <thead>
              <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase">
                <th scope="col" className="px-3 py-2.5 font-medium">Booking</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Service</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Customer</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Provider</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Scheduled</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Price</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Pricing type</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                <th scope="col" className="px-3 py-2.5 font-medium">Created</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((b) => (
                <tr key={b.id} className="align-middle transition-colors hover:bg-muted/40">
                  <td className="px-3 py-3">
                    <Link href={bookingHref(b)} className="font-mono text-xs font-medium text-foreground hover:underline">
                      {b.bookingCode}
                    </Link>
                  </td>
                  <td className="max-w-56 px-3 py-3">
                    <span className="block truncate text-foreground">{b.service?.name ?? "—"}</span>
                    {b.service?.categoryName && <span className="block truncate text-xs text-muted-foreground">{b.service.categoryName}</span>}
                  </td>
                  <td className="px-3 py-3 text-muted-foreground">{personName(b.customer)}</td>
                  <td className="px-3 py-3 text-muted-foreground">{providerName(b.provider)}</td>
                  <td className="px-3 py-3 whitespace-nowrap text-foreground">{formatDateTime(b.scheduledAt)}</td>
                  <td className="px-3 py-3 whitespace-nowrap text-foreground">{formatBookingPrice(b.pricing)}</td>
                  <td className="px-3 py-3 text-muted-foreground">{PRICING_TYPE_LABELS[b.pricing?.pricingModel] ?? "—"}</td>
                  <td className="px-3 py-3">
                    <BookingStatus status={b.status} />
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap text-muted-foreground">{formatDateTime(b.createdAt)}</td>
                  <td className="px-3 py-3">
                    <div className="flex justify-end">{viewLink(b)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <ul aria-label={PAGE_TITLE} className="grid gap-3 md:hidden">
          {items.map((b) => (
            <li key={b.id} className="rounded-lg border border-border p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link href={bookingHref(b)} className="block font-mono text-xs font-medium text-foreground hover:underline">
                    {b.bookingCode}
                  </Link>
                  <p className="truncate text-sm text-foreground">{b.service?.name ?? "—"}</p>
                </div>
                <BookingStatus status={b.status} />
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted-foreground">Scheduled</dt>
                <dd className="text-foreground">{formatDateTime(b.scheduledAt)}</dd>
                <dt className="text-muted-foreground">Customer</dt>
                <dd className="text-foreground">{personName(b.customer)}</dd>
                <dt className="text-muted-foreground">Provider</dt>
                <dd className="text-foreground">{providerName(b.provider)}</dd>
                <dt className="text-muted-foreground">Price</dt>
                <dd className="text-foreground">
                  {formatBookingPrice(b.pricing)} · {PRICING_TYPE_LABELS[b.pricing?.pricingModel] ?? "—"}
                </dd>
              </dl>
              <div className="mt-3">{viewLink(b)}</div>
            </li>
          ))}
        </ul>

        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          pageSizes={PAGE_SIZES}
          itemLabel="bookings"
          onPageChange={(nextPage) => update({ page: nextPage }, { resetPage: false })}
          onPageSizeChange={(nextSize) => update({ pageSize: nextSize, page: 1 })}
        />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={PAGE_TITLE} description={PAGE_DESCRIPTION} />

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div role="tablist" aria-label="Booking status" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
            {BOOKING_STATUS_TABS.map((tab) => {
              const selected = filters.status === tab.value;
              const count = totalForTab(tab.value);
              return (
                <button
                  key={tab.value || "all"}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => update({ status: tab.value })}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                    selected ? "bg-brand-green text-white shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  {tab.label}
                  {count !== null && (
                    <span className={cn("rounded-full px-1.5 text-xs tabular-nums", selected ? "bg-white/20" : "bg-muted text-foreground")}>{count}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
            <SearchInput
              value={filters.q}
              onSearch={(value) => update({ q: value })}
              placeholder="Booking code, customer or provider…"
              label="Search bookings"
              maxLength={100}
              className="lg:w-72"
            />
            <NativeSelect label="Service" hideLabel value={filters.service} onChange={(v) => update({ service: v })} options={serviceOptions} className="lg:w-52" />
            <DateFilter label="Scheduled from" value={filters.from} onChange={(v) => update({ from: v })} invalid={rangeInvalid} describedBy={rangeInvalid ? rangeErrorId : undefined} />
            <DateFilter label="Scheduled to" value={filters.to} onChange={(v) => update({ to: v })} invalid={rangeInvalid} describedBy={rangeInvalid ? rangeErrorId : undefined} />
            <NativeSelect label="Sort" hideLabel value={filters.sort} onChange={(v) => update({ sort: v })} options={BOOKING_SORT_OPTIONS} className="lg:w-56" />
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={() => update(CLEARED_BOOKING_FILTERS)}>
                <FilterX className="mr-1.5 size-4" aria-hidden="true" />
                Clear filters
              </Button>
            )}
          </div>
          {rangeInvalid && (
            <p id={rangeErrorId} role="alert" className="text-sm text-destructive">
              &quot;Scheduled to&quot; must be on or after &quot;Scheduled from&quot;.
            </p>
          )}

          {body}
        </CardContent>
      </Card>
    </div>
  );
}
