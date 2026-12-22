"use client";

import { useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FilterX, FolderTree, Pencil, Plus, Power, Trash2 } from "lucide-react";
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
import {
  deleteServiceCategory,
  listServiceCategories,
  serviceCatalogKeys,
  serviceCategoryKeys,
  setServiceCategoryStatus,
} from "@/lib/api/services";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { CategoryFormDialog } from "./CategoryFormDialog";

const DEFAULT_PAGE_SIZE = 20;
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "true", label: "Active" },
  { value: "false", label: "Inactive" },
];

function readFilters(searchParams) {
  const page = Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(searchParams.get("pageSize") || String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE));
  const q = searchParams.get("q") || "";
  const isActive = searchParams.get("isActive") || "";
  return { q, isActive, page, pageSize };
}

function toApiQuery(filters) {
  const query = { page: filters.page, pageSize: filters.pageSize };
  if (filters.q.trim()) query.q = filters.q.trim();
  if (filters.isActive === "true" || filters.isActive === "false") query.isActive = filters.isActive;
  return query;
}

export function ServiceCategoriesView() {
  const { searchParams, update } = useUrlState();
  const filters = readFilters(searchParams);
  const apiQuery = toApiQuery(filters);
  const queryClient = useQueryClient();

  const [formOpen, setFormOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const listQuery = useQuery({
    queryKey: serviceCategoryKeys.list(apiQuery),
    queryFn: ({ signal }) => listServiceCategories(apiQuery, signal),
    placeholderData: keepPreviousData,
  });

  // Lookup map so parent category names render cleanly even across pages.
  const optionsQuery = useQuery({
    queryKey: serviceCategoryKeys.allOptions(),
    queryFn: ({ signal }) => listServiceCategories({ page: 1, pageSize: 100 }, signal),
    staleTime: 30_000,
  });

  const parentNameMap = useMemo(() => {
    const map = new Map();
    for (const item of optionsQuery.data?.items ?? []) {
      map.set(Number(item.id), item.name);
    }
    return map;
  }, [optionsQuery.data]);

  const statusMutation = useMutation({
    mutationFn: ({ id, isActive }) => setServiceCategoryStatus(id, isActive),
    onSuccess: async (data) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: serviceCategoryKeys.all }),
        queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all }),
      ]);
      const active = data?.category?.isActive;
      toast.success(active ? "Service category activated." : "Service category deactivated.");
      setStatusTarget(null);
    },
    onError: (err) => {
      toast.error(err?.message || "Could not update category status.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => deleteServiceCategory(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: serviceCategoryKeys.all });
      toast.success("Service category deleted.");
      setDeleteTarget(null);
    },
    onError: (err) => {
      if (err?.code === "CATEGORY_IN_USE") {
        toast.error("This category is still being used and cannot be deleted. Deactivate it instead.");
      } else {
        toast.error(err?.message || "Could not delete service category.");
      }
      setDeleteTarget(null);
    },
  });

  const items = listQuery.data?.items ?? [];
  const pagination = listQuery.data?.pagination ?? { page: filters.page, pageSize: filters.pageSize, total: 0 };
  const hasFilters = Boolean(filters.q.trim() || filters.isActive);

  const openCreate = () => {
    setEditingCategory(null);
    setFormOpen(true);
  };

  const openEdit = (category) => {
    setEditingCategory(category);
    setFormOpen(true);
  };

  const renderParent = (parentId) => {
    if (parentId === null || parentId === undefined) return "—";
    return parentNameMap.get(Number(parentId)) || `#${parentId}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Service Categories"
        description="Manage SERVICE categories for the Admin Service Catalog."
        actions={
          <Button onClick={openCreate}>
            <Plus className="mr-1.5 size-4" aria-hidden="true" />
            New Category
          </Button>
        }
      />

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <SearchInput
              value={filters.q}
              onSearch={(value) => update({ q: value })}
              placeholder="Search by category name…"
              label="Search categories"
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
              <Button variant="ghost" size="sm" onClick={() => update({ q: "", isActive: "" })}>
                <FilterX className="mr-1.5 size-4" aria-hidden="true" />
                Clear filters
              </Button>
            )}
          </div>

          {listQuery.isLoading ? (
            <LoadingSkeleton rows={5} />
          ) : listQuery.isError ? (
            <ErrorState title="Could not load service categories" error={listQuery.error} onRetry={listQuery.refetch} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={FolderTree}
              title={hasFilters ? "No matching service categories" : "No service categories yet"}
              description={
                hasFilters
                  ? "Try clearing your search or status filter."
                  : "Create your first SERVICE category to organize the Service Catalog."
              }
              action={
                hasFilters ? (
                  <Button variant="outline" onClick={() => update({ q: "", isActive: "" })}>
                    Clear filters
                  </Button>
                ) : (
                  <Button onClick={openCreate}>New Category</Button>
                )
              }
            />
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[780px] text-left text-sm">
                  <caption className="sr-only">Service Categories</caption>
                  <thead>
                    <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase">
                      <th scope="col" className="px-3 py-2.5 font-medium">Name</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Slug</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Parent</th>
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
                          {cat.description && (
                            <p className="max-w-xs truncate text-xs text-muted-foreground">{cat.description}</p>
                          )}
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-muted-foreground">{cat.slug}</td>
                        <td className="px-3 py-3 text-muted-foreground">{renderParent(cat.parentId)}</td>
                        <td className="px-3 py-3 text-muted-foreground">{cat.sortOrder}</td>
                        <td className="px-3 py-3">
                          <StatusBadge status={cat.isActive ? "ACTIVE" : "INACTIVE"} />
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex justify-end gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Edit ${cat.name}`}
                              onClick={() => openEdit(cat)}
                            >
                              <Pencil className="mr-1 size-3.5" aria-hidden="true" />
                              Edit
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`${cat.isActive ? "Deactivate" : "Activate"} ${cat.name}`}
                              onClick={() => setStatusTarget(cat)}
                            >
                              <Power className="mr-1 size-3.5" aria-hidden="true" />
                              {cat.isActive ? "Deactivate" : "Activate"}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Delete ${cat.name}`}
                              onClick={() => setDeleteTarget(cat)}
                            >
                              <Trash2 className="mr-1 size-3.5 text-destructive" aria-hidden="true" />
                              Delete
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards */}
              <ul aria-label="Service Categories" className="grid gap-3 md:hidden">
                {items.map((cat) => (
                  <li key={cat.id} className="rounded-lg border border-border p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{cat.name}</p>
                        <p className="font-mono text-xs text-muted-foreground">{cat.slug}</p>
                      </div>
                      <StatusBadge status={cat.isActive ? "ACTIVE" : "INACTIVE"} />
                    </div>
                    {cat.description && <p className="mt-2 text-xs text-muted-foreground">{cat.description}</p>}
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <dt className="text-muted-foreground">Parent</dt>
                        <dd className="font-medium text-foreground">{renderParent(cat.parentId)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Sort order</dt>
                        <dd className="font-medium text-foreground">{cat.sortOrder}</dd>
                      </div>
                    </dl>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button variant="outline" size="sm" onClick={() => openEdit(cat)}>
                        Edit
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setStatusTarget(cat)}>
                        {cat.isActive ? "Deactivate" : "Activate"}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setDeleteTarget(cat)}>
                        Delete
                      </Button>
                    </div>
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

      <CategoryFormDialog open={formOpen} onOpenChange={setFormOpen} category={editingCategory} />

      <ConfirmDialog
        open={Boolean(statusTarget)}
        onOpenChange={(open) => (!open ? setStatusTarget(null) : undefined)}
        title={statusTarget?.isActive ? `Deactivate "${statusTarget?.name}"?` : `Activate "${statusTarget?.name}"?`}
        description={
          statusTarget?.isActive
            ? "Deactivating this category will automatically unpublish published services belonging to this category."
            : "Activating this category allows services under it to be published."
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
        description="This permanently deletes the category only if no services or child categories reference it."
        confirmLabel="Delete category"
        variant="destructive"
        pending={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate(deleteTarget.id)}
      />
    </div>
  );
}

