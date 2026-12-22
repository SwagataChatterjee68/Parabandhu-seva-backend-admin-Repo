"use client";

import { useEffect, useId, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Lock, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { formatDateTime } from "@/features/users/user-filters";
import { discoverySettingsKeys, getDiscoverySettings, saveDiscoverySettings } from "@/lib/api/discovery-settings";
import { SYSTEM_RADIUS_LIMIT_KM, discoverySettingsFormSchema, previewRadii, toFormValues, toSettingsPayload } from "./settings-schema";
import { PAGE_DESCRIPTION, PAGE_TITLE } from "./page-text";

/**
 * Help text for the two radius ceilings. Both numbers come from the backend:
 *  - technicalMaxRadiusKm: the saved setting (default 200 km). Initial and
 *    maximum search radius can never be larger.
 *  - systemRadiusLimitKm: fixed in the backend code (500 km). The technical
 *    maximum itself can be set up to this value, never beyond.
 */
export function technicalMaxHelp(systemRadiusLimitKm = SYSTEM_RADIUS_LIMIT_KM) {
  return `Safety ceiling that protects database performance: the initial and maximum search radius can never be larger than this. It can be set up to ${systemRadiusLimitKm} km, the fixed system limit.`;
}

export function maxRadiusHelp(technicalMaxRadiusKm) {
  const ceiling = Number(technicalMaxRadiusKm);
  const suffix = Number.isFinite(ceiling) && ceiling > 0 ? ` Cannot exceed the technical maximum radius (currently ${ceiling} km).` : " Cannot exceed the technical maximum radius.";
  return `The search never goes beyond this distance.${suffix}`;
}

/** Label, unit and help text for each number setting. */
const RADIUS_FIELDS = [
  {
    name: "initialRadiusKm",
    label: "Initial search radius",
    unit: "km",
    help: "Customers first see providers within this distance.",
  },
  {
    name: "radiusStepKm",
    label: "Radius step",
    unit: "km",
    help: "How much the search grows each time when too few providers are found.",
  },
  {
    name: "maxRadiusKm",
    label: "Maximum search radius",
    unit: "km",
    help: ({ technicalMaxRadiusKm }) => maxRadiusHelp(technicalMaxRadiusKm),
  },
  {
    name: "technicalMaxRadiusKm",
    label: "Technical maximum radius",
    unit: "km",
    help: ({ systemRadiusLimitKm }) => technicalMaxHelp(systemRadiusLimitKm),
  },
  {
    name: "minResultsBeforeExpand",
    label: "Minimum providers before expanding",
    unit: "providers",
    help: "The search widens until at least this many providers are found (or the maximum radius is reached).",
  },
];

const AVAILABILITY_FIELDS = [
  {
    name: "onlineTtlSeconds",
    label: "Online timeout",
    unit: "seconds",
    help: "A provider whose app has not checked in for this long is shown as Offline (60–3600).",
  },
  {
    name: "distanceBandKm",
    label: "Distance band",
    unit: "km",
    help: "0 = strictly nearest first. Above 0, providers within the same band are ordered Available → Busy → Offline.",
  },
  {
    name: "distancePrecisionKm",
    label: "Distance rounding",
    unit: "km",
    help: "Distances shown to customers are rounded to this step for provider privacy (0.1–5).",
  },
];

const TOGGLES = [
  { name: "hideOfflineProviders", label: "Hide offline providers", help: "When on, customers only see providers that are online." },
  { name: "hideBusyProviders", label: "Hide busy providers", help: "When on, providers marked Busy are not shown." },
];

function NumberField({ field, register, error, disabled, helpContext }) {
  const id = useId();
  const helpId = `${id}-help`;
  const help = typeof field.help === "function" ? field.help(helpContext) : field.help;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{field.label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          aria-describedby={helpId}
          aria-invalid={error ? "true" : undefined}
          disabled={disabled}
          className="max-w-40"
          {...register(field.name)}
        />
        <span className="text-sm text-muted-foreground">{field.unit}</span>
      </div>
      <p id={helpId} className="text-xs text-muted-foreground">
        {help}
      </p>
      {error && <p className="text-xs text-destructive">{error.message}</p>}
    </div>
  );
}

function ToggleField({ field, register, disabled }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        disabled={disabled}
        aria-describedby={`${id}-help`}
        className="mt-0.5 size-4 rounded border-input accent-primary disabled:cursor-not-allowed"
        {...register(field.name)}
      />
      <div>
        <Label htmlFor={id}>{field.label}</Label>
        <p id={`${id}-help`} className="mt-0.5 text-xs text-muted-foreground">
          {field.help}
        </p>
      </div>
    </div>
  );
}

