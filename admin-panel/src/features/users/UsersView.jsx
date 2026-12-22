"use client";

import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight, FilterX, ShieldCheck, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/common/PageHeader";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { NativeSelect } from "@/components/common/NativeSelect";
import { Pagination } from "@/components/common/Pagination";
import { SearchInput } from "@/components/common/SearchInput";
import { StatusBadge, formatStatusLabel } from "@/components/common/StatusBadge";
import { APP_ROLES, MAX_SEARCH_LENGTH, PAGE_SIZES, SEARCH_DEBOUNCE_MS, USER_STATUSES, roleLabel } from "@/constants/users";
import { listUsers, userKeys } from "@/lib/api/users";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { formatDate, formatDateTime, hasUserFilters, initials, readUserFilters, toUserListQuery } from "./user-filters";
import { userDetailHref } from "./links";

const STATUS_OPTIONS = [{ value: "", label: "All statuses" }, ...USER_STATUSES.map((s) => ({ value: s, label: formatStatusLabel(s) }))];
const ROLE_OPTIONS = [{ value: "", label: "All roles" }, ...APP_ROLES.map((r) => ({ value: r.key, label: r.label }))];
const SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
];

/** Page title for the sidebar shortcuts ("Customers", "Job Seekers"). */
const TITLES = { CUSTOMER: "Customers", JOB_SEEKER: "Job Seekers" };

function UserAvatar({ name }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-green-soft text-xs font-semibold text-brand-green"
    >
      {initials(name)}
    </span>
  );
}

function RoleBadges({ roles, isAdmin }) {
  if (!roles?.length && !isAdmin) return <span className="text-sm text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {isAdmin && (
        <Badge className="gap-1 bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300">
          <ShieldCheck className="size-3" aria-hidden="true" />
          Admin
        </Badge>
      )}
      {roles.map((role) => (
        <Badge key={role} variant="secondary">
          {roleLabel(role)}
        </Badge>
      ))}
    </div>
  );
}

