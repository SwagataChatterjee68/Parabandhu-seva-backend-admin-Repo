"use client";

import { useRef } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, ClipboardList, FilterX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { NativeSelect } from "@/components/common/NativeSelect";
import { Pagination } from "@/components/common/Pagination";
import { SearchInput } from "@/components/common/SearchInput";
import { StatusBadge } from "@/components/common/StatusBadge";
import {
  APPROVAL_ROLES,
  DEFAULT_ROLE_REQUEST_TAB,
  MAX_SEARCH_LENGTH,
  PAGE_SIZES,
  ROLE_REQUEST_TABS,
  SEARCH_DEBOUNCE_MS,
  roleLabel,
} from "@/constants/users";
import { listRoleRequests, roleRequestKeys } from "@/lib/api/role-requests";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { formatDate, initials, readRoleRequestFilters, toRoleRequestListQuery } from "@/features/users/user-filters";
import { roleRequestHref } from "@/features/users/links";
import { cn } from "@/lib/utils";

const ROLE_OPTIONS = [{ value: "", label: "All roles" }, ...APPROVAL_ROLES.map((r) => ({ value: r.key, label: r.label }))];

const EMPTY_TEXT = {
  ALL: "No role requests yet.",
  PENDING: "Nothing is waiting for review.",
  APPROVED: "No approved roles yet.",
  REJECTED: "No rejected requests.",
  SUSPENDED: "No suspended roles.",
};

/**
 * Accessible tab strip (WAI-ARIA tabs pattern: arrow keys move between tabs).
 * Each tab filters the same list, so there is one shared tabpanel.
 */