export function DiscoverySettingsView() {
  const queryClient = useQueryClient();
  const access = useAdminAccess();
  const [serverError, setServerError] = useState("");

  const settingsQuery = useQuery({
    queryKey: discoverySettingsKeys.all,
    queryFn: ({ signal }) => getDiscoverySettings(signal),
  });
  const data = settingsQuery.data;
  // The server decides; the session flag only hides controls early.
  const canEdit = Boolean(data?.canEdit && access?.isSuperAdmin);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    control,
    formState: { errors, isDirty },
  } = useForm({ resolver: zodResolver(discoverySettingsFormSchema), defaultValues: toFormValues(null) });

  useEffect(() => {
    if (data?.settings) reset(toFormValues(data.settings));
  }, [data, reset]);

  const [initialRadiusKm, radiusStepKm, maxRadiusKm, technicalMaxRadiusKm] = useWatch({
    control,
    name: ["initialRadiusKm", "radiusStepKm", "maxRadiusKm", "technicalMaxRadiusKm"],
  });
  const radii = previewRadii({ initialRadiusKm, radiusStepKm, maxRadiusKm });
  // The system limit is reported by the backend (limits.systemRadiusLimitKm).
  const helpContext = { technicalMaxRadiusKm, systemRadiusLimitKm: data?.limits?.systemRadiusLimitKm ?? SYSTEM_RADIUS_LIMIT_KM };

  const mutation = useMutation({
    mutationFn: (payload) => saveDiscoverySettings(payload),
    onSuccess: (saved) => {
      queryClient.setQueryData(discoverySettingsKeys.all, saved);
      reset(toFormValues(saved.settings));
      toast.success(saved.changed?.length ? `${PAGE_TITLE} saved.` : "No changes to save.");
    },
    onError: (err) => {
      if (Array.isArray(err?.details)) {
        for (const d of err.details) if (d?.field && d?.message) setError(d.field, { message: d.message });
      }
      const msg = err?.message || `Could not save the ${PAGE_TITLE}.`;
      setServerError(msg);
      toast.error(msg);
    },
  });

  if (settingsQuery.isLoading) return <LoadingSkeleton count={6} />;
  if (settingsQuery.isError) {
    return <ErrorState title={`Could not load the ${PAGE_TITLE}`} error={settingsQuery.error} onRetry={settingsQuery.refetch} />;
  }
  if (!data) return null;

  const disabled = !canEdit || mutation.isPending;
  const onSubmit = (values) => {
    setServerError("");
    mutation.mutate(toSettingsPayload(values));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={PAGE_TITLE}
        description={PAGE_DESCRIPTION}
        actions={
          data.source === "default" ? (
            <Badge variant="secondary">Using default values</Badge>
          ) : (
            <Badge variant="secondary">Saved</Badge>
          )
        }
      />

      {!canEdit && (
        <p role="note" className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          <Lock className="size-4 shrink-0" aria-hidden="true" />
          You can view these settings. Only a Super Admin can change them.
        </p>
      )}

      {data.invalidStoredValue && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          The saved settings were invalid, so the default values are in use. Saving this form replaces them.
        </p>
      )}

      <form className="space-y-6" onSubmit={handleSubmit(onSubmit)} noValidate aria-label={PAGE_TITLE}>
        {serverError && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {serverError}
          </p>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Search radius</CardTitle>
            <CardDescription>The search starts small and grows step by step until enough providers are found.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            {RADIUS_FIELDS.map((f) => (
              <NumberField key={f.name} field={f} register={register} error={errors[f.name]} disabled={disabled} helpContext={helpContext} />
            ))}
            <div className="sm:col-span-2" aria-live="polite">
              <p className="text-sm font-medium text-foreground">Radius progression preview</p>
              {radii.length ? (
                <ol aria-label="Radius progression" className="mt-2 flex flex-wrap items-center gap-2">
                  {radii.map((r, i) => (
                    <li key={r} className="flex items-center gap-2">
                      <span className="rounded-md border border-border bg-muted px-2 py-0.5 text-sm tabular-nums">{r} km</span>
                      {i < radii.length - 1 && <span aria-hidden="true" className="text-muted-foreground">→</span>}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-1 text-sm text-muted-foreground">Enter valid radius values to see the progression.</p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Availability and results</CardTitle>
            <CardDescription>Online status, ordering and what customers see.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            {AVAILABILITY_FIELDS.map((f) => (
              <NumberField key={f.name} field={f} register={register} error={errors[f.name]} disabled={disabled} />
            ))}
            <div className="grid gap-4 sm:col-span-2">
              {TOGGLES.map((f) => (
                <ToggleField key={f.name} field={f} register={register} disabled={disabled} />
              ))}
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {data.updatedAt ? `Last saved ${formatDateTime(data.updatedAt)}${data.updatedBy?.fullName ? ` by ${data.updatedBy.fullName}` : ""}.` : "Not saved yet: the default values are in use."}
          </p>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => reset(toFormValues(data.defaults), { keepDefaultValues: true })}>
                <RotateCcw className="mr-1.5 size-4" aria-hidden="true" />
                Use default values
              </Button>
              <Button type="submit" disabled={mutation.isPending || !isDirty}>
                {mutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
                Save settings
              </Button>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}
