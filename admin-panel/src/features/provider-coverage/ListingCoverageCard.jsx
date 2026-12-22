"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Info, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/common/StatusBadge";
import { PERMISSIONS } from "@/constants/permissions";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { formatDateTime } from "@/features/users/user-filters";
import { roleRequestHref } from "@/features/users/links";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { getProviderCoverageOverview, providerCoverageKeys } from "@/lib/api/provider-coverage";
import {
  AREA_TYPE_LABELS,
  AREAS_UNAVAILABLE_TEXT,
  EFFECTIVE_CENTRE_LABELS,
  formatCoordinates,
  formatKm,
  hasPin,
  radiusStatus,
} from "./coverage-helpers";
import { CoverageLimitsSummary, useCoverageLimits } from "./ProviderCoverageCard";
import { RadiusCorrectionDialog } from "./RadiusCorrectionDialog";

function Field({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm break-words text-foreground">{children ?? "—"}</dd>
    </div>
  );
}

/**
 * Coverage of one Service Listing (Phase 6.10), from GET /api/admin/service-listings/:id:
 * listing radius, map pin and the centre the backend uses, against the current maximum.
 * @param {{ listing: object }} props
 */
export function ListingCoverageCard({ listing }) {
  const access = useAdminAccess();
  const limits = useCoverageLimits();
  const [editing, setEditing] = useState(false);

  const location = listing?.location ?? {};
  const radius = location.serviceRadiusKm === null || location.serviceRadiusKm === undefined ? null : Number(location.serviceRadiusKm);
  const maxRadiusKm = limits.settings?.maxRadiusKm ?? null;
  const status = radiusStatus(radius, maxRadiusKm);
  const pinned = hasPin(location.latitude, location.longitude);
  const userPublicId = listing?.provider?.userPublicId ?? null;
  const service = listing?.catalog?.publicId ? { publicId: listing.catalog.publicId, name: listing.catalog.name || listing.title || "This service" } : null;
  const canReview = hasAnyPermission(access, [PERMISSIONS.ROLES_REVIEW]);
  const canViewListings = hasAnyPermission(access, [PERMISSIONS.SERVICES_APPROVE]);
  const canCorrect = canReview && Boolean(userPublicId && service);

  const overviewQuery = useQuery({
    queryKey: providerCoverageKeys.overview(userPublicId, { page: 1, pageSize: 50 }),
    queryFn: ({ signal }) => getProviderCoverageOverview(userPublicId, { page: 1, pageSize: 50 }, signal),
    enabled: canReview && Boolean(userPublicId),
    retry: false,
  });

  const overviewListing = overviewQuery.data?.listings?.find((l) => String(l.listingId) === String(listing?.id)) ?? null;
  const areas = overviewListing?.additionalServiceAreas ?? null;
  const centreDisplay = overviewListing?.effectiveCentre
    ? EFFECTIVE_CENTRE_LABELS[overviewListing.effectiveCentre] || overviewListing.effectiveCentre
    : pinned
    ? "Listing map pin"
    : "The provider's Base Location, if one is set";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Provider Coverage</CardTitle>
        <CardDescription>How far the provider travels for this listing, checked against the current maximum.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <CoverageLimitsSummary limits={limits} fallbackSettings={overviewQuery.data?.settings ?? null} />

        <dl className="grid gap-4 sm:grid-cols-2">
          <Field label="Coverage radius">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium tabular-nums">{radius === null ? "Not set" : formatKm(radius)}</span>
              {radius !== null && <StatusBadge status={status.key} tone={status.tone} label={status.label} />}
            </span>
          </Field>
          <Field label="Current maximum">{maxRadiusKm === null ? "—" : formatKm(maxRadiusKm)}</Field>
          <Field label="Listing map pin">
            {pinned ? <span className="font-mono text-xs">{formatCoordinates(location.latitude, location.longitude)}</span> : "No map pin"}
          </Field>
          <Field label="Coverage centre">{centreDisplay}</Field>
        </dl>

        {userPublicId && (canReview || canViewListings) && (
          <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
            {canReview && (
              <Link href={roleRequestHref(userPublicId, "SERVICE_PROVIDER")} className="font-medium text-primary hover:underline">
                View Provider Coverage Overview
              </Link>
            )}
            {canViewListings && (
              <Link href={`/dashboard/service-listings?providerPublicId=${encodeURIComponent(userPublicId)}`} className="font-medium text-primary hover:underline">
                View all listings by this provider
              </Link>
            )}
          </div>
        )}

        {areas ? (
          <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-foreground">
                Additional Areas: {areas.count} / {areas.maxPerListing}
              </span>
              <span className="text-muted-foreground">{areas.remaining} remaining</span>
            </div>
            {areas.items.length === 0 ? (
              <p className="text-xs text-muted-foreground">No Additional Service Areas for this listing.</p>
            ) : (
              <ul className="divide-y rounded-md border bg-background">
                {areas.items.map((area) => (
                  <li key={area.id} className="flex flex-col gap-1 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <span className="font-medium">{AREA_TYPE_LABELS[area.areaType] || area.areaType}:</span>{" "}
                      <span>{area.descriptiveValue || "—"}</span>
                      <span className="ml-2 text-muted-foreground font-mono">
                        ({formatCoordinates(area.centre?.latitude, area.centre?.longitude)})
                      </span>
                    </div>
                    <div className="text-muted-foreground">
                      <span className="font-medium text-foreground tabular-nums">{formatKm(area.radiusKm)}</span>
                      {area.createdAt && <span className="ml-2">· {formatDateTime(area.createdAt)}</span>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {canReview && overviewQuery.isPending ? "Loading Additional Service Areas…" : AREAS_UNAVAILABLE_TEXT}
          </p>
        )}

        {canCorrect && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="mr-1.5 size-4" aria-hidden="true" />
            Correct radius
          </Button>
        )}
      </CardContent>

      {editing && canCorrect && (
        <RadiusCorrectionDialog
          open
          onOpenChange={(open) => (!open ? setEditing(false) : undefined)}
          userPublicId={userPublicId}
          service={service}
          savedRadiusKm={radius}
          maxRadiusKm={maxRadiusKm}
        />
      )}
    </Card>
  );
}
