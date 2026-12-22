"use client";

import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BriefcaseBusiness, FilterX, MapPin, Pencil, Plus, Tags, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import {
  JOB_SORT_OPTIONS,
  JOB_SOURCE_OPTIONS,
  JOB_STATUS_ACTIONS,
  JOB_STATUS_TABS,
  JOB_TYPE_LABELS,
  JOB_TYPES,
} from "@/constants/jobs";
import { jobCategoryKeys, jobKeys, listJobCategories, listJobs } from "@/lib/api/jobs";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { cn } from "@/lib/utils";
import { JobFormDialog } from "./JobFormDialog";
import { JobStatusDialogs } from "./JobStatusDialogs";
import {
  CLEARED_JOB_FILTERS,
  formatDate,
  formatJobLocation,
  formatSalary,
  hasJobFilters,
  readJobFilters,
  toJobListQuery,
} from "./job-filters";

const JOB_TYPE_OPTIONS = [{ value: "", label: "All job types" }, ...JOB_TYPES.map((t) => ({ value: t, label: JOB_TYPE_LABELS[t] }))];

const jobHref = (job) => `/dashboard/jobs/${encodeURIComponent(job.publicId)}`;

function SourceBadge({ job }) {
  if (job.source === "USER") return <Badge variant="secondary">From app</Badge>;
  return job.source === "EMPLOYER" ? <Badge variant="secondary">Employer</Badge> : <Badge variant="outline">Admin</Badge>;
}

