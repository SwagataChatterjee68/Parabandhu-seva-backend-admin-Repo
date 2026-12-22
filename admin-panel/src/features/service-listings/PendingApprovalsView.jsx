"use client";

import Link from "next/link";
import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Clock3, Eye, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { Pagination } from "@/components/common/Pagination";
import { SearchInput } from "@/components/common/SearchInput";
import { decideServiceListing, listAllServiceListings, serviceListingKeys } from "@/lib/api/services";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { formatDateTime } from "@/features/services/service-filters";
import {
  LISTING_DECISION_DIALOGS,
  canApproveListing,
  canRejectListing,
  formatCatalogDefaultPrice,
  formatPricingModel,
  formatProviderPrice,
  invalidateListingQueries,
  listingIneligibilityReasons,
  providerDisplayName,
} from "./listing-helpers";
import { CoverageConflictDialog } from "@/features/provider-coverage/CoverageConflictDialog";
import { parseRadiusConflict } from "@/features/provider-coverage/coverage-helpers";

const PAGE_SIZE = 20;

export function PendingApprovalsView() {
  const queryClient = useQueryClient();
  const { searchParams, update } = useUrlState();
  const q = searchParams.get("q") ?? "";
  const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);
  const [dialog, setDialog] = useState(null); // { kind, listing }
  const [coverageConflict, setCoverageConflict] = useState(null); // { conflict, listing }: approval refused, radius above maximum

  const params = {
    status: "PENDING_APPROVAL",
    sort: "updatedAt_desc",
    page,
    pageSize: PAGE_SIZE,
    ...(q ? { q } : {}),
  };

  const pendingQuery = useQuery({
    queryKey: serviceListingKeys.list(params),
    queryFn: ({ signal }) => listAllServiceListings(params, signal),
    placeholderData: keepPreviousData,
  });

  const decisionMutation = useMutation({
    mutationFn: ({ listing, decision, note }) => decideServiceListing(listing.id, { decision, ...(note ? { note } : {}) }),
    onSuccess: async (_data, { decision }) => {
      await invalidateListingQueries(queryClient);
      toast.success(decision === "APPROVE" ? "Listing approved." : "Listing rejected.");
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

  const data = pendingQuery.data;
  const items = data?.items ?? [];
  const pagination = data?.pagination ?? { page, pageSize: PAGE_SIZE, total: 0 };

  const renderActions = (listing) => {
    const eligible = canApproveListing(listing);
    const reasons = listingIneligibilityReasons(listing);
    return (
      <div className="flex flex-col items-end gap-1">
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <Button asChild size="sm" variant="outline">
            <Link href={`/dashboard/service-listings/${listing.id}`}>
              <Eye className="size-3.5" aria-hidden="true" />
              View
            </Link>
          </Button>
          {eligible && (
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
        </div>
        {!eligible && reasons.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{reasons[0]}</p>}
      </div>
    );
  };

  const activeDialog = dialog ? LISTING_DECISION_DIALOGS[dialog.kind] : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pending Approvals"
        description="Provider service listings awaiting Admin review before going live on the marketplace."
        actions={
          <Button asChild variant="outline">
            <Link href="/dashboard/service-listings">All Service Listings</Link>
          </Button>
        }
      />

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-center gap-3">
            <SearchInput
              value={q}
              onChange={(value) => update({ q: value, page: "1" })}
              placeholder="Search provider or service..."
              aria-label="Search pending listings"
              className="w-full sm:w-72"
            />
          </div>

          {pendingQuery.isPending ? (
            <LoadingSkeleton variant="table" rows={5} />
          ) : pendingQuery.isError ? (
            <ErrorState title="Could not load pending approvals" error={pendingQuery.error} onRetry={() => pendingQuery.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Clock3}
              title={q ? "No pending listings match this search" : "No listings awaiting approval"}
              description={q ? "Try clearing the search query." : "All submitted provider service listings have been reviewed."}
            />
          ) : (
            <>
              <div className="hidden overflow-x-auto rounded-lg border md:block">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/40 text-left text-xs font-medium text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Provider Name</th>
                      <th className="px-4 py-3">Service Name</th>
                      <th className="px-4 py-3">Provider Pricing</th>
                      <th className="px-4 py-3">Submitted / Updated</th>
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
                          <div className="text-xs text-muted-foreground">{listing.catalog?.category?.name || "—"}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium tabular-nums">
                            {formatPricingModel(listing.pricing?.pricingModel)} · {formatProviderPrice(listing)}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            Catalog default: {formatPricingModel(listing.catalog?.defaultPricing?.pricingType)} ({formatCatalogDefaultPrice(listing)})
                          </div>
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
                    <div>
                      <p className="font-medium text-foreground">{listing.catalog?.name || listing.title}</p>
                      <p className="text-sm text-muted-foreground">{providerDisplayName(listing)}</p>
                    </div>
                    <dl className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <dt className="text-muted-foreground">Provider Pricing</dt>
                        <dd className="font-medium">
                          {formatPricingModel(listing.pricing?.pricingModel)} · {formatProviderPrice(listing)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Submitted / Updated</dt>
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

