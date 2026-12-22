"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Info, Loader2, Lock, RefreshCw, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { formatDateTime } from "@/features/users/user-filters";
import { PAGE_HREF as SEARCH_CONFIG_HREF, PAGE_TITLE as SEARCH_CONFIG_TITLE } from "@/features/discovery-settings/page-text";
import { getProviderCoverageSettings, providerCoverageSettingsKeys, saveProviderCoverageSettings } from "@/lib/api/provider-coverage";
import {
  AREAS_LIMIT,
  DEFAULT_COVERAGE_SETTINGS,
  RADIUS_LIMIT_KM,
  SETTING_LABELS,
  coverageSettingsFormSchema,
  describeChanges,
  formatKm,
  toFormValues,
  toRequestBody,
} from "./settings-schema";
import { PAGE_DESCRIPTION, PAGE_TITLE } from "./page-text";

const FORM_FIELDS = Object.keys(SETTING_LABELS);

/** One numeric setting: label, input with unit, help text and its error. */
function NumberSetting({ id, label, unit, help, error, disabled, inputMode, registration }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          inputMode={inputMode}
          autoComplete="off"
          aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
          aria-invalid={error ? "true" : undefined}
          disabled={disabled}
          className="max-w-32"
          {...registration}
        />
        {unit && <span className="text-sm text-muted-foreground">{unit}</span>}
      </div>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {help}
      </p>
      {error && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function ProviderCoverageSettingsView() {
  const queryClient = useQueryClient();
  const access = useAdminAccess();
  const baseId = useId();
  const [serverError, setServerError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [pendingValues, setPendingValues] = useState(null); // values waiting for confirmation

  const settingsQuery = useQuery({
    queryKey: providerCoverageSettingsKeys.all,
    queryFn: ({ signal }) => getProviderCoverageSettings(signal),
  });
  const data = settingsQuery.data;
  // The server decides; the session flag only hides controls early.
  const canEdit = Boolean(data?.canEdit && access?.isSuperAdmin);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isDirty },
  } = useForm({ resolver: zodResolver(coverageSettingsFormSchema), defaultValues: toFormValues(null) });

  useEffect(() => {
    if (data?.settings) reset(toFormValues(data.settings));
  }, [data, reset]);

  const mutation = useMutation({
    mutationFn: (body) => saveProviderCoverageSettings({ ...body, expectedVersion: data.version }),
    onSuccess: (saved) => {
      queryClient.setQueryData(providerCoverageSettingsKeys.all, saved);
      reset(toFormValues(saved.settings));
      setPendingValues(null);
      setServerError("");
      toast.success(saved.changed?.length ? `${PAGE_TITLE} saved.` : "No changes to save.");
    },
    onError: (err) => {
      setPendingValues(null);
      if (err?.code === "SETTINGS_CHANGED") {
        setConflict(true);
      } else if (Array.isArray(err?.details)) {
        for (const d of err.details) {
          if (FORM_FIELDS.includes(d?.field) && d?.message) setError(d.field, { message: d.message });
        }
      }
      const msg = err?.message || `Could not save the ${PAGE_TITLE}.`;
      setServerError(msg);
      toast.error(msg);
    },
  });

  const reload = async () => {
    setConflict(false);
    setServerError("");
    const result = await settingsQuery.refetch();
    if (result.data?.settings) reset(toFormValues(result.data.settings));
  };

  if (settingsQuery.isLoading) return <LoadingSkeleton count={4} />;
  if (settingsQuery.isError) {
    return <ErrorState title={`Could not load the ${PAGE_TITLE}`} error={settingsQuery.error} onRetry={settingsQuery.refetch} />;
  }
  if (!data) return null;

  const { settings, defaults = DEFAULT_COVERAGE_SETTINGS, limits } = data;
  const radiusMax = limits?.radiusKm?.max ?? RADIUS_LIMIT_KM;
  const areasMax = limits?.maxAreasPerListing?.max ?? AREAS_LIMIT;
  const disabled = !canEdit || mutation.isPending;
  const invalidStored = Array.isArray(data.invalidStoredValue) ? data.invalidStoredValue : data.invalidStoredValue ? [] : null;
  const changes = pendingValues ? describeChanges(settings, pendingValues) : [];

  const onSubmit = (values) => {
    setServerError("");
    setPendingValues(toRequestBody(values));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={PAGE_TITLE}
        description={PAGE_DESCRIPTION}
        actions={<Badge variant="secondary">{data.source === "default" ? "Using default values" : "Saved"}</Badge>}
      />

      {!canEdit && (
        <p role="note" className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          <Lock className="size-4 shrink-0" aria-hidden="true" />
          You can view these settings. Only a Super Admin can change them.
        </p>
      )}

      {invalidStored && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div>
            <p>The saved coverage settings were invalid, so the default values are in use. Saving this form replaces them.</p>
            {invalidStored.length > 0 && (
              <ul className="mt-1 list-disc pl-5 text-xs">
                {invalidStored.map((d) => (
                  <li key={`${d.field}-${d.message}`}>{d.message}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <p className="flex items-start gap-2 rounded-lg bg-brand-green-soft px-3 py-2 text-sm text-foreground">
        <Info className="mt-0.5 size-4 shrink-0 text-brand-green" aria-hidden="true" />
        <span>
          These limits apply to providers. How far customers search is set separately in{" "}
          <Link href={SEARCH_CONFIG_HREF} className="font-medium text-primary hover:underline">
            {SEARCH_CONFIG_TITLE}
          </Link>
          .
        </span>
      </p>

      <form className="space-y-6" onSubmit={handleSubmit(onSubmit)} noValidate aria-label={PAGE_TITLE}>
        {serverError && (
          <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
            <span>{serverError}</span>
            {conflict && (
              <Button type="button" variant="outline" size="sm" onClick={reload}>
                <RefreshCw className="mr-1.5 size-4" aria-hidden="true" />
                Reload current settings
              </Button>
            )}
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Coverage radius</CardTitle>
            <CardDescription>The distance from a provider&apos;s location within which they offer a service.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6 md:grid-cols-2">
            <NumberSetting
              id={`${baseId}-default`}
              label={SETTING_LABELS.defaultRadiusKm}
              unit="km"
              inputMode="decimal"
              disabled={disabled}
              registration={register("defaultRadiusKm")}
              error={errors.defaultRadiusKm?.message}
              help={`Used when a provider does not choose a radius. Cannot be greater than the maximum. Default: ${formatKm(defaults.defaultRadiusKm)}.`}
            />
            <NumberSetting
              id={`${baseId}-max`}
              label={SETTING_LABELS.maxRadiusKm}
              unit="km"
              inputMode="decimal"
              disabled={disabled}
              registration={register("maxRadiusKm")}
              error={errors.maxRadiusKm?.message}
              help={`Largest radius a provider may save, up to ${radiusMax} km with at most 2 decimals. Lowering it never changes saved radii, but approval is refused while a saved radius is above it. Default: ${formatKm(defaults.maxRadiusKm)}.`}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Additional Service Areas and changes</CardTitle>
            <CardDescription>Extra circles a provider can add to a listing, and whether approved providers can change their coverage.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6 md:grid-cols-2">
            <NumberSetting
              id={`${baseId}-areas`}
              label={SETTING_LABELS.maxAreasPerListing}
              unit="areas"
              inputMode="numeric"
              disabled={disabled}
              registration={register("maxAreasPerListing")}
              error={errors.maxAreasPerListing?.message}
              help={`Whole number from 0 to ${areasMax} (0 = no Additional Service Areas). Lowering it never removes saved areas. Default: ${defaults.maxAreasPerListing}.`}
            />
            <div className="grid content-start gap-1.5">
              <span className="text-sm font-medium text-foreground">{SETTING_LABELS.allowProviderCoverageUpdatesAfterApproval}</span>
              <label htmlFor={`${baseId}-updates`} className="flex items-start gap-2 text-sm text-foreground">
                <input
                  id={`${baseId}-updates`}
                  type="checkbox"
                  disabled={disabled}
                  aria-describedby={`${baseId}-updates-help`}
                  className="mt-0.5 size-4 shrink-0 accent-primary disabled:opacity-50"
                  {...register("allowProviderCoverageUpdatesAfterApproval")}
                />
                Approved providers can change their Base Location, coverage radius and Additional Service Areas
              </label>
              <p id={`${baseId}-updates-help`} className="text-xs text-muted-foreground">
                When off, only an admin can correct an approved provider&apos;s radius. Default: {defaults.allowProviderCoverageUpdatesAfterApproval ? "allowed" : "not allowed"}.
              </p>
              {errors.allowProviderCoverageUpdatesAfterApproval && (
                <p className="text-xs text-destructive">{errors.allowProviderCoverageUpdatesAfterApproval.message}</p>
              )}
            </div>
          </CardContent>
        </Card>

        {Array.isArray(data.rules) && data.rules.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Rules</CardTitle>
              <CardDescription>Enforced by the server.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {data.rules.map((rule) => (
                  <li key={rule}>{rule}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {data.updatedAt
              ? `Last saved ${formatDateTime(data.updatedAt)}${data.updatedBy?.fullName ? ` by ${data.updatedBy.fullName}` : ""}.`
              : "Not saved yet: the default values are in use."}
          </p>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={mutation.isPending}
                onClick={() => reset(toFormValues(defaults), { keepDefaultValues: true })}
              >
                <RotateCcw className="mr-1.5 size-4" aria-hidden="true" />
                Use default values
              </Button>
              <Button type="submit" disabled={mutation.isPending || !isDirty || conflict}>
                {mutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
                Save settings
              </Button>
            </div>
          )}
        </div>
      </form>

      <ConfirmDialog
        open={pendingValues !== null}
        onOpenChange={(open) => (!open ? setPendingValues(null) : undefined)}
        title="Save the provider coverage settings?"
        description="New limits apply to provider saves and approvals from now on. Saved provider radii and areas are not changed."
        confirmLabel="Save"
        pending={mutation.isPending}
        onConfirm={() => mutation.mutate(pendingValues)}
      >
        {changes.length > 0 ? (
          <ul className="space-y-1 rounded-lg bg-muted px-3 py-2 text-sm" aria-label="Changes">
            {changes.map((c) => (
              <li key={c.key}>
                <span className="font-medium text-foreground">{c.label}:</span> {c.from} → {c.to}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No values differ from the saved settings.</p>
        )}
      </ConfirmDialog>
    </div>
  );
}
