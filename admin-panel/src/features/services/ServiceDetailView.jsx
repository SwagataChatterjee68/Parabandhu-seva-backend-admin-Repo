"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Globe, ImageIcon, Pencil, Power } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { StatusBadge } from "@/components/common/StatusBadge";
import { PRICING_LABELS } from "@/constants/services";
import {
  getService,
  serviceCatalogKeys,
  setServicePublished,
  setServiceStatus,
} from "@/lib/api/services";
import { ServiceFormDialog } from "./ServiceFormDialog";
import { ServiceListingsCard } from "./ServiceListingsCard";
import { formatDateTime, formatServicePrice } from "./service-filters";

function ServiceDetailsCard({ service }) {
  const included = Array.isArray(service.includedServices) ? service.includedServices : [];
  const excluded = Array.isArray(service.excludedServices) ? service.excludedServices : [];
  const charges = Array.isArray(service.additionalCharges) ? service.additionalCharges : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Service details</CardTitle>
        <CardDescription>
          Customer-facing scope, exclusions, additional charges, terms, and preparation instructions.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-2">
        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Included Services</h3>
          {included.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
              {included.map((item, idx) => (
                <li key={`${idx}-${item}`}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No included services specified.</p>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Excluded Services</h3>
          {excluded.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
              {excluded.map((item, idx) => (
                <li key={`${idx}-${item}`}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No excluded services specified.</p>
          )}
        </section>

        <section className="space-y-2 md:col-span-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Additional Charges</h3>
          {charges.length > 0 ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {charges.map((charge, idx) => (
                <div key={`${idx}-${charge?.title}`} className="rounded-lg border border-border bg-muted/20 p-3">
                  <p className="text-sm font-medium text-foreground">{charge?.title}</p>
                  {charge?.description ? (
                    <p className="mt-1 text-xs text-muted-foreground">{charge.description}</p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No additional charges specified.</p>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Terms &amp; Conditions</h3>
          {service.termsAndConditions ? (
            <p className="whitespace-pre-wrap text-sm text-foreground">{service.termsAndConditions}</p>
          ) : (
            <p className="text-sm text-muted-foreground">No terms and conditions specified.</p>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Service Instructions</h3>
          {service.serviceInstructions ? (
            <p className="whitespace-pre-wrap text-sm text-foreground">{service.serviceInstructions}</p>
          ) : (
            <p className="text-sm text-muted-foreground">No service instructions specified.</p>
          )}
        </section>
      </CardContent>
    </Card>
  );
}

function Field({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-foreground">{children ?? "—"}</dd>
    </div>
  );
}

export function ServiceDetailView({ publicId }) {
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [failedImageUrl, setFailedImageUrl] = useState("");

  const detailQuery = useQuery({
    queryKey: serviceCatalogKeys.detail(publicId),
    queryFn: ({ signal }) => getService(publicId, signal),
  });

  const statusMutation = useMutation({
    mutationFn: (status) => setServiceStatus(publicId, status),
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all });
      toast.success(data?.service?.status === "ACTIVE" ? "Service activated." : "Service deactivated.");
      setStatusOpen(false);
    },
    onError: (err) => {
      toast.error(err?.message || "Could not update service status.");
      setStatusOpen(false);
    },
  });

  const publishMutation = useMutation({
    mutationFn: (isPublished) => setServicePublished(publicId, isPublished),
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all });
      toast.success(data?.service?.isPublished ? "Service published." : "Service unpublished.");
      setPublishOpen(false);
    },
    onError: (err) => {
      toast.error(err?.message || "Could not update publication status.");
      setPublishOpen(false);
    },
  });

  if (detailQuery.isLoading) return <LoadingSkeleton rows={6} />;
  if (detailQuery.isError) {
    return (
      <div className="space-y-4">
        <Link href="/dashboard/services" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to Services
        </Link>
        <ErrorState title="Could not load service" error={detailQuery.error} onRetry={detailQuery.refetch} />
      </div>
    );
  }

  const service = detailQuery.data?.service;
  if (!service) return null;

  const canShowImage = Boolean(service.imageUrl && service.imageUrl !== failedImageUrl);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard/services" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to Services
        </Link>
      </div>

      <PageHeader
        title={service.name}
        description={service.slug}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="mr-1.5 size-4" aria-hidden="true" />
              Edit service
            </Button>
            <Button variant="outline" onClick={() => setPublishOpen(true)}>
              <Globe className="mr-1.5 size-4" aria-hidden="true" />
              {service.isPublished ? "Unpublish" : "Publish"}
            </Button>
            <Button
              variant={service.status === "ACTIVE" ? "destructive" : "default"}
              onClick={() => setStatusOpen(true)}
            >
              <Power className="mr-1.5 size-4" aria-hidden="true" />
              {service.status === "ACTIVE" ? "Deactivate" : "Activate"}
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Service information</CardTitle>
            <CardDescription>
              Admin-managed catalog attributes and default pricing. Providers set their own prices in their listings below.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={service.status} />
              {service.isPublished ? (
                <StatusBadge status="PUBLISHED" label="Published" />
              ) : (
                <Badge variant="secondary">Unpublished</Badge>
              )}
            </div>

            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Category">{service.category?.name ?? `#${service.categoryId}`}</Field>
              <Field label="Category status">
                {service.category ? (service.category.isActive ? "Active" : "Inactive") : "—"}
              </Field>
              <Field label="Default pricing type (catalog)">{PRICING_LABELS[service.pricingType] ?? service.pricingType}</Field>
              <Field label="Default price (catalog)">{formatServicePrice(service.price, service.currency, service.pricingType)}</Field>
              <Field label="Currency">{service.currency}</Field>
              <Field label="Public ID">
                <span className="font-mono text-xs">{service.publicId}</span>
              </Field>
              <Field label="Published at">{formatDateTime(service.publishedAt)}</Field>
              <Field label="Created at">{formatDateTime(service.createdAt)}</Field>
              <Field label="Updated at">{formatDateTime(service.updatedAt)}</Field>
            </dl>

            <div>
              <p className="text-xs font-medium text-muted-foreground">Description</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">
                {service.description || "No description provided."}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Service image</CardTitle>
            <CardDescription>The picture the app shows for this service.</CardDescription>
          </CardHeader>
          <CardContent>
            {canShowImage ? (
              <img
                src={service.imageUrl}
                alt={service.name}
                className="aspect-video w-full rounded-lg border border-border object-cover"
                onError={() => setFailedImageUrl(service.imageUrl)}
              />
            ) : (
              <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/40 text-xs text-muted-foreground">
                <ImageIcon className="size-6" aria-hidden="true" />
                <span>{service.imageUrl ? "Image preview unavailable" : "No image uploaded"}</span>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <ServiceDetailsCard service={service} />

      <ServiceListingsCard publicId={service.publicId} />

      <ServiceFormDialog open={editOpen} onOpenChange={setEditOpen} service={service} />

      <ConfirmDialog
        open={statusOpen}
        onOpenChange={setStatusOpen}
        title={service.status === "ACTIVE" ? `Deactivate "${service.name}"?` : `Activate "${service.name}"?`}
        description={
          service.status === "ACTIVE"
            ? "Deactivating this service will also unpublish it if it is currently published."
            : "Activating this service allows it to be published."
        }
        confirmLabel={service.status === "ACTIVE" ? "Deactivate" : "Activate"}
        variant={service.status === "ACTIVE" ? "destructive" : "default"}
        pending={statusMutation.isPending}
        onConfirm={() => statusMutation.mutate(service.status === "ACTIVE" ? "INACTIVE" : "ACTIVE")}
      />

      <ConfirmDialog
        open={publishOpen}
        onOpenChange={setPublishOpen}
        title={service.isPublished ? `Unpublish "${service.name}"?` : `Publish "${service.name}"?`}
        description={
          service.isPublished
            ? "This service will no longer be marked as published."
            : "Publishing requires the service and its category to be active."
        }
        confirmLabel={service.isPublished ? "Unpublish" : "Publish"}
        variant="default"
        pending={publishMutation.isPending}
        onConfirm={() => publishMutation.mutate(!service.isPublished)}
      />
    </div>
  );
}

