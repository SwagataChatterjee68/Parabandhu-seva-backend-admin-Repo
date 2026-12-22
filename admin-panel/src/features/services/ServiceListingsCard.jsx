"use client";

import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Check, Store, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { NativeSelect } from "@/components/common/NativeSelect";
import { Pagination } from "@/components/common/Pagination";
import { StatusBadge } from "@/components/common/StatusBadge";
import { LISTING_STATUS_OPTIONS, LISTING_UNAVAILABLE_REASONS, PRICING_LABELS } from "@/constants/services";
import { decideServiceListing, listServiceListings, serviceCatalogKeys, serviceListingKeys } from "@/lib/api/services";
import { formatDateTime, formatServicePrice } from "./service-filters";
import { CoverageConflictDialog } from "@/features/provider-coverage/CoverageConflictDialog";
import { parseRadiusConflict } from "@/features/provider-coverage/coverage-helpers";

const PAGE_SIZE = 20;
const MAX_NOTE_LENGTH = 500;

/** Why a listing is not live on the marketplace, or cannot be approved. */
export function listingFlags(listing, service) {
  const flags = [];
  if (listing.status === "PENDING_APPROVAL") flags.push("Awaiting approval");
  else if (listing.status !== "PUBLISHED") flags.push("Not live");
  if (listing.provider && listing.provider.verificationStatus !== "APPROVED") flags.push("Provider not approved");
  if (service && !service.eligibleForListings && listing.status === "PUBLISHED") flags.push("Hidden: service unavailable");
  return flags;
}

function canApprove(listing, service) {
  return (
    listing.status === "PENDING_APPROVAL" &&
    Boolean(service?.eligibleForListings) &&
    listing.provider?.verificationStatus === "APPROVED"
  );
}

const DIALOGS = {
  APPROVE: {
    title: (l) => `Approve "${l.title}"?`,
    description: "The listing goes live on the marketplace with the provider's own pricing.",
    confirmLabel: "Approve",
    variant: "default",
    note: { label: "Note for the provider (optional)", maxLength: MAX_NOTE_LENGTH },
  },
  REJECT: {
    title: (l) => `Reject "${l.title}"?`,
    description: "The provider can edit the listing and submit it again.",
    confirmLabel: "Reject",
    variant: "destructive",
    note: { label: "Reason (shown to the provider)", maxLength: MAX_NOTE_LENGTH, required: true, minLength: 3 },
  },
  DEACTIVATE: {
    title: (l) => `Deactivate "${l.title}"?`,
    description: "The listing is taken off the marketplace (status Rejected) until the provider changes it and it is approved again.",
    confirmLabel: "Deactivate",
    variant: "destructive",
    note: { label: "Reason (shown to the provider)", maxLength: MAX_NOTE_LENGTH, required: true, minLength: 3 },
  },
};

/**
 * Provider listings that offer one catalog service. Provider pricing is shown
 * per listing; the catalog default pricing is shown once, separately.
 * @param {{ publicId: string }} props
 */
