"use client";

import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { FileText, FilterX, Phone, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { Pagination } from "@/components/common/Pagination";
import { SearchInput } from "@/components/common/SearchInput";
import { APPLICATION_STATUS_LABELS } from "@/constants/jobs";
import { jobApplicationKeys, listAllJobApplications } from "@/lib/api/jobs";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { cn } from "@/lib/utils";
import { daysAgo, formatDayHeading, formatTime, groupByDay, readApplicationFilters, toApplicationQuery } from "./application-format";

const STATUS_TABS = [{ value: "", label: "All" }, ...Object.entries(APPLICATION_STATUS_LABELS).map(([value, label]) => ({ value, label }))];
const STATUS_VARIANT = { SELECTED: "default", REJECTED: "outline", WITHDRAWN: "outline", APPLIED: "secondary" };

const jobHref = (publicId) => `/dashboard/jobs/${encodeURIComponent(publicId)}`;

export function JobApplicationsView() {
  const { searchParams, update } = useUrlState();
  const filters = readApplicationFilters(searchParams);
  const apiQuery = toApplicationQuery(filters);
  const hasFilters = Boolean(filters.q || filters.job || filters.from || filters.to);

  const listQuery = useQuery({
    queryKey: jobApplicationKeys.list(apiQuery),
    queryFn: ({ signal }) => listAllJobApplications(apiQuery, signal),
    placeholderData: keepPreviousData,
  });

  const items = listQuery.data?.items ?? [];
  const statusCounts = listQuery.data?.statusCounts ?? null;
  const pagination = listQuery.data?.pagination ?? { page: filters.page, pageSize: filters.pageSize, total: 0 };
  const countFor = (value) => (statusCounts ? (value ? statusCounts[value] ?? 0 : Object.values(statusCounts).reduce((a, b) => a + b, 0)) : null);
  const filteredJob = filters.job ? items[0]?.job ?? null : null;

  const today = daysAgo(0);
  const ranges = [
    { label: "Today", from: today, to: today },
    { label: "Last 7 days", from: daysAgo(6), to: today },
    { label: "Last 30 days", from: daysAgo(29), to: today },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Job Applications" description="Who applied for which job and when. Newest first, grouped by day (India time)." />

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div role="tablist" aria-label="Application status" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
            {STATUS_TABS.map((tab) => {
              const selected = filters.status === tab.value;
              const count = countFor(tab.value);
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
                  {count !== null && <span className={cn("rounded-full px-1.5 text-xs tabular-nums", selected ? "bg-white/20" : "bg-muted text-foreground")}>{count}</span>}
                </button>
              );
            })}
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
            <SearchInput value={filters.q} onSearch={(v) => update({ q: v })} placeholder="Applicant name, phone or job title…" label="Search applications" className="lg:w-72" />
            <div className="grid gap-1">
              <Label htmlFor="apps-from" className="text-xs text-muted-foreground">
                From
              </Label>
              <Input id="apps-from" type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => update({ from: e.target.value })} className="lg:w-40" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="apps-to" className="text-xs text-muted-foreground">
                To
              </Label>
              <Input id="apps-to" type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => update({ to: e.target.value })} className="lg:w-40" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ranges.map((r) => {
                const active = filters.from === r.from && filters.to === r.to;
                return (
                  <Button key={r.label} size="sm" variant={active ? "default" : "outline"} aria-pressed={active} onClick={() => update({ from: r.from, to: r.to })}>
                    {r.label}
                  </Button>
                );
              })}
            </div>
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={() => update({ q: "", job: "", from: "", to: "" })}>
                <FilterX className="mr-1.5 size-4" aria-hidden="true" />
                Clear filters
              </Button>
            )}
          </div>

          {filters.job && (
            <p className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-sm">
              Showing applications for{" "}
              {filteredJob ? (
                <Link href={jobHref(filters.job)} className="font-medium text-foreground hover:underline">
                  {filteredJob.title}
                </Link>
              ) : (
                <span className="font-medium">one job</span>
              )}
              <Button size="sm" variant="ghost" aria-label="Show applications for all jobs" onClick={() => update({ job: "" })}>
                <X className="size-3.5" aria-hidden="true" />
                All jobs
              </Button>
            </p>
          )}

          {listQuery.isLoading ? (
            <LoadingSkeleton rows={5} />
          ) : listQuery.isError ? (
            <ErrorState title="Could not load applications" error={listQuery.error} onRetry={listQuery.refetch} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={FileText}
              title={hasFilters || filters.status ? "No matching applications" : "No applications yet"}
              description={
                hasFilters || filters.status
                  ? "Try another status, date range or search."
                  : "When people apply for jobs from the app, their applications appear here."
              }
            />
          ) : (
            <>
              <div className="space-y-6">
                {groupByDay(items).map((group) => (
                  <section key={group.day} aria-label={formatDayHeading(group.day)}>
                    <h2 className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-foreground">
                      {formatDayHeading(group.day)}
                      <span className="text-xs font-normal text-muted-foreground">
                        {group.items.length} {group.items.length === 1 ? "application" : "applications"}
                        {pagination.total > items.length ? " on this page" : ""}
                      </span>
                    </h2>
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {group.items.map((a) => (
                        <li key={a.id} className="flex flex-col gap-2 p-3 md:flex-row md:items-start md:justify-between">
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm">
                              <span className="font-medium text-foreground">{a.applicant?.fullName ?? "—"}</span>
                              <span className="text-muted-foreground"> applied for </span>
                              {a.job ? (
                                <Link href={jobHref(a.job.publicId)} className="font-medium text-brand-green hover:underline">
                                  {a.job.title}
                                </Link>
                              ) : (
                                "a deleted job"
                              )}
                            </p>
                            <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                              <span>{formatTime(a.appliedAt)}</span>
                              {a.job?.companyName && <span>· {a.job.companyName}</span>}
                              {a.job?.category?.name && <span>· {a.job.category.name}</span>}
                              {(a.job?.locality || a.job?.city) && <span>· {[a.job.locality, a.job.city].filter(Boolean).join(", ")}</span>}
                            </p>
                            <p className="flex flex-wrap items-center gap-x-3 text-xs">
                              {a.applicant?.phone && (
                                <a href={`tel:${a.applicant.phone}`} className="inline-flex items-center gap-1 text-foreground hover:underline">
                                  <Phone className="size-3" aria-hidden="true" />
                                  {a.applicant.phone}
                                </a>
                              )}
                              {a.applicant?.email && (
                                <a href={`mailto:${a.applicant.email}`} className="text-foreground hover:underline">
                                  {a.applicant.email}
                                </a>
                              )}
                              {a.resumeUrl && (
                                <a href={a.resumeUrl} target="_blank" rel="noopener noreferrer" className="text-brand-green hover:underline">
                                  Resume link
                                </a>
                              )}
                            </p>
                            {a.coverLetter && <p className="pt-1 text-sm whitespace-pre-wrap text-foreground">{a.coverLetter}</p>}
                          </div>
                          <Badge variant={STATUS_VARIANT[a.status] ?? "secondary"} className="shrink-0">
                            {APPLICATION_STATUS_LABELS[a.status] ?? a.status}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              <Pagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                itemLabel="applications"
                onPageChange={(p) => update({ page: p }, { resetPage: false })}
                onPageSizeChange={(s) => update({ pageSize: s, page: 1 })}
              />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
