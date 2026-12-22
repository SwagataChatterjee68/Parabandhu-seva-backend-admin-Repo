"use client";

import Link from "next/link";
import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Eye, FileCheck2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { NativeSelect } from "@/components/common/NativeSelect";
import { PageHeader } from "@/components/common/PageHeader";
import { Pagination } from "@/components/common/Pagination";
import { SearchInput } from "@/components/common/SearchInput";
import { StatusBadge } from "@/components/common/StatusBadge";
import { LISTING_STATUS_OPTIONS } from "@/constants/services";
import {
  decideServiceListing,
  listAllServiceListings,
  listServiceCategories,
  listServices,
  serviceCategoryKeys,
  serviceCatalogKeys,
  serviceListingKeys,
} from "@/lib/api/services";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { formatDateTime } from "@/features/services/service-filters";
import {
  LISTING_DECISION_DIALOGS,
  LISTING_SORT_OPTIONS,
  canApproveListing,
  canDeactivateListing,
  canRejectListing,
  formatPricingModel,
  formatProviderPrice,
  invalidateListingQueries,
  providerDisplayName,
} from "./listing-helpers";
import { CoverageConflictDialog } from "@/features/provider-coverage/CoverageConflictDialog";
import { parseRadiusConflict } from "@/features/provider-coverage/coverage-helpers";

