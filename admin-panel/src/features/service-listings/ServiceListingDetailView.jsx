"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { StatusBadge } from "@/components/common/StatusBadge";
import { decideServiceListing, getServiceListing, serviceListingKeys } from "@/lib/api/services";
import { formatDateTime } from "@/features/services/service-filters";
import {
  LISTING_DECISION_DIALOGS,
  canApproveListing,
  canDeactivateListing,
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
import { ListingCoverageCard } from "@/features/provider-coverage/ListingCoverageCard";

function DetailField({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm text-foreground">{children ?? "—"}</dd>
    </div>
  );
}

export function ServiceListingDetailView({ listingId }) {
  const queryClient = useQueryClient();
  const [dialogKind, setDialogKind] = useState(null);
  const [coverageConflict, setCoverageConflict] = useState(null); // approval refused: radius above maximum

  const detailQuery = useQuery({
    queryKey: serviceListingKeys.detail(listingId),
    queryFn: ({ signal }) => getServiceListing(listingId, signal),
    enabled: Boolean(listingId),
  });

  const decisionMutation = useMutation({
    mutationFn: ({ decision, note }) => decideServiceListing(listingId, { decision, ...(note ? { note } : {}) }),
    onSuccess: async (_data, { decision }) => {
      await invalidateListingQueries(queryClient);
      toast.success(decision === "APPROVE" ? "Listing approved." : "Listing updated.");
      setDialogKind(null);
    },
    onError: async (err) => {
      const conflict = parseRadiusConflict(err);
      if (conflict) setCoverageConflict(conflict);
      else toast.error(err?.message || "Could not update the listing.");
      await invalidateListingQueries(queryClient);
      setDialogKind(null);
    },
  });

  if (detailQuery.isPending) {
    return (
      <div className="space-y-6">
        <LoadingSkeleton variant="detail" />
      </div>
    );
  }

  if (detailQuery.isError) {
    return (
      <div className="space-y-4">
        <Button asChild variant="ghost" size="sm">
          <Link href="/dashboard/service-listings">
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to service listings
          </Link>
        </Button>
        <ErrorState title="Could not load service listing" error={detailQuery.error} onRetry={() => detailQuery.refetch()} />
      </div>
    );
  }

  const listing = detailQuery.data?.listing;
  if (!listing) return null;

  const reasons = listingIneligibilityReasons(listing);
  const eligible = canApproveListing(listing);
  const activeDialog = dialogKind ? LISTING_DECISION_DIALOGS[dialogKind] : null;

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm">
        <Link href="/dashboard/service-listings">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to service listings
        </Link>
      </Button>

      <PageHeader
        title={listing.title || listing.catalog?.name || "Service Listing"}
        description={`Offered by ${providerDisplayName(listing)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={listing.status} />
            {eligible && (
              <Button onClick={() => setDialogKind("APPROVE")}>
                <Check className="size-4" aria-hidden="true" />
                Approve
              </Button>
            )}
            {canRejectListing(listing) && (
              <Button variant="destructive" onClick={() => setDialogKind("REJECT")}>
                <X className="size-4" aria-hidden="true" />
                Reject
              </Button>
            )}
            {canDeactivateListing(listing) && (
              <Button variant="outline" onClick={() => setDialogKind("DEACTIVATE")}>
                Deactivate
              </Button>
            )}
          </div>
        }
      />

      {listing.status === "PENDING_APPROVAL" && reasons.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">This listing cannot be approved right now:</p>
            <ul className="mt-1 list-disc pl-5">
              {reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Provider Information</CardTitle>
            <CardDescription>Public provider profile and role verification status.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2">
              <DetailField label="Provider Name">{listing.provider?.fullName || "—"}</DetailField>
              <DetailField label="Display Name">{listing.provider?.displayName || "—"}</DetailField>
              <DetailField label="Provider Approval Status">
                {listing.provider?.verificationStatus ? <StatusBadge status={listing.provider.verificationStatus} /> : "—"}
              </DetailField>
              <DetailField label="Experience">
                {listing.provider?.experienceYears !== undefined ? `${listing.provider.experienceYears} years` : "—"}
              </DetailField>
              <div className="sm:col-span-2">
                <DetailField label="Headline">{listing.provider?.headline || "—"}</DetailField>
              </div>
              <div className="sm:col-span-2">
                <DetailField label="Bio">{listing.provider?.bio || "—"}</DetailField>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Service Information</CardTitle>
            <CardDescription>Catalog mapping and the provider&apos;s offering details.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2">
              <DetailField label="Admin Service Catalog">
                {listing.catalog?.publicId ? (
                  <Link href={`/dashboard/services/${listing.catalog.publicId}`} className="font-medium text-primary hover:underline">
                    {listing.catalog.name}
                  </Link>
                ) : (
                  listing.catalog?.name || "—"
                )}
              </DetailField>
              <DetailField label="Service Category">{listing.catalog?.category?.name || "—"}</DetailField>
              <DetailField label="Provider Listing Title">{listing.title || "—"}</DetailField>
              <DetailField label="Service Type">{listing.serviceType || "—"}</DetailField>
              <div className="sm:col-span-2">
                <DetailField label="Provider Description">{listing.description || "—"}</DetailField>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pricing Information</CardTitle>
            <CardDescription>Admin catalog reference pricing is kept separate from the provider&apos;s own pricing.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border bg-muted/30 p-4 space-y-2">
              <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Admin Catalog Default Pricing</p>
              <dl className="space-y-2">
                <DetailField label="Default Pricing Type">{formatPricingModel(listing.catalog?.defaultPricing?.pricingType)}</DetailField>
                <DetailField label="Default Price">{formatCatalogDefaultPrice(listing)}</DetailField>
              </dl>
            </div>
            <div className="rounded-lg border border-primary/25 bg-primary/5 p-4 space-y-2">
              <p className="text-xs font-semibold tracking-wide text-primary uppercase">Provider&apos;s Own Pricing</p>
              <dl className="space-y-2">
                <DetailField label="Provider Pricing Model">{formatPricingModel(listing.pricing?.pricingModel)}</DetailField>
                <DetailField label="Provider Price / Visit Charge">
                  <span className="font-semibold tabular-nums">{formatProviderPrice(listing)}</span>
                </DetailField>
              </dl>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Other Information</CardTitle>
            <CardDescription>Coverage, availability, timestamps, and approval history.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-4 sm:grid-cols-2">
              <DetailField label="Service Area">{listing.provider?.serviceArea || "—"}</DetailField>
              <DetailField label="Available Timings">{listing.provider?.availableTimings || "—"}</DetailField>
              <DetailField label="Service Radius">
                {listing.location?.serviceRadiusKm !== null && listing.location?.serviceRadiusKm !== undefined
                  ? `${listing.location.serviceRadiusKm} km`
                  : "—"}
              </DetailField>
              <DetailField label="Listing Status">
                <StatusBadge status={listing.status} />
              </DetailField>
              <DetailField label="Created">{formatDateTime(listing.createdAt)}</DetailField>
              <DetailField label="Last Updated">{formatDateTime(listing.updatedAt)}</DetailField>
              <DetailField label="Approved At">{listing.approval?.approvedAt ? formatDateTime(listing.approval.approvedAt) : "Not approved yet"}</DetailField>
              <DetailField label="Approval / Rejection Note">{listing.approval?.note || "—"}</DetailField>
            </dl>

            {Array.isArray(listing.images) && listing.images.length > 0 && (
              <div>
                <p className="text-xs font-medium text-muted-foreground mb-2">Listing Images</p>
                <div className="flex flex-wrap gap-2">
                  {listing.images.map((img) => (
                    <a key={img.id} href={img.imageUrl} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md border">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={img.imageUrl} alt={listing.title || "Listing image"} className="size-20 object-cover" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <ListingCoverageCard listing={listing} />

      {coverageConflict && (
        <CoverageConflictDialog
          conflict={coverageConflict}
          userPublicId={listing.provider?.userPublicId}
          subject={`"${listing.title || listing.catalog?.name || "This listing"}"`}
          onClose={() => setCoverageConflict(null)}
        />
      )}

      {dialogKind && activeDialog && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDialogKind(null);
          }}
          title={activeDialog.title(listing)}
          description={activeDialog.description}
          confirmLabel={activeDialog.confirmLabel}
          variant={activeDialog.variant}
          note={activeDialog.note}
          pending={decisionMutation.isPending}
          onConfirm={(note) =>
            decisionMutation.mutate({
              decision: dialogKind === "APPROVE" ? "APPROVE" : "REJECT",
              note,
            })
          }
        />
      )}
    </div>
  );
}