function UsersTable({ items }) {
  return (
    <>
      {/* Desktop / tablet: table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[860px] text-left text-sm">
          <caption className="sr-only">Users</caption>
          <thead>
            <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase">
              <th scope="col" className="px-3 py-2.5 font-medium">User</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Email</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Phone</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Active roles</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Registered</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Last login</th>
              <th scope="col" className="px-3 py-2.5"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map((user) => (
              <tr key={user.id} className="align-middle transition-colors hover:bg-muted/40">
                <td className="px-3 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <UserAvatar name={user.fullName} />
                    <Link href={userDetailHref(user.id)} className="min-w-0 truncate font-medium text-foreground hover:underline">
                      {user.fullName}
                    </Link>
                  </div>
                </td>
                <td className="max-w-[220px] truncate px-3 py-3 text-muted-foreground">{user.email || "No email"}</td>
                <td className="px-3 py-3 whitespace-nowrap text-muted-foreground tabular-nums">{user.phone}</td>
                <td className="px-3 py-3"><RoleBadges roles={user.activeRoles} isAdmin={user.isAdmin} /></td>
                <td className="px-3 py-3"><StatusBadge status={user.status} /></td>
                <td className="px-3 py-3 whitespace-nowrap text-muted-foreground">
                  <time dateTime={user.createdAt}>{formatDate(user.createdAt)}</time>
                </td>
                <td className="px-3 py-3 whitespace-nowrap text-muted-foreground">
                  {user.lastLoginAt ? <time dateTime={user.lastLoginAt}>{formatDateTime(user.lastLoginAt)}</time> : "Never"}
                </td>
                <td className="px-3 py-3 text-right">
                  <Button asChild variant="ghost" size="sm">
                    <Link href={userDetailHref(user.id)} aria-label={`View ${user.fullName}`}>
                      View
                      <ChevronRight data-icon="inline-end" aria-hidden="true" />
                    </Link>
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Phones: one card per user */}
      <ul aria-label="Users" className="divide-y divide-border md:hidden">
        {items.map((user) => (
          <li key={user.id}>
            <Link href={userDetailHref(user.id)} className="flex items-start gap-3 py-3 outline-none focus-visible:bg-muted/50">
              <UserAvatar name={user.fullName} />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="truncate font-medium text-foreground">{user.fullName}</p>
                  <StatusBadge status={user.status} />
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {user.email || "No email"} · <span className="tabular-nums">{user.phone}</span>
                </p>
                <RoleBadges roles={user.activeRoles} isAdmin={user.isAdmin} />
                <p className="text-xs text-muted-foreground">Registered {formatDate(user.createdAt)}</p>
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
 * User list: search, filters (status, role, registration date) and pagination.
 * Filters live in the URL. Data: GET /api/admin/users (users.view).
 */
export function UsersView() {
  const { searchParams, update } = useUrlState();
  const filters = readUserFilters(searchParams);
  const query = toUserListQuery(filters);
  const filtered = hasUserFilters(filters);

  const users = useQuery({
    queryKey: userKeys.list(query),
    queryFn: ({ signal }) => listUsers(query, signal),
    placeholderData: keepPreviousData,
  });

  const data = users.data;
  const title = TITLES[filters.role] ?? "Users";
  const clearFilters = () => update({ q: "", status: "", role: "", from: "", to: "" });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={title} description="Search and manage the people who use the Para Bandhu Seva app." />

      <Card>
        <CardContent className="space-y-4">
          <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))_auto]">
            <div className="flex min-w-0 flex-col gap-1 sm:col-span-2 lg:col-span-3 2xl:col-span-1">
              <span className="text-xs font-medium text-muted-foreground" aria-hidden="true">Search</span>
              <SearchInput
                label="Search users"
                placeholder="Name, email, phone or user ID"
                value={filters.q}
                maxLength={MAX_SEARCH_LENGTH}
                delay={SEARCH_DEBOUNCE_MS}
                onSearch={(q) => update({ q })}
              />
            </div>
            <NativeSelect id="user-status" label="Status" value={filters.status} options={STATUS_OPTIONS} onChange={(status) => update({ status })} />
            <NativeSelect id="user-role" label="Role" value={filters.role} options={ROLE_OPTIONS} onChange={(role) => update({ role })} />
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="registered-from" className="text-xs font-medium text-muted-foreground">Registered from</label>
              <Input
                id="registered-from"
                type="date"
                className="h-9"
                value={filters.from}
                max={filters.to || undefined}
                onChange={(event) => update({ from: event.target.value })}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="registered-to" className="text-xs font-medium text-muted-foreground">Registered to</label>
              <Input
                id="registered-to"
                type="date"
                className="h-9"
                value={filters.to}
                min={filters.from || undefined}
                onChange={(event) => update({ to: event.target.value })}
              />
            </div>
            <NativeSelect
              id="user-sort"
              label="Sort by registration"
              value={filters.sort}
              options={SORT_OPTIONS}
              onChange={(sort) => update({ sort: sort === "newest" ? "" : sort })}
            />
            <Button variant="outline" className="h-9" disabled={!filtered} onClick={clearFilters}>
              <FilterX data-icon="inline-start" aria-hidden="true" />
              Clear
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4">
          {users.isPending ? (
            <LoadingSkeleton variant="table" count={6} />
          ) : users.isError ? (
            <ErrorState title="Could not load users" error={users.error} onRetry={() => users.refetch()} />
          ) : data.items.length === 0 ? (
            data.pagination.total > 0 ? (
              <EmptyState
                title="This page is empty"
                description="There are fewer results than this page number."
                action={<Button variant="outline" onClick={() => update({ page: "" })}>Go to the first page</Button>}
              />
            ) : (
              <EmptyState
                icon={Users}
                title={filtered ? "No users match these filters" : "No users yet"}
                description={filtered ? "Try a different search or clear the filters." : "People who register in the app will appear here."}
                action={filtered ? <Button variant="outline" onClick={clearFilters}>Clear filters</Button> : undefined}
              />
            )
          ) : (
            <div aria-busy={users.isFetching} className={users.isPlaceholderData ? "opacity-60 transition-opacity" : "transition-opacity"}>
              <UsersTable items={data.items} />
            </div>
          )}

          {users.isSuccess && data.pagination.total > 0 && (
            <Pagination
              page={filters.page}
              pageSize={filters.pageSize}
              total={data.pagination.total}
              itemLabel="users"
              pageSizes={PAGE_SIZES}
              disabled={users.isFetching}
              onPageChange={(page) => update({ page: page > 1 ? page : "" }, { resetPage: false })}
              onPageSizeChange={(pageSize) => update({ pageSize })}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
