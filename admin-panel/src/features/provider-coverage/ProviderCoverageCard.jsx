"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink, MapPin, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { Pagination } from "@/components/common/Pagination";
import { StatusBadge } from "@/components/common/StatusBadge";
import { PERMISSIONS } from "@/constants/permissions";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { PAGE_HREF as COVERAGE_SETTINGS_HREF } from "@/features/provider-coverage-settings/page-text";
import { formatDateTime } from "@/features/users/user-filters";
import { hasAnyPermission } from "@/lib/auth/permissions";
import {
  getProviderCoverageOverview,
  getProviderCoverageSettings,
  providerCoverageKeys,
  providerCoverageSettingsKeys,
} from "@/lib/api/provider-coverage";
import {
  AREA_TYPE_LABELS,
  EFFECTIVE_CENTRE_LABELS,
  formatBaseAddress,
  formatCoordinates,
  formatKm,
  hasPin,
  radiusStatus,
} from "./coverage-helpers";
import { RadiusCorrectionDialog } from "./RadiusCorrectionDialog";

const LISTINGS_PAGE_SIZE = 20;

function Field({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-foreground">{children ?? "—"}</dd>
    </div>
  );
}

/**
 * Current Admin coverage limits (GET /api/admin/settings/provider-coverage, services.approve).
 * Returns { settings, state } where state is "ok" | "loading" | "error" | "forbidden".
 */
export function useCoverageLimits() {
  const access = useAdminAccess();
  const allowed = hasAnyPermission(access, [PERMISSIONS.SERVICES_APPROVE]);
  const query = useQuery({
    queryKey: providerCoverageSettingsKeys.all,
    queryFn: ({ signal }) => getProviderCoverageSettings(signal),
    enabled: allowed,
  });
  if (!allowed) return { settings: null, state: "forbidden", query };
  if (query.isPending) return { settings: null, state: "loading", query };
  if (query.isError) return { settings: null, state: query.error?.status === 403 ? "forbidden" : "error", query };
  return { settings: query.data?.settings ?? null, state: "ok", query };
}

/** One line with the current limits, or why they are not shown. */
export function CoverageLimitsSummary({ limits, fallbackSettings = null }) {
  const { settings, state, query } = limits;
  const activeSettings = state === "error" ? null : settings ?? fallbackSettings;

  if (state === "loading" && !activeSettings) return <p className="text-sm text-muted-foreground">Loading the current coverage limits…</p>;
  if (state === "forbidden" && !activeSettings) {
    return <p className="text-sm text-muted-foreground">Current coverage limits are visible to admins with the service approval permission.</p>;
  }
  if (state === "error" && !activeSettings) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        Could not load the current coverage limits.
        <Button type="button" size="sm" variant="outline" onClick={() => query.refetch()}>
          Retry
        </Button>
      </p>
    );
  }
  return (
    <dl className="grid gap-3 rounded-lg bg-muted/50 px-3 py-2 sm:grid-cols-2 lg:grid-cols-4" aria-label="Current coverage limits">
      <Field label="Default radius">{formatKm(activeSettings.defaultRadiusKm)}</Field>
      <Field label="Maximum radius">{formatKm(activeSettings.maxRadiusKm)}</Field>
      <Field label="Additional areas per listing">{String(activeSettings.maxAreasPerListing)}</Field>
      <Field label="Provider changes after approval">{activeSettings.allowProviderCoverageUpdatesAfterApproval ? "Allowed" : "Not allowed"}</Field>
    </dl>
  );
}