export function ServiceListingsCard({ publicId }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState(null); // { kind, listing }
  const [coverageConflict, setCoverageConflict] = useState(null); // { conflict, listing }: approval refused, radius above maximum

  const params = { page, pageSize: PAGE_SIZE, ...(status ? { status } : {}) };
  const listingsQuery = useQuery({
    queryKey: serviceCatalogKeys.listings(publicId, params),
    queryFn: ({ signal }) => listServiceListings(publicId, params, signal),
    placeholderData: keepPreviousData,
  });

  const mutation = useMutation({
    mutationFn: ({ listing, decision, note }) => decideServiceListing(listing.id, { decision, ...(note ? { note } : {}) }),
    onSuccess: async (data, { decision }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all }),
        queryClient.invalidateQueries({ queryKey: serviceListingKeys.all }),
      ]);
      toast.success(decision === "APPROVE" ? "Listing approved." : "Listing rejected.");
      setDialog(null);
    },
    onError: async (err, { listing }) => {
      const conflict = parseRadiusConflict(err);
      if (conflict) setCoverageConflict({ conflict, listing });
      else toast.error(err?.message || "Could not update the listing.");
      // Someone else may have changed it first: show the fresh status.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all }),
        queryClient.invalidateQueries({ queryKey: serviceListingKeys.all }),
      ]);
      setDialog(null);
    },
  });

  const data = listingsQuery.data;
  const service = data?.service;
  const items = data?.items ?? [];
  const pagination = data?.pagination;
  const active = dialog ? DIALOGS[dialog.kind] : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Provider listings</CardTitle>
        <CardDescription>
          Providers offering this service. Each provider sets their own pricing; the catalog price is only a default reference.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {service && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
            <span>
              <span className="text-muted-foreground">Catalog default pricing: </span>
              <span className="font-medium" data-testid="catalog-default-price">
                {formatServicePrice(service.defaultPricing.price, service.defaultPricing.currency, service.defaultPricing.pricingType)}
              </span>
              <span className="text-muted-foreground"> ({PRICING_LABELS[service.defaultPricing.pricingType] ?? service.defaultPricing.pricingType})</span>
            </span>
            {service.eligibleForListings ? (
              <StatusBadge status="ACTIVE" label="Accepting listings" />
            ) : (
              <span role="status" className="inline-flex items-center gap-1.5 text-orange-700 dark:text-orange-300">
                <AlertTriangle className="size-4" aria-hidden="true" />
                Not accepting listings:{" "}
                {service.unavailableReasons.map((r) => LISTING_UNAVAILABLE_REASONS[r] ?? r).join(", ")}
              </span>
            )}
          </div>
        )}

        <NativeSelect
          label="Listing status"
          hideLabel
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          options={LISTING_STATUS_OPTIONS}
          className="sm:w-56"
        />

        {listingsQuery.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : listingsQuery.isError ? (
          <ErrorState title="Could not load provider listings" error={listingsQuery.error} onRetry={listingsQuery.refetch} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={Store}
            title={status ? "No listings with this status" : "No provider listings yet"}
            description={status ? "Try another status." : "Approved providers can list this service once it is active and published."}
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-sm">
                <caption className="sr-only">Provider listings</caption>
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th scope="col" className="px-3 py-2.5 font-medium">Provider</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Listing</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Provider pricing</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Updated</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {items.map((listing) => {
                    const flags = listingFlags(listing, service);
                    const approvable = canApprove(listing, service);
                    return (
                      <tr key={listing.id} className="align-top">
                        <td className="px-3 py-3">
                          <div className="font-medium text-foreground">{listing.provider?.fullName ?? `Provider #${listing.provider?.providerId ?? "?"}`}</div>
                          {listing.provider && (
                            <StatusBadge
                              status={listing.provider.verificationStatus}
                              label={`Provider ${listing.provider.verificationStatus.toLowerCase()}`}
                              className="mt-1"
                            />
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-foreground">{listing.title}</div>
                          <div className="text-xs text-muted-foreground">#{listing.id}</div>
                          {listing.approval?.note && (
                            <div className="mt-1 text-xs text-muted-foreground">Note: {listing.approval.note}</div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-foreground">
                            {formatServicePrice(listing.pricing.basePrice, listing.pricing.currency, listing.pricing.pricingModel)}
                          </div>
                          <div className="text-xs text-muted-foreground">{PRICING_LABELS[listing.pricing.pricingModel] ?? listing.pricing.pricingModel}</div>
                        </td>
                        <td className="px-3 py-3">
                          <StatusBadge status={listing.status} />
                          {flags.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {flags.map((f) => (
                                <Badge key={f} variant="secondary">
                                  {f}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{formatDateTime(listing.updatedAt)}</td>
                        <td className="px-3 py-3">
                          <div className="flex justify-end gap-1.5">
                            {listing.status === "PENDING_APPROVAL" && (
                              <>
                                <Button
                                  size="sm"
                                  disabled={!approvable}
                                  title={approvable ? undefined : "Needs an available service and an approved provider"}
                                  aria-label={`Approve ${listing.title}`}
                                  onClick={() => setDialog({ kind: "APPROVE", listing })}
                                >
                                  <Check className="mr-1 size-4" aria-hidden="true" />
                                  Approve
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  aria-label={`Reject ${listing.title}`}
                                  onClick={() => setDialog({ kind: "REJECT", listing })}
                                >
                                  <X className="mr-1 size-4" aria-hidden="true" />
                                  Reject
                                </Button>
                              </>
                            )}
                            {(listing.status === "PUBLISHED" || listing.status === "PAUSED") && (
                              <Button
                                size="sm"
                                variant="destructive"
                                aria-label={`Deactivate ${listing.title}`}
                                onClick={() => setDialog({ kind: "DEACTIVATE", listing })}
                              >
                                Deactivate
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {pagination && pagination.total > pagination.pageSize && (
              <Pagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                itemLabel="listings"
                disabled={listingsQuery.isFetching}
                onPageChange={setPage}
              />
            )}
          </>
        )}
      </CardContent>

      {coverageConflict && (
        <CoverageConflictDialog
          conflict={coverageConflict.conflict}
          userPublicId={coverageConflict.listing?.provider?.userPublicId}
          subject={`"${coverageConflict.listing?.title || "This listing"}"`}
          onClose={() => setCoverageConflict(null)}
        />
      )}

      {active && (
        <ConfirmDialog
          open
          onOpenChange={(open) => (!open ? setDialog(null) : undefined)}
          title={active.title(dialog.listing)}
          description={active.description}
          confirmLabel={active.confirmLabel}
          variant={active.variant}
          pending={mutation.isPending}
          note={active.note}
          onConfirm={(note) =>
            mutation.mutate({ listing: dialog.listing, decision: dialog.kind === "APPROVE" ? "APPROVE" : "REJECT", note })
          }
        />
      )}
    </Card>
  );
}
