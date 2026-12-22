"use client";

import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FilterX, ListPlus, Pencil, Plus, Power, Tags, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { NativeSelect } from "@/components/common/NativeSelect";
import { PageHeader } from "@/components/common/PageHeader";
import { Pagination } from "@/components/common/Pagination";
import { SearchInput } from "@/components/common/SearchInput";
import { StatusBadge } from "@/components/common/StatusBadge";
import { JOB_CATEGORY_ICON_LABELS } from "@/constants/jobs";
import {
  createDefaultJobCategories,
  deleteJobCategory,
  jobCategoryKeys,
  jobKeys,
  listJobCategories,
  setJobCategoryStatus,
} from "@/lib/api/jobs";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { JobCategoryFormDialog } from "./JobCategoryFormDialog";

const DEFAULT_PAGE_SIZE = 20;
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "true", label: "Active" },
  { value: "false", label: "Inactive" },
];

function readFilters(searchParams) {
  const page = Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(searchParams.get("pageSize") || String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE));
  const isActive = searchParams.get("isActive") || "";
  return { q: searchParams.get("q") || "", isActive: ["true", "false"].includes(isActive) ? isActive : "", page, pageSize };
}

function toApiQuery(filters) {
  const query = { page: filters.page, pageSize: filters.pageSize };
  if (filters.q.trim()) query.q = filters.q.trim();
  if (filters.isActive) query.isActive = filters.isActive;
  return query;
}

const jobsHref = (cat) => `/dashboard/jobs?categoryId=${encodeURIComponent(cat.id)}`;
const jobCountLabel = (n) => `${n} ${n === 1 ? "job" : "jobs"}`;

