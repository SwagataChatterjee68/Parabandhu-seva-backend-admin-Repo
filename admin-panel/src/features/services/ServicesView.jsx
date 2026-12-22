"use client";

import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Eye, FilterX, Globe, ImageIcon, Layers, Pencil, Plus, Power } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
import { PRICING_LABELS, SERVICE_SORT_OPTIONS } from "@/constants/services";
import {
  listServiceCategories,
  listServices,
  serviceCatalogKeys,
  serviceCategoryKeys,
  setServicePublished,
  setServiceStatus,
} from "@/lib/api/services";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { ServiceFormDialog } from "./ServiceFormDialog";
import {
  formatDateTime,
  formatServicePrice,
  hasServiceFilters,
  readServiceFilters,
  toServiceListQuery,
} from "./service-filters";

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
];

// Existing Service Detail route (src/app/dashboard/services/[publicId]/page.jsx).
const serviceDetailHref = (publicId) => `/dashboard/services/${encodeURIComponent(publicId)}`;

const PUBLISH_OPTIONS = [
  { value: "", label: "All publication" },
  { value: "true", label: "Published" },
  { value: "false", label: "Unpublished" },
];

function ServiceThumb({ imageUrl, name }) {
  const [failedUrl, setFailedUrl] = useState("");
  const valid = Boolean(imageUrl && imageUrl !== failedUrl);
  if (valid) {
    return (
      <img
        src={imageUrl}
        alt={name}
        className="size-10 shrink-0 rounded-md object-cover"
        onError={() => setFailedUrl(imageUrl)}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
    >
      <ImageIcon className="size-4" />
    </span>
  );
}

export function ServicesView() {
  const { searchParams, update } = useUrlState();
  const filters = readServiceFilters(searchParams);
  const apiQuery = toServiceListQuery(filters);
  const queryClient = useQueryClient();

  const [formOpen, setFormOpen] = useState(false);
  const [editingService, setEditingService] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [publishTarget, setPublishTarget] = useState(null);

  const listQuery = useQuery({
    queryKey: serviceCatalogKeys.list(apiQuery),
    queryFn: ({ signal }) => listServices(apiQuery, signal),
    placeholderData: keepPreviousData,
  });

  const categoriesQuery = useQuery({
    queryKey: serviceCategoryKeys.allOptions(),
    queryFn: ({ signal }) => listServiceCategories({ page: 1, pageSize: 100 }, signal),
    staleTime: 30_000,
  });

  const categoryFilterOptions = [
    { value: "", label: "All categories" },
    ...(categoriesQuery.data?.items ?? []).map((cat) => ({
      value: String(cat.id),
      label: cat.isActive ? cat.name : `${cat.name} (Inactive)`,
    })),
  ];

  const statusMutation = useMutation({
    mutationFn: ({ publicId, status }) => setServiceStatus(publicId, status),
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all });
      toast.success(data?.service?.status === "ACTIVE" ? "Service activated." : "Service deactivated.");
      setStatusTarget(null);
    },
    onError: (err) => {
      toast.error(err?.message || "Could not update service status.");
    },
  });

  const publishMutation = useMutation({
    mutationFn: ({ publicId, isPublished }) => setServicePublished(publicId, isPublished),
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all });
      toast.success(data?.service?.isPublished ? "Service published." : "Service unpublished.");
      setPublishTarget(null);
    },
    onError: (err) => {
      toast.error(err?.message || "Could not update publication status.");
      setPublishTarget(null);
    },
  });

  const items = listQuery.data?.items ?? [];
  const pagination = listQuery.data?.pagination ?? { page: filters.page, pageSize: filters.pageSize, total: 0 };
  const hasFilters = hasServiceFilters(filters);

  const openCreate = () => {
    setEditingService(null);
    setFormOpen(true);
  };

  const openEdit = (svc) => {
    setEditingService(svc);
    setFormOpen(true);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Services"
        description="Manage services under their respective service categories."
        actions={
          <Button onClick={openCreate}>
            <Plus className="mr-1.5 size-4" aria-hidden="true" />
            New Service
          </Button>
        }
      />

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="grid gap-3 md:grid-cols-2 lg:flex lg:flex-wrap lg:items-center">
            <SearchInput
              value={filters.q}
              onSearch={(value) => update({ q: value })}
              placeholder="Search services…"
              label="Search services"
              className="lg:w-64"
            />
            <NativeSelect
              label="Category"
              hideLabel
              value={filters.categoryId}
              onChange={(value) => update({ categoryId: value })}
              options={categoryFilterOptions}
              className="lg:w-48"
            />
            <NativeSelect
              label="Status"
              hideLabel
              value={filters.status}
              onChange={(value) => update({ status: value })}
              options={STATUS_OPTIONS}
              className="lg:w-36"
            />
            <NativeSelect
              label="Publication"
              hideLabel
              value={filters.isPublished}
              onChange={(value) => update({ isPublished: value })}
              options={PUBLISH_OPTIONS}
              className="lg:w-40"
            />
            <NativeSelect
              label="Sort"
              hideLabel
              value={filters.sort}
              onChange={(value) => update({ sort: value })}
              options={SERVICE_SORT_OPTIONS}
              className="lg:w-40"
            />
            {hasFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => update({ q: "", categoryId: "", status: "", isPublished: "" })}
              >
                <FilterX className="mr-1.5 size-4" aria-hidden="true" />
                Clear filters
              </Button>
            )}
          </div>

          {listQuery.isLoading ? (
            <LoadingSkeleton rows={5} />
          ) : listQuery.isError ? (
            <ErrorState title="Could not load services" error={listQuery.error} onRetry={listQuery.refetch} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Layers}
              title={hasFilters ? "No matching services" : "No services in catalog yet"}
              description={
                hasFilters
                  ? "Try clearing your search or filters."
                  : "Create your first catalog service under an active SERVICE category."
              }
              action={
                hasFilters ? (
                  <Button variant="outline" onClick={() => update({ q: "", categoryId: "", status: "", isPublished: "" })}>
                    Clear filters
                  </Button>
                ) : (
                  <Button onClick={openCreate}>New Service</Button>
                )
              }
            />
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[920px] text-left text-sm">
                  <caption className="sr-only">Services</caption>
                  <thead>
                    <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase">
                      <th scope="col" className="px-3 py-2.5 font-medium">Service</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Category</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Pricing</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Publication</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Created</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {items.map((svc) => (
                      <tr key={svc.publicId} className="align-middle transition-colors hover:bg-muted/40">
                        <td className="px-3 py-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <ServiceThumb imageUrl={svc.imageUrl} name={svc.name} />
                            <div className="min-w-0">
                              <Link
                                href={serviceDetailHref(svc.publicId)}
                                className="block truncate font-medium text-foreground hover:underline"
                              >
                                {svc.name}
                              </Link>
                              <p className="truncate font-mono text-xs text-muted-foreground">{svc.slug}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{svc.category?.name ?? `#${svc.categoryId}`}</td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-foreground">
                            {formatServicePrice(svc.price, svc.currency, svc.pricingType)}
                          </div>
                          <div className="text-xs text-muted-foreground">{PRICING_LABELS[svc.pricingType] ?? svc.pricingType}</div>
                        </td>
                        <td className="px-3 py-3">
                          <StatusBadge status={svc.status} />
                        </td>
                        <td className="px-3 py-3">
                          {svc.isPublished ? (
                            <StatusBadge status="PUBLISHED" label="Published" />
                          ) : (
                            <Badge variant="secondary">Unpublished</Badge>
                          )}
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{formatDateTime(svc.createdAt)}</td>
                        <td className="px-3 py-3">
                          <div className="flex justify-end gap-1.5">
                            <Button asChild variant="secondary" size="sm">
                              <Link
                                href={serviceDetailHref(svc.publicId)}
                                aria-label={`View ${svc.name}`}
                                title="View service details and provider listings"
                              >
                                <Eye className="mr-1 size-3.5" aria-hidden="true" />
                                View
                              </Link>
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`Edit ${svc.name}`}
                              onClick={() => openEdit(svc)}
                            >
                              <Pencil className="mr-1 size-3.5" aria-hidden="true" />
                              Edit
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`${svc.isPublished ? "Unpublish" : "Publish"} ${svc.name}`}
                              onClick={() => setPublishTarget(svc)}
                            >
                              <Globe className="mr-1 size-3.5" aria-hidden="true" />
                              {svc.isPublished ? "Unpublish" : "Publish"}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              aria-label={`${svc.status === "ACTIVE" ? "Deactivate" : "Activate"} ${svc.name}`}
                              onClick={() => setStatusTarget(svc)}
                            >
                              <Power className="mr-1 size-3.5" aria-hidden="true" />
                              {svc.status === "ACTIVE" ? "Deactivate" : "Activate"}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards */}
              <ul aria-label="Services" className="grid gap-3 md:hidden">
                {items.map((svc) => (
                  <li key={svc.publicId} className="rounded-lg border border-border p-4">
                    <div className="flex items-start gap-3">
                      <ServiceThumb imageUrl={svc.imageUrl} name={svc.name} />
                      <div className="min-w-0 flex-1">
                        <Link
                          href={serviceDetailHref(svc.publicId)}
                          className="block truncate font-medium text-foreground hover:underline"
                        >
                          {svc.name}
                        </Link>
                        <p className="truncate font-mono text-xs text-muted-foreground">{svc.slug}</p>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <StatusBadge status={svc.status} />
                      {svc.isPublished ? (
                        <StatusBadge status="PUBLISHED" label="Published" />
                      ) : (
                        <Badge variant="secondary">Unpublished</Badge>
                      )}
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <dt className="text-muted-foreground">Category</dt>
                        <dd className="font-medium text-foreground">{svc.category?.name ?? `#${svc.categoryId}`}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Pricing</dt>
                        <dd className="font-medium text-foreground">
                          {formatServicePrice(svc.price, svc.currency, svc.pricingType)}
                        </dd>
                      </div>
                    </dl>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button asChild variant="secondary" size="sm">
                        <Link href={serviceDetailHref(svc.publicId)} aria-label={`View ${svc.name}`}>
                          <Eye className="mr-1 size-3.5" aria-hidden="true" />
                          View
                        </Link>
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => openEdit(svc)}>
                        Edit
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setPublishTarget(svc)}>
                        {svc.isPublished ? "Unpublish" : "Publish"}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setStatusTarget(svc)}>
                        {svc.status === "ACTIVE" ? "Deactivate" : "Activate"}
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

      <ServiceFormDialog open={formOpen} onOpenChange={setFormOpen} service={editingService} />

      <ConfirmDialog
        open={Boolean(statusTarget)}
        onOpenChange={(open) => (!open ? setStatusTarget(null) : undefined)}
        title={statusTarget?.status === "ACTIVE" ? `Deactivate "${statusTarget?.name}"?` : `Activate "${statusTarget?.name}"?`}
        description={
          statusTarget?.status === "ACTIVE"
            ? "Deactivating this service will also unpublish it if it is currently published."
            : "Activating this service allows it to be published."
        }
        confirmLabel={statusTarget?.status === "ACTIVE" ? "Deactivate" : "Activate"}
        variant={statusTarget?.status === "ACTIVE" ? "destructive" : "default"}
        pending={statusMutation.isPending}
        onConfirm={() =>
          statusMutation.mutate({
            publicId: statusTarget.publicId,
            status: statusTarget.status === "ACTIVE" ? "INACTIVE" : "ACTIVE",
          })
        }
      />

      <ConfirmDialog
        open={Boolean(publishTarget)}
        onOpenChange={(open) => (!open ? setPublishTarget(null) : undefined)}
        title={publishTarget?.isPublished ? `Unpublish "${publishTarget?.name}"?` : `Publish "${publishTarget?.name}"?`}
        description={
          publishTarget?.isPublished
            ? "This service will no longer be marked as published."
            : "Publishing requires the service and its category to be active."
        }
        confirmLabel={publishTarget?.isPublished ? "Unpublish" : "Publish"}
        variant="default"
        pending={publishMutation.isPending}
        onConfirm={() =>
          publishMutation.mutate({
            publicId: publishTarget.publicId,
            isPublished: !publishTarget.isPublished,
          })
        }
      />
    </div>
  );
}