export function JobsView() {
  const { searchParams, update } = useUrlState();
  const filters = readJobFilters(searchParams);
  const apiQuery = toJobListQuery(filters);

  const [formOpen, setFormOpen] = useState(false);
  const [editingJob, setEditingJob] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);

  const listQuery = useQuery({
    queryKey: jobKeys.list(apiQuery),
    queryFn: ({ signal }) => listJobs(apiQuery, signal),
    placeholderData: keepPreviousData,
  });

  const categoriesQuery = useQuery({
    queryKey: jobCategoryKeys.allOptions(),
    queryFn: ({ signal }) => listJobCategories({ page: 1, pageSize: 100 }, signal),
    staleTime: 30_000,
  });
  const categories = categoriesQuery.data?.items ?? [];
  const noCategories = categoriesQuery.isSuccess && categories.length === 0;
  const categoryOptions = [
    { value: "", label: "All categories" },
    ...categories.map((c) => ({ value: String(c.id), label: c.isActive ? c.name : `${c.name} (Inactive)` })),
  ];

  const items = listQuery.data?.items ?? [];
  const statusCounts = listQuery.data?.statusCounts ?? null;
  const pagination = listQuery.data?.pagination ?? { page: filters.page, pageSize: filters.pageSize, total: 0 };
  const hasFilters = hasJobFilters(filters);
  const totalForTab = (value) =>
    statusCounts ? (value ? statusCounts[value] ?? 0 : Object.values(statusCounts).reduce((a, b) => a + b, 0)) : null;

  const openCreate = () => {
    setEditingJob(null);
    setFormOpen(true);
  };
  const openEdit = (job) => {
    setEditingJob(job);
    setFormOpen(true);
  };

  const actionButtons = (job) => (
    <>
      <Button variant="outline" size="sm" aria-label={`Edit ${job.title}`} onClick={() => openEdit(job)}>
        <Pencil className="mr-1 size-3.5" aria-hidden="true" />
        Edit
      </Button>
      {(JOB_STATUS_ACTIONS[job.status] ?? []).map((action) => (
        <Button
          key={action.to}
          variant={action.to === "REJECTED" || action.to === "CLOSED" ? "outline" : "default"}
          size="sm"
          aria-label={`${action.label} ${job.title}`}
          onClick={() => setStatusTarget({ job, to: action.to })}
        >
          {action.label}
        </Button>
      ))}
    </>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Local Jobs"
        description="Post local jobs, approve jobs posted from the app, and manage every job's status."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link href="/dashboard/job-categories">
                <Tags className="mr-1.5 size-4" aria-hidden="true" />
                Job categories
              </Link>
            </Button>
            <Button onClick={openCreate}>
              <Plus className="mr-1.5 size-4" aria-hidden="true" />
              Post a Job
            </Button>
          </div>
        }
      />

      {noCategories && (
        <p role="status" className="rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200">
          There are no job categories yet. Jobs need a category,{" "}
          <Link href="/dashboard/job-categories" className="font-medium underline">
            add job categories first
          </Link>
          .
        </p>
      )}

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div role="tablist" aria-label="Job status" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
            {JOB_STATUS_TABS.map((tab) => {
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
                    <span
                      className={cn(
                        "rounded-full px-1.5 text-xs tabular-nums",
                        selected ? "bg-white/20" : "bg-muted text-foreground",
                        tab.value === "PENDING_APPROVAL" && count > 0 && !selected && "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200"
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
            <SearchInput
              value={filters.q}
              onSearch={(value) => update({ q: value })}
              placeholder="Title, company or description…"
              label="Search jobs"
              className="lg:w-64"
            />
            <SearchInput
              value={filters.city}
              onSearch={(value) => update({ city: value })}
              placeholder="City…"
              label="Filter by city"
              className="lg:w-40"
            />
            <NativeSelect label="Category" hideLabel value={filters.categoryId} onChange={(v) => update({ categoryId: v })} options={categoryOptions} className="lg:w-48" />
            <NativeSelect label="Job type" hideLabel value={filters.jobType} onChange={(v) => update({ jobType: v })} options={JOB_TYPE_OPTIONS} className="lg:w-40" />
            <NativeSelect label="Posted by" hideLabel value={filters.source} onChange={(v) => update({ source: v })} options={JOB_SOURCE_OPTIONS} className="lg:w-44" />
            <NativeSelect label="Sort" hideLabel value={filters.sort} onChange={(v) => update({ sort: v })} options={JOB_SORT_OPTIONS} className="lg:w-44" />
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={() => update(CLEARED_JOB_FILTERS)}>
                <FilterX className="mr-1.5 size-4" aria-hidden="true" />
                Clear filters
              </Button>
            )}
          </div>

          {listQuery.isLoading ? (
            <LoadingSkeleton rows={5} />
          ) : listQuery.isError ? (
            <ErrorState title="Could not load jobs" error={listQuery.error} onRetry={listQuery.refetch} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={BriefcaseBusiness}
              title={hasFilters || filters.status ? "No matching jobs" : "No jobs posted yet"}
              description={
                hasFilters || filters.status
                  ? "Try another status tab or clear your filters."
                  : "Post the first local job. Job seekers will see published jobs in the app."
              }
              action={
                hasFilters || filters.status ? (
                  <Button variant="outline" onClick={() => update({ ...CLEARED_JOB_FILTERS, status: "" })}>
                    Show all jobs
                  </Button>
                ) : (
                  <Button onClick={openCreate}>Post a Job</Button>
                )
              }
            />
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[1040px] text-left text-sm">
                  <caption className="sr-only">Local Jobs</caption>
                  <thead>
                    <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase">
                      <th scope="col" className="px-3 py-2.5 font-medium">Job</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Category</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Location</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Salary</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Applicants</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Apply by</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {items.map((job) => (
                      <tr key={job.publicId} className="align-middle transition-colors hover:bg-muted/40">
                        <td className="max-w-72 px-3 py-3">
                          <Link href={jobHref(job)} className="block truncate font-medium text-foreground hover:underline">
                            {job.title}
                          </Link>
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <span className="truncate">{job.companyName ?? "—"}</span>
                            <SourceBadge job={job} />
                          </div>
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">
                          {job.category?.name ?? "—"}
                          <div className="text-xs">{JOB_TYPE_LABELS[job.jobType] ?? job.jobType}</div>
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{formatJobLocation(job)}</td>
                        <td className="px-3 py-3 text-foreground">{formatSalary(job)}</td>
                        <td className="px-3 py-3">
                          <StatusBadge status={job.status} />
                        </td>
                        <td className="px-3 py-3 tabular-nums text-muted-foreground">{job.applicationCount}</td>
                        <td className="px-3 py-3 text-muted-foreground">{formatDate(job.applicationDeadline)}</td>
                        <td className="px-3 py-3">
                          <div className="flex justify-end gap-1.5">{actionButtons(job)}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul aria-label="Local Jobs" className="grid gap-3 md:hidden">
                {items.map((job) => (
                  <li key={job.publicId} className="rounded-lg border border-border p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link href={jobHref(job)} className="block font-medium text-foreground hover:underline">
                          {job.title}
                        </Link>
                        <p className="truncate text-xs text-muted-foreground">{job.companyName ?? "—"}</p>
                      </div>
                      <StatusBadge status={job.status} />
                    </div>
                    <div className="mt-3 grid gap-1 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <MapPin className="size-3.5" aria-hidden="true" />
                        {formatJobLocation(job)}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <Users className="size-3.5" aria-hidden="true" />
                        {job.applicationCount} applicants · {job.category?.name ?? "—"}
                      </span>
                      <span className="font-medium text-foreground">{formatSalary(job)}</span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">{actionButtons(job)}</div>
                  </li>
                ))}
              </ul>

              <Pagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                onPageChange={(nextPage) => update({ page: nextPage }, { resetPage: false })}
                onPageSizeChange={(nextSize) => update({ pageSize: nextSize, page: 1 })}
              />
            </>
          )}
        </CardContent>
      </Card>

      <JobFormDialog open={formOpen} onOpenChange={setFormOpen} job={editingJob} />
      <JobStatusDialogs statusTarget={statusTarget} onStatusClose={setStatusTarget} deleteTarget={null} onDeleteClose={() => {}} />
    </div>
  );
}