export function JobCategoriesView() {
  const { searchParams, update } = useUrlState();
  const filters = readFilters(searchParams);
  const apiQuery = toApiQuery(filters);
  const queryClient = useQueryClient();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [defaultsOpen, setDefaultsOpen] = useState(false);

  const listQuery = useQuery({
    queryKey: jobCategoryKeys.list(apiQuery),
    queryFn: ({ signal }) => listJobCategories(apiQuery, signal),
    placeholderData: keepPreviousData,
  });

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: jobCategoryKeys.all }),
      queryClient.invalidateQueries({ queryKey: jobKeys.all }),
    ]);

  const statusMutation = useMutation({
    mutationFn: ({ id, isActive }) => setJobCategoryStatus(id, isActive),
    onSuccess: async (data) => {
      await refresh();
      toast.success(data?.category?.isActive ? "Job category activated." : "Job category deactivated.");
      setStatusTarget(null);
    },
    onError: (err) => {
      toast.error(err?.message || "Could not update category status.");
      setStatusTarget(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => deleteJobCategory(id),
    onSuccess: async () => {
      await refresh();
      toast.success("Job category deleted.");
      setDeleteTarget(null);
    },
    onError: (err) => {
      toast.error(
        err?.code === "CATEGORY_IN_USE"
          ? "This category has jobs and cannot be deleted. Deactivate it instead."
          : err?.message || "Could not delete job category."
      );
      setDeleteTarget(null);
    },
  });

  const defaultsMutation = useMutation({
    mutationFn: createDefaultJobCategories,
    onSuccess: async (data) => {
      await refresh();
      toast.success(
        data?.added
          ? `${data.added} common job ${data.added === 1 ? "category" : "categories"} added.`
          : "All common job categories already exist."
      );
      setDefaultsOpen(false);
    },
    onError: (err) => {
      toast.error(err?.message || "Could not add the common job categories.");
      setDefaultsOpen(false);
    },
  });

  const items = listQuery.data?.items ?? [];
  const pagination = listQuery.data?.pagination ?? { page: filters.page, pageSize: filters.pageSize, total: 0 };
  const hasFilters = Boolean(filters.q.trim() || filters.isActive);
  const clearFilters = () => update({ q: "", isActive: "" });

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (cat) => {
    setEditing(cat);
    setFormOpen(true);
  };

  const rowActions = (cat, compact = false) => (
    <>
      <Button variant="outline" size="sm" aria-label={`Edit ${cat.name}`} onClick={() => openEdit(cat)}>
        {!compact && <Pencil className="mr-1 size-3.5" aria-hidden="true" />}
        Edit
      </Button>
      <Button
        variant="outline"
        size="sm"
        aria-label={`${cat.isActive ? "Deactivate" : "Activate"} ${cat.name}`}
        onClick={() => setStatusTarget(cat)}
      >
        {!compact && <Power className="mr-1 size-3.5" aria-hidden="true" />}
        {cat.isActive ? "Deactivate" : "Activate"}
      </Button>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Delete ${cat.name}`}
        disabled={cat.jobCount > 0}
        title={cat.jobCount > 0 ? "Categories with jobs cannot be deleted. Deactivate instead." : undefined}
        onClick={() => setDeleteTarget(cat)}
      >
        {!compact && <Trash2 className="mr-1 size-3.5 text-destructive" aria-hidden="true" />}
        Delete
      </Button>
    </>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Job Categories"
        description="Group local jobs by kind of work. Job seekers browse jobs by these categories."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setDefaultsOpen(true)}>
              <ListPlus className="mr-1.5 size-4" aria-hidden="true" />
              Add common categories
            </Button>
            <Button onClick={openCreate}>
              <Plus className="mr-1.5 size-4" aria-hidden="true" />
              New Category
            </Button>
          </div>
        }
      />

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <SearchInput
              value={filters.q}
              onSearch={(value) => update({ q: value })}
              placeholder="Search by category name…"
              label="Search job categories"
              className="sm:max-w-xs"
            />
            <NativeSelect
              label="Filter by status"
              hideLabel
              value={filters.isActive}
              onChange={(value) => update({ isActive: value })}
              options={STATUS_OPTIONS}
              className="sm:w-44"
            />
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={clearFilters}>
                <FilterX className="mr-1.5 size-4" aria-hidden="true" />
                Clear filters
              </Button>
            )}
          </div>

          {listQuery.isLoading ? (
            <LoadingSkeleton rows={5} />
          ) : listQuery.isError ? (
            <ErrorState title="Could not load job categories" error={listQuery.error} onRetry={listQuery.refetch} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Tags}
              title={hasFilters ? "No matching job categories" : "No job categories yet"}
              description={
                hasFilters
                  ? "Try clearing your search or status filter."
                  : "Add the common local job categories in one click, or create your own."
              }
              action={
                hasFilters ? (
                  <Button variant="outline" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : (
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button onClick={() => setDefaultsOpen(true)}>Add common categories</Button>
                    <Button variant="outline" onClick={openCreate}>
                      New Category
                    </Button>
                  </div>
                )
              }
            />
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <caption className="sr-only">Job Categories</caption>
                  <thead>
                    <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase">
                      <th scope="col" className="px-3 py-2.5 font-medium">Name</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Slug</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">App icon</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Jobs</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Sort order</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {items.map((cat) => (
                      <tr key={cat.id} className="align-middle transition-colors hover:bg-muted/40">
                        <td className="px-3 py-3">
                          <div className="font-medium text-foreground">{cat.name}</div>
                          {cat.description && <p className="max-w-xs truncate text-xs text-muted-foreground">{cat.description}</p>}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-muted-foreground">{cat.slug}</td>
                        <td className="px-3 py-3 text-xs text-muted-foreground">{cat.icon ? JOB_CATEGORY_ICON_LABELS[cat.icon] ?? cat.icon : "—"}</td>
                        <td className="px-3 py-3">
                          {cat.jobCount > 0 ? (
                            <Link href={jobsHref(cat)} className="font-medium text-brand-green hover:underline">
                              {jobCountLabel(cat.jobCount)}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">0 jobs</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{cat.sortOrder}</td>
                        <td className="px-3 py-3">
                          <StatusBadge status={cat.isActive ? "ACTIVE" : "INACTIVE"} />
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex justify-end gap-1.5">{rowActions(cat)}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul aria-label="Job Categories" className="grid gap-3 md:hidden">
                {items.map((cat) => (
                  <li key={cat.id} className="rounded-lg border border-border p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{cat.name}</p>
                        <p className="font-mono text-xs text-muted-foreground">{cat.slug}</p>
                      </div>
                      <StatusBadge status={cat.isActive ? "ACTIVE" : "INACTIVE"} />
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">{jobCountLabel(cat.jobCount ?? 0)}</p>
                    <div className="mt-3 flex flex-wrap gap-2">{rowActions(cat, true)}</div>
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

      <JobCategoryFormDialog open={formOpen} onOpenChange={setFormOpen} category={editing} />

      <ConfirmDialog
        open={defaultsOpen}
        onOpenChange={setDefaultsOpen}
        title="Add common job categories?"
        description="Adds the app's 8 home-screen categories (Reception / Office, Sales / Retail, Teaching / Tuition, Technical Work, Healthcare Jobs, Skilled Work, IT / Computer Jobs, Other Jobs) and 20 everyday local job categories such as Driver, Cook and Electrician, each with an app icon. Categories you already have are skipped."
        confirmLabel="Add categories"
        pending={defaultsMutation.isPending}
        onConfirm={() => defaultsMutation.mutate()}
      />

      <ConfirmDialog
        open={Boolean(statusTarget)}
        onOpenChange={(open) => (!open ? setStatusTarget(null) : undefined)}
        title={statusTarget?.isActive ? `Deactivate "${statusTarget?.name}"?` : `Activate "${statusTarget?.name}"?`}
        description={
          statusTarget?.isActive
            ? "New jobs cannot use an inactive category, and its jobs cannot be published until it is active again. Jobs that are already published stay published."
            : "Jobs can use this category again."
        }
        confirmLabel={statusTarget?.isActive ? "Deactivate" : "Activate"}
        variant={statusTarget?.isActive ? "destructive" : "default"}
        pending={statusMutation.isPending}
        onConfirm={() => statusMutation.mutate({ id: statusTarget.id, isActive: !statusTarget.isActive })}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => (!open ? setDeleteTarget(null) : undefined)}
        title={`Delete "${deleteTarget?.name}"?`}
        description="This permanently deletes the category. Only categories without jobs can be deleted."
        confirmLabel="Delete category"
        variant="destructive"
        pending={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate(deleteTarget.id)}
      />
    </div>
  );
}