function AreaList({ areas, emptyText }) {
  if (!areas || areas.length === 0) {
    return <p className="text-xs text-muted-foreground">{emptyText}</p>;
  }
  return (
    <ul className="divide-y rounded-md border bg-background">
      {areas.map((area) => {
        const coords = formatCoordinates(area.centre?.latitude, area.centre?.longitude);
        const areaStatus = area.radiusStatus === "ABOVE_MAXIMUM" ? { key: "ABOVE_MAXIMUM", label: "Above maximum", tone: "danger" } : null;
        return (
          <li key={area.id} className="flex flex-col gap-1.5 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">
                  {AREA_TYPE_LABELS[area.areaType] || area.areaType}
                </span>
                <span className="font-medium text-foreground">{area.descriptiveValue || "—"}</span>
                {areaStatus && <StatusBadge status={areaStatus.key} tone={areaStatus.tone} label={areaStatus.label} />}
              </div>
              <p className="text-muted-foreground">
                Centre: <span className="font-mono">{coords || "—"}</span> · Radius:{" "}
                <span className="font-medium text-foreground tabular-nums">{formatKm(area.radiusKm)}</span>
              </p>
            </div>
            <div className="text-muted-foreground sm:text-right">
              <div>Created {area.createdAt ? formatDateTime(area.createdAt) : "—"}</div>
              {area.updatedAt && <div>Updated {formatDateTime(area.updatedAt)}</div>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Provider Coverage Overview (Phase 6.12), integrating:
 *   GET /api/admin/providers/:userPublicId/coverage (roles.review)
 *   GET /api/admin/settings/provider-coverage        (services.approve)
 *
 * @param {{ userPublicId: string, profile?: object }} props
 */
export function ProviderCoverageCard({ userPublicId, profile }) {
  const access = useAdminAccess();
  const limits = useCoverageLimits();
  const [editing, setEditing] = useState(null);
  const [pageState, setPageState] = useState({ userPublicId, page: 1 });

  const page = pageState.userPublicId === userPublicId ? pageState.page : 1;
  const setPage = (nextPage) => setPageState({ userPublicId, page: nextPage });

  const canReview = hasAnyPermission(access, [PERMISSIONS.ROLES_REVIEW]);
  const canSeeSettings = hasAnyPermission(access, [PERMISSIONS.SERVICES_APPROVE]);

  const overviewQuery = useQuery({
    queryKey: providerCoverageKeys.overview(userPublicId, { page, pageSize: LISTINGS_PAGE_SIZE }),
    queryFn: ({ signal }) => getProviderCoverageOverview(userPublicId, { page, pageSize: LISTINGS_PAGE_SIZE }, signal),
    enabled: canReview && Boolean(userPublicId),
  });

  const overview = overviewQuery.data;
  const effectiveSettings = limits.settings ?? overview?.settings ?? null;
  const maxRadiusKm = effectiveSettings?.maxRadiusKm ?? null;
  const defaultRadiusKm = effectiveSettings?.defaultRadiusKm ?? null;

  const baseLoc = overview?.baseLocation ?? null;
  const basePinned = baseLoc ? Boolean(baseLoc.isSet && hasPin(baseLoc.latitude, baseLoc.longitude)) : hasPin(profile?.baseLatitude, profile?.baseLongitude);
  const baseLat = baseLoc ? baseLoc.latitude : profile?.baseLatitude;
  const baseLng = baseLoc ? baseLoc.longitude : profile?.baseLongitude;
  const baseUpdatedAt = baseLoc ? baseLoc.updatedAt : profile?.baseLocationUpdatedAt;
  const address = formatBaseAddress(baseLoc ?? profile);

  const requestedServices = overview?.requestedServices ?? (Array.isArray(profile?.requestedServices) ? profile.requestedServices : []);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Provider Coverage Overview</CardTitle>
            <CardDescription>Base Location, service listings, Additional Service Areas, and requested service radii.</CardDescription>
          </div>
          {canSeeSettings && userPublicId && (
            <Button asChild variant="outline" size="sm">
              <Link href={`/dashboard/service-listings?providerPublicId=${encodeURIComponent(userPublicId)}`}>
                View provider&apos;s listings
                <ExternalLink className="ml-1.5 size-3.5" aria-hidden="true" />
              </Link>
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        <section aria-labelledby="coverage-limits" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="coverage-limits" className="text-sm font-semibold text-foreground">
              Current limits
            </h3>
            {canSeeSettings && (
              <Link href={COVERAGE_SETTINGS_HREF} className="text-xs font-medium text-primary hover:underline">
                Provider Coverage Settings
              </Link>
            )}
          </div>
          <CoverageLimitsSummary limits={limits} fallbackSettings={overview?.settings ?? null} />
        </section>

        {!canReview ? (
          <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            Provider Coverage Overview requires the role review permission (<span className="font-mono text-xs">roles.review</span>).
          </p>
        ) : overviewQuery.isPending ? (
          <LoadingSkeleton variant="detail" />
        ) : overviewQuery.isError ? (
          overviewQuery.error?.status === 401 || overviewQuery.error?.status === 403 ? (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {overviewQuery.error?.message || "You do not have permission to view this provider's coverage overview."}
            </p>
          ) : (
            <ErrorState title="Could not load provider coverage overview" error={overviewQuery.error} onRetry={() => overviewQuery.refetch()} />
          )
        ) : null}

        {overview?.provider && (
          <section aria-labelledby="coverage-provider-summary" className="space-y-2">
            <h3 id="coverage-provider-summary" className="text-sm font-semibold text-foreground">
              Provider summary
            </h3>
            <dl className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Provider name">{overview.provider.displayName || overview.provider.fullName || "—"}</Field>
              <Field label="Account status">
                <StatusBadge status={overview.provider.accountStatus} />
              </Field>
              <Field label="Verification status">
                <StatusBadge status={overview.provider.verificationStatus} />
              </Field>
              <Field label="Provider public ID">
                <span className="font-mono text-xs break-all">{overview.provider.userPublicId}</span>
              </Field>
            </dl>
          </section>
        )}

        <section aria-labelledby="coverage-base" className="space-y-2">
          <h3 id="coverage-base" className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <MapPin className="size-4 text-brand-green" aria-hidden="true" />
            Base Location
          </h3>
          {basePinned || address ? (
            <dl className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
              <Field label="Address">{address || "—"}</Field>
              <Field label="Latitude, longitude">
                {basePinned ? <span className="font-mono text-xs">{formatCoordinates(baseLat, baseLng)}</span> : "No map pin"}
              </Field>
              {baseUpdatedAt && <Field label="Last updated">{formatDateTime(baseUpdatedAt)}</Field>}
            </dl>
          ) : (
            <EmptyState title="No Base Location" description="No Base Location has been set for this provider." />
          )}
          <p className="text-xs text-muted-foreground">
            A listing&apos;s coverage circle is centred on the listing&apos;s own map pin if it has one, otherwise on this Base Location
            {basePinned ? "." : ". Without either, customers find the listing only inside its Additional Service Areas."}
          </p>
        </section>

        {overview && (
          <section aria-labelledby="coverage-listings" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="coverage-listings" className="text-sm font-semibold text-foreground">
                Service Listings ({overview.pagination?.total ?? overview.listings.length})
              </h3>
            </div>

            {overview.listings.length === 0 ? (
              <EmptyState title="No service listings" description="This provider does not have any service listings yet." />
            ) : (
              <div className="space-y-4">
                {overview.listings.map((listing) => {
                  const status =
                    listing.radiusStatus === "ABOVE_MAXIMUM"
                      ? { key: "ABOVE_MAXIMUM", label: "Above maximum", tone: "danger" }
                      : radiusStatus(listing.coverageRadiusKm, listing.maxRadiusKm ?? maxRadiusKm);
                  const areas = listing.additionalServiceAreas ?? {
                    maxPerListing: effectiveSettings?.maxAreasPerListing ?? 0,
                    count: 0,
                    remaining: 0,
                    items: [],
                  };
                  const centreLabel = EFFECTIVE_CENTRE_LABELS[listing.effectiveCentre] || listing.effectiveCentre || "—";

                  return (
                    <div key={listing.listingId} className="rounded-lg border p-4 space-y-4">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link href={`/dashboard/service-listings/${listing.listingId}`} className="font-semibold text-primary hover:underline">
                              {listing.service?.name || listing.title}
                            </Link>
                            <StatusBadge status={listing.status} />
                            <StatusBadge status={status.key} tone={status.tone} label={status.label} />
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Category: {listing.categoryName || "—"}
                            {listing.approvedAt ? ` · Approved ${formatDateTime(listing.approvedAt)}` : " · Not approved yet"}
                          </p>
                        </div>

                        {canReview && listing.service?.publicId && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setEditing({
                                publicId: listing.service.publicId,
                                name: listing.service.name || listing.title,
                                radius: listing.coverageRadiusKm,
                              })
                            }
                          >
                            <Pencil className="mr-1.5 size-3.5" aria-hidden="true" />
                            Correct radius
                          </Button>
                        )}
                      </div>

                      {status.key === "ABOVE_MAXIMUM" && (
                        <p className="flex items-start gap-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-800 dark:bg-red-500/10 dark:text-red-200">
                          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          Saved radius ({formatKm(listing.coverageRadiusKm)}) exceeds the current maximum ({formatKm(listing.maxRadiusKm ?? maxRadiusKm)}).
                        </p>
                      )}

                      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <Field label="Saved coverage radius">
                          <span className="font-medium tabular-nums">{formatKm(listing.coverageRadiusKm)}</span>
                        </Field>
                        <Field label="Current maximum">{formatKm(listing.maxRadiusKm ?? maxRadiusKm)}</Field>
                        <Field label="Listing map pin">
                          {listing.listingLocation?.isSet ? (
                            <span className="font-mono text-xs">{formatCoordinates(listing.listingLocation.latitude, listing.listingLocation.longitude)}</span>
                          ) : (
                            "No map pin"
                          )}
                        </Field>
                        <Field label="Effective coverage centre">{centreLabel}</Field>
                      </dl>

                      <div className="space-y-2 rounded-md bg-muted/30 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-foreground">
                            Additional Areas: {areas.count} / {areas.maxPerListing}
                          </span>
                          <span className="text-muted-foreground">{areas.remaining} remaining</span>
                        </div>
                        <AreaList areas={areas.items} emptyText="No Additional Service Areas for this listing." />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {overview.pagination && overview.pagination.total > overview.pagination.pageSize && (
              <Pagination
                page={overview.pagination.page}
                pageSize={overview.pagination.pageSize}
                total={overview.pagination.total}
                onPageChange={setPage}
              />
            )}
          </section>
        )}

        {overview?.providerWideServiceAreas && (
          <section aria-labelledby="coverage-legacy-areas" className="space-y-2">
            <h3 id="coverage-legacy-areas" className="text-sm font-semibold text-foreground">
              Legacy Provider-wide Service Areas ({overview.providerWideServiceAreas.count})
            </h3>
            <p className="text-xs text-muted-foreground">
              These legacy provider-wide areas are not listing-specific Additional Service Areas and are not counted against the per-listing limit.
            </p>
            <AreaList areas={overview.providerWideServiceAreas.items} emptyText="No legacy provider-wide service areas." />
          </section>
        )}

        <section aria-labelledby="coverage-services" className="space-y-2">
          <h3 id="coverage-services" className="text-sm font-semibold text-foreground">
            Requested Services (application)
          </h3>
          {requestedServices.length === 0 ? (
            <EmptyState title="No requested services" description="This provider has not requested any services." />
          ) : (
            <ul className="divide-y rounded-lg border" aria-label="Requested services coverage">
              {requestedServices.map((s) => {
                const publicId = s.service?.publicId ?? s.publicId;
                const name = s.service?.name ?? s.name;
                const radius = s.coverageRadiusKm === null || s.coverageRadiusKm === undefined ? null : Number(s.coverageRadiusKm);
                const status =
                  s.radiusStatus === "ABOVE_MAXIMUM"
                    ? { key: "ABOVE_MAXIMUM", label: "Above maximum", tone: "danger" }
                    : s.radiusStatus === "USES_DEFAULT" || radius === null
                    ? { key: "DEFAULT", label: "Uses default radius", tone: "neutral" }
                    : radiusStatus(radius, maxRadiusKm);

                return (
                  <li key={publicId} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">{name}</p>
                      <p className="text-sm text-muted-foreground">
                        {radius === null ? (
                          <>
                            Uses default radius
                            {defaultRadiusKm !== null ? ` (${formatKm(defaultRadiusKm)})` : ""}
                          </>
                        ) : (
                          <>
                            Requested radius <span className="font-medium tabular-nums text-foreground">{formatKm(radius)}</span>
                            {maxRadiusKm !== null && <> · maximum {formatKm(maxRadiusKm)}</>}
                          </>
                        )}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={status.key} tone={status.tone} label={status.label} />
                      {canReview && publicId && (
                        <Button type="button" size="sm" variant="outline" onClick={() => setEditing({ publicId, name, radius })}>
                          <Pencil className="mr-1.5 size-4" aria-hidden="true" />
                          Correct radius
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            Requested service radii reflect what the applicant submitted; every approved Service Listing stores its own radius.
          </p>
        </section>
      </CardContent>

      {editing && (
        <RadiusCorrectionDialog
          open
          onOpenChange={(open) => (!open ? setEditing(null) : undefined)}
          userPublicId={userPublicId}
          service={{ publicId: editing.publicId, name: editing.name }}
          savedRadiusKm={editing.radius}
          maxRadiusKm={maxRadiusKm}
        />
      )}
    </Card>
  );
}