const PAGE_SIZE = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ServiceListingsView() {
  const queryClient = useQueryClient();
  const { searchParams, update } = useUrlState();

  const q = searchParams.get("q") ?? "";
  const categoryId = searchParams.get("categoryId") ?? "";
  const servicePublicId = searchParams.get("servicePublicId") ?? "";
  const rawProviderPublicId = (searchParams.get("providerPublicId") ?? "").trim();
  const providerPublicId = UUID_RE.test(rawProviderPublicId) ? rawProviderPublicId : "";
  const status = searchParams.get("status") ?? "";
  const sort = searchParams.get("sort") || "updatedAt_desc";
  const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);

  const [providerDraft, setProviderDraft] = useState(null);
  const [providerError, setProviderError] = useState("");
  const providerInput = providerDraft ?? providerPublicId;

  const [dialog, setDialog] = useState(null); // { kind, listing }
  const [coverageConflict, setCoverageConflict] = useState(null); // { conflict, listing }: approval refused, radius above maximum

  const params = {
    page,
    pageSize: PAGE_SIZE,
    sort,
    ...(q ? { q } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(servicePublicId ? { servicePublicId } : {}),
    ...(providerPublicId ? { providerPublicId } : {}),
    ...(status ? { status } : {}),
  };

  const listingsQuery = useQuery({
    queryKey: serviceListingKeys.list(params),
    queryFn: ({ signal }) => listAllServiceListings(params, signal),
    placeholderData: keepPreviousData,
  });

  const categoriesQuery = useQuery({
    queryKey: serviceCategoryKeys.list({ pageSize: 50 }),
    queryFn: ({ signal }) => listServiceCategories({ pageSize: 50 }, signal),
    staleTime: 60_000,
  });

  const catalogQuery = useQuery({
    queryKey: serviceCatalogKeys.list({ pageSize: 50 }),
    queryFn: ({ signal }) => listServices({ pageSize: 50 }, signal),
    staleTime: 60_000,
  });

  const decisionMutation = useMutation({
    mutationFn: ({ listing, decision, note }) => decideServiceListing(listing.id, { decision, ...(note ? { note } : {}) }),
    onSuccess: async (_data, { decision }) => {
      await invalidateListingQueries(queryClient);
      toast.success(decision === "APPROVE" ? "Listing approved." : "Listing updated.");
      setDialog(null);
    },
    onError: async (err, { listing }) => {
      const conflict = parseRadiusConflict(err);
      if (conflict) setCoverageConflict({ conflict, listing });
      else toast.error(err?.message || "Could not update the listing.");
      await invalidateListingQueries(queryClient);
      setDialog(null);
    },
  });

  const data = listingsQuery.data;
  const items = data?.items ?? [];
  const pagination = data?.pagination ?? { page, pageSize: PAGE_SIZE, total: 0 };
  const categories = categoriesQuery.data?.items ?? [];
  const catalogServices = catalogQuery.data?.items ?? [];

  const providerNamesMap = new Map();
  for (const item of items) {
    const id = item?.provider?.userPublicId;
    if (id && !providerNamesMap.has(id)) {
      providerNamesMap.set(id, providerDisplayName(item));
    }
  }

  const updateFilter = (patch) => update({ ...patch, page: "1" });
  const hasFilters = Boolean(q || categoryId || servicePublicId || providerPublicId || status);

  const applyProviderFilter = (event) => {
    event.preventDefault();
    const trimmed = providerInput.trim();
    if (!trimmed) {
      setProviderError("");
      setProviderDraft(null);
      updateFilter({ providerPublicId: "" });
      return;
    }
    if (!UUID_RE.test(trimmed)) {
      setProviderError("Enter a valid provider public ID (UUID).");
      return;
    }
    setProviderError("");
    setProviderDraft(null);
    updateFilter({ providerPublicId: trimmed });
  };

  const clearProviderFilter = () => {
    setProviderError("");
    setProviderDraft(null);
    updateFilter({ providerPublicId: "" });
  };

  const renderActions = (listing) => (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <Button asChild size="sm" variant="outline">
        <Link href={`/dashboard/service-listings/${listing.id}`}>
          <Eye className="size-3.5" aria-hidden="true" />
          View
        </Link>
      </Button>
      {canApproveListing(listing) && (
        <Button size="sm" onClick={() => setDialog({ kind: "APPROVE", listing })}>
          <Check className="size-3.5" aria-hidden="true" />
          Approve
        </Button>
      )}
      {canRejectListing(listing) && (
        <Button size="sm" variant="destructive" onClick={() => setDialog({ kind: "REJECT", listing })}>
          <X className="size-3.5" aria-hidden="true" />
          Reject
        </Button>
      )}
      {canDeactivateListing(listing) && (
        <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "DEACTIVATE", listing })}>
          Deactivate
        </Button>
      )}
    </div>
  );

  const activeDialog = dialog ? LISTING_DECISION_DIALOGS[dialog.kind] : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Service Listings"
        description="Review and manage all provider-owned service offerings across the marketplace."
        actions={
          <Button asChild variant="outline">
            <Link href="/dashboard/service-listings/pending-approvals">
              Pending Approvals
              {typeof data?.counts?.pendingApproval === "number" && (
                <span className="ml-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                  {data.counts.pendingApproval}
                </span>
              )}
            </Link>
          </Button>
        }
      />

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-center gap-3">
            <SearchInput
              value={q}
              onChange={(value) => updateFilter({ q: value })}
              placeholder="Search provider or service..."
              aria-label="Search provider or service"
              className="w-full sm:w-64"
            />
            <NativeSelect
              label="Category"
              hideLabel
              value={categoryId}
              onChange={(value) => updateFilter({ categoryId: value })}
              options={[{ value: "", label: "All categories" }, ...categories.map((cat) => ({ value: String(cat.id), label: cat.name }))]}
              className="w-full sm:w-44"
            />
            <NativeSelect
              label="Catalog service"
              hideLabel
              value={servicePublicId}
              onChange={(value) => updateFilter({ servicePublicId: value })}
              options={[{ value: "", label: "All catalog services" }, ...catalogServices.map((svc) => ({ value: svc.publicId, label: svc.name }))]}
              className="w-full sm:w-48"
            />
            <form onSubmit={applyProviderFilter} className="flex w-full items-center gap-1.5 sm:w-auto">
              <Input
                value={providerInput}
                onChange={(e) => {
                  setProviderDraft(e.target.value);
                  if (providerError) setProviderError("");
                }}
                placeholder="Provider public ID (UUID)..."
                aria-label="Provider public ID"
                aria-invalid={Boolean(providerError)}
                className="w-full sm:w-64 font-mono text-xs"
              />
              <Button type="submit" variant="outline" size="sm" className="h-9 shrink-0">
                Apply
              </Button>
            </form>
            <NativeSelect
              label="Listing status"
              hideLabel
              value={status}
              onChange={(value) => updateFilter({ status: value })}
              options={LISTING_STATUS_OPTIONS}
              className="w-full sm:w-44"
            />
            <NativeSelect
              label="Sort listings"
              hideLabel
              value={sort}
              onChange={(value) => updateFilter({ sort: value })}
              options={LISTING_SORT_OPTIONS}
              className="w-full sm:w-44"
            />
            {hasFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setProviderError("");
                  setProviderDraft(null);
                  update({ q: "", categoryId: "", servicePublicId: "", providerPublicId: "", status: "", page: "1" });
                }}
              >
                Clear filters
              </Button>
            )}
          </div>

          {providerError && (
            <p role="alert" className="text-xs text-destructive">
              {providerError}
            </p>
          )}

          {providerPublicId && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs">
              <span className="text-muted-foreground">
                Showing listings for provider{" "}
                {providerNamesMap.has(providerPublicId) && (
                  <span className="font-medium text-foreground">{providerNamesMap.get(providerPublicId)} · </span>
                )}
                <span className="font-mono text-foreground">{providerPublicId}</span>
              </span>
              <div className="flex items-center gap-3">
                <Link href={`/dashboard/role-requests/${encodeURIComponent(providerPublicId)}/SERVICE_PROVIDER`} className="font-medium text-primary hover:underline">
                  Provider Coverage Overview
                </Link>
                <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={clearProviderFilter}>
                  Clear provider
                </Button>
              </div>
            </div>
          )}

          {listingsQuery.isPending ? (
            <LoadingSkeleton variant="table" rows={5} />
          ) : listingsQuery.isError ? (
            <ErrorState title="Could not load service listings" error={listingsQuery.error} onRetry={() => listingsQuery.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={FileCheck2}
              title={hasFilters ? "No listings match these filters" : "No provider listings yet"}
              description={hasFilters ? "Try clearing the search or filter selections." : "Provider listings appear here once providers submit offerings or are approved."}
            />
          ) : (
            <>
              <div className="hidden overflow-x-auto rounded-lg border md:block">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/40 text-left text-xs font-medium text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Provider Name</th>
                      <th className="px-4 py-3">Service Name</th>
                      <th className="px-4 py-3">Service Category</th>
                      <th className="px-4 py-3">Pricing Model</th>
                      <th className="px-4 py-3">Price / Rate</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Last Updated</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {items.map((listing) => (
                      <tr key={listing.id} className="hover:bg-muted/20">
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">{providerDisplayName(listing)}</div>
                          {listing.provider?.fullName && listing.provider?.displayName && listing.provider.fullName !== listing.provider.displayName && (
                            <div className="text-xs text-muted-foreground">{listing.provider.fullName}</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">{listing.catalog?.name || listing.title}</div>
                          {listing.title && listing.catalog?.name && listing.title !== listing.catalog.name && (
                            <div className="text-xs text-muted-foreground">{listing.title}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{listing.catalog?.category?.name || "—"}</td>
                        <td className="px-4 py-3">{formatPricingModel(listing.pricing?.pricingModel)}</td>
                        <td className="px-4 py-3 font-medium tabular-nums">{formatProviderPrice(listing)}</td>
                        <td className="px-4 py-3">
                          <StatusBadge status={listing.status} />
                        </td>
                        <td className="px-4 py-3 text-sm text-muted-foreground whitespace-nowrap">{formatDateTime(listing.updatedAt)}</td>
                        <td className="px-4 py-3 text-right">{renderActions(listing)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="space-y-3 md:hidden">
                {items.map((listing) => (
                  <li key={listing.id} className="rounded-lg border p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground truncate">{listing.catalog?.name || listing.title}</p>
                        <p className="text-sm text-muted-foreground truncate">{providerDisplayName(listing)}</p>
                      </div>
                      <StatusBadge status={listing.status} />
                    </div>
                    <dl className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <dt className="text-muted-foreground">Category</dt>
                        <dd className="font-medium">{listing.catalog?.category?.name || "—"}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Pricing</dt>
                        <dd className="font-medium">
                          {formatPricingModel(listing.pricing?.pricingModel)} · {formatProviderPrice(listing)}
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-muted-foreground">Last Updated</dt>
                        <dd>{formatDateTime(listing.updatedAt)}</dd>
                      </div>
                    </dl>
                    {renderActions(listing)}
                  </li>
                ))}
              </ul>

              <Pagination page={pagination.page} pageSize={pagination.pageSize} total={pagination.total} onPageChange={(next) => update({ page: String(next) })} />
            </>
          )}
        </CardContent>
      </Card>

      {coverageConflict && (
        <CoverageConflictDialog
          conflict={coverageConflict.conflict}
          userPublicId={coverageConflict.listing?.provider?.userPublicId}
          subject={`"${coverageConflict.listing?.title || coverageConflict.listing?.catalog?.name || "This listing"}"`}
          onClose={() => setCoverageConflict(null)}
        />
      )}

      {dialog && activeDialog && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDialog(null);
          }}
          title={activeDialog.title(dialog.listing)}
          description={activeDialog.description}
          confirmLabel={activeDialog.confirmLabel}
          variant={activeDialog.variant}
          note={activeDialog.note}
          pending={decisionMutation.isPending}
          onConfirm={(note) =>
            decisionMutation.mutate({
              listing: dialog.listing,
              decision: dialog.kind === "APPROVE" ? "APPROVE" : "REJECT",
              note,
            })
          }
        />
      )}
    </div>
  );
}