function StatusTabs({ value, onChange }) {
  const refs = useRef([]);
  const index = ROLE_REQUEST_TABS.findIndex((tab) => tab.value === value);

  const onKeyDown = (event) => {
    const keys = { ArrowRight: 1, ArrowLeft: -1, Home: "first", End: "last" };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const step = keys[event.key];
    const count = ROLE_REQUEST_TABS.length;
    const next = step === "first" ? 0 : step === "last" ? count - 1 : (index + step + count) % count;
    refs.current[next]?.focus();
    onChange(ROLE_REQUEST_TABS[next].value);
  };

  return (
    <div role="tablist" aria-label="Request status" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" onKeyDown={onKeyDown}>
      {ROLE_REQUEST_TABS.map((tab, i) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`role-request-tab-${tab.value}`}
            aria-selected={selected}
            aria-controls="role-request-panel"
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.value)}
            className={cn(
              "shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected ? "bg-brand-green text-white shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

function RequestsTable({ items }) {
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[720px] text-left text-sm">
          <caption className="sr-only">Role requests</caption>
          <thead>
            <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase">
              <th scope="col" className="px-3 py-2.5 font-medium">Applicant</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Role</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Request status</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Account</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Requested</th>
              <th scope="col" className="px-3 py-2.5"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map((item) => {
              const href = roleRequestHref(item.user.id, item.roleKey);
              return (
                <tr key={`${item.user.id}-${item.roleKey}`} className="align-middle transition-colors hover:bg-muted/40">
                  <td className="px-3 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-orange-soft text-xs font-semibold text-brand-orange">
                        {initials(item.user.fullName)}
                      </span>
                      <div className="min-w-0">
                        <Link href={href} className="block truncate font-medium text-foreground hover:underline">
                          {item.user.fullName}
                        </Link>
                        <p className="truncate text-xs text-muted-foreground">{item.user.email || item.user.phone}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 font-medium text-foreground">{roleLabel(item.roleKey)}</td>
                  <td className="px-3 py-3"><StatusBadge status={item.status} /></td>
                  <td className="px-3 py-3"><StatusBadge status={item.user.status} /></td>
                  <td className="px-3 py-3 whitespace-nowrap text-muted-foreground">
                    <time dateTime={item.requestedAt}>{formatDate(item.requestedAt)}</time>
                  </td>
                  <td className="px-3 py-3 text-right">
                    <Button asChild variant="ghost" size="sm">
                      <Link href={href} aria-label={`Review ${roleLabel(item.roleKey)} request from ${item.user.fullName}`}>
                        Review
                        <ChevronRight data-icon="inline-end" aria-hidden="true" />
                      </Link>
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ul aria-label="Role requests" className="divide-y divide-border md:hidden">
        {items.map((item) => (
          <li key={`${item.user.id}-${item.roleKey}`}>
            <Link href={roleRequestHref(item.user.id, item.roleKey)} className="flex items-start gap-3 py-3 outline-none focus-visible:bg-muted/50">
              <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-orange-soft text-xs font-semibold text-brand-orange">
                {initials(item.user.fullName)}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="truncate font-medium text-foreground">{item.user.fullName}</p>
                  <StatusBadge status={item.status} />
                </div>
                <p className="text-sm text-foreground">{roleLabel(item.roleKey)}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {item.user.email || item.user.phone} · Requested {formatDate(item.requestedAt)}
                </p>
              </div>
              <ChevronRight className="mt-2 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Role-request review queue: status tabs, search, role filter and pagination.
 * Data: GET /api/admin/role-requests (roles.review).
 */
export function RoleRequestsView() {
  const { searchParams, update } = useUrlState();
  const filters = readRoleRequestFilters(searchParams);
  const query = toRoleRequestListQuery(filters);
  const searching = Boolean(filters.q || filters.role);

  const requests = useQuery({
    queryKey: roleRequestKeys.list(query),
    queryFn: ({ signal }) => listRoleRequests(query, signal),
    placeholderData: keepPreviousData,
  });
  const data = requests.data;
  const clearFilters = () => update({ q: "", role: "" });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Role requests" description="Review applications for roles that need approval, such as service providers, sellers and riders." />

      <Card>
        <CardContent className="space-y-4">
          <StatusTabs value={filters.status} onChange={(status) => update({ status: status === DEFAULT_ROLE_REQUEST_TAB ? "" : status })} />
          <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground" aria-hidden="true">Search</span>
              <SearchInput
                label="Search role requests"
                placeholder="Applicant name, email, phone or user ID"
                value={filters.q}
                maxLength={MAX_SEARCH_LENGTH}
                delay={SEARCH_DEBOUNCE_MS}
                onSearch={(q) => update({ q })}
              />
            </div>
            <NativeSelect id="request-role" label="Role" value={filters.role} options={ROLE_OPTIONS} onChange={(role) => update({ role })} />
            <Button variant="outline" className="h-9" disabled={!searching} onClick={clearFilters}>
              <FilterX data-icon="inline-start" aria-hidden="true" />
              Clear
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent id="role-request-panel" role="tabpanel" aria-labelledby={`role-request-tab-${filters.status}`} className="space-y-4">
          {requests.isPending ? (
            <LoadingSkeleton variant="table" count={5} />
          ) : requests.isError ? (
            <ErrorState title="Could not load role requests" error={requests.error} onRetry={() => requests.refetch()} />
          ) : data.items.length === 0 ? (
            data.pagination.total > 0 ? (
              <EmptyState
                title="This page is empty"
                description="There are fewer results than this page number."
                action={<Button variant="outline" onClick={() => update({ page: "" })}>Go to the first page</Button>}
              />
            ) : (
              <EmptyState
                icon={ClipboardList}
                title={searching ? "No requests match these filters" : EMPTY_TEXT[filters.status]}
                description={searching ? "Try a different search or role, or clear the filters." : "New requests from the app appear here automatically."}
                action={searching ? <Button variant="outline" onClick={clearFilters}>Clear filters</Button> : undefined}
              />
            )
          ) : (
            <div aria-busy={requests.isFetching} className={requests.isPlaceholderData ? "opacity-60 transition-opacity" : "transition-opacity"}>
              <RequestsTable items={data.items} />
            </div>
          )}

          {requests.isSuccess && data.pagination.total > 0 && (
            <Pagination
              page={filters.page}
              pageSize={filters.pageSize}
              total={data.pagination.total}
              itemLabel="requests"
              pageSizes={PAGE_SIZES}
              disabled={requests.isFetching}
              onPageChange={(page) => update({ page: page > 1 ? page : "" }, { resetPage: false })}
              onPageSizeChange={(pageSize) => update({ pageSize })}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
