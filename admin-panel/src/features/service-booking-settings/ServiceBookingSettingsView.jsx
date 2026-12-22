"use client";

import { useEffect, useId, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Loader2, Lock, RefreshCw, RotateCcw } from "lucide-react";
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
import { getServiceBookingSettings, saveServiceBookingSettings, serviceBookingSettingsKeys } from "@/lib/api/service-bookings";
import { CUTOFF_MAX, CUTOFF_MIN, bookingSettingsFormSchema, cutoffRule, describeMinutes, toFormValues } from "./settings-schema";
import { PAGE_DESCRIPTION, PAGE_TITLE } from "./page-text";

function ReadOnlyValue({ label, value, help }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm text-foreground">{value}</dd>
      {help && <p className="mt-0.5 text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}

export function ServiceBookingSettingsView() {
  const queryClient = useQueryClient();
  const access = useAdminAccess();
  const inputId = useId();
  const [serverError, setServerError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [pendingValue, setPendingValue] = useState(null); // value waiting for confirmation

  const settingsQuery = useQuery({
    queryKey: serviceBookingSettingsKeys.all,
    queryFn: ({ signal }) => getServiceBookingSettings(signal),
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
  } = useForm({ resolver: zodResolver(bookingSettingsFormSchema), defaultValues: toFormValues(null) });

  useEffect(() => {
    if (data?.settings) reset(toFormValues(data.settings));
  }, [data, reset]);

  const typed = useWatch({ control, name: "cancelCutoffMinutes" });
  const typedRule = cutoffRule(typed);

  const mutation = useMutation({
    mutationFn: (value) => saveServiceBookingSettings({ cancelCutoffMinutes: value, expectedVersion: data.version }),
    onSuccess: (saved) => {
      queryClient.setQueryData(serviceBookingSettingsKeys.all, saved);
      reset(toFormValues(saved.settings));
      setPendingValue(null);
      toast.success(saved.changed?.length ? `${PAGE_TITLE} saved.` : "No changes to save.");
    },
    onError: (err) => {
      setPendingValue(null);
      if (err?.code === "SETTINGS_CHANGED") {
        setConflict(true);
      } else if (Array.isArray(err?.details)) {
        for (const d of err.details) if (d?.field === "cancelCutoffMinutes" && d?.message) setError("cancelCutoffMinutes", { message: d.message });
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

  const { settings, defaults, limits } = data;
  const min = limits?.cancelCutoffMinutes?.min ?? CUTOFF_MIN;
  const max = limits?.cancelCutoffMinutes?.max ?? CUTOFF_MAX;
  const disabled = !canEdit || mutation.isPending;

  const onSubmit = (values) => {
    setServerError("");
    setPendingValue(Number(values.cancelCutoffMinutes));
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

      {data.invalidStoredValue && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          The saved booking settings were invalid, so the default values are in use. Saving this form replaces them.
        </p>
      )}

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
            <CardTitle>Cancellation by the customer</CardTitle>
            <CardDescription>Applies to new cancellation requests within a minute of saving.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6">
            <ReadOnlyValue
              label="Pending bookings"
              value="Can be cancelled at any time"
              help="A booking the provider has not answered yet can always be cancelled. This rule is fixed."
            />

            <div className="grid gap-1.5">
              <Label htmlFor={inputId}>Accepted bookings: cancellation cutoff</Label>
              <div className="flex items-center gap-2">
                <Input
                  id={inputId}
                  inputMode="numeric"
                  autoComplete="off"
                  aria-describedby={`${inputId}-help`}
                  aria-invalid={errors.cancelCutoffMinutes ? "true" : undefined}
                  disabled={disabled}
                  className="max-w-32"
                  {...register("cancelCutoffMinutes")}
                />
                <span className="text-sm text-muted-foreground">minutes before the start</span>
              </div>
              <p id={`${inputId}-help`} className="text-xs text-muted-foreground">
                Customers can cancel an accepted booking {typedRule || "until this many minutes before the scheduled time"}. Allowed: {min}–{max} minutes (up to 7 days). Default: {defaults?.cancelCutoffMinutes ?? 60} minutes.
              </p>
              {errors.cancelCutoffMinutes && <p className="text-xs text-destructive">{errors.cancelCutoffMinutes.message}</p>}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Other booking rules</CardTitle>
            <CardDescription>In effect now. These are not changed on this page.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-3">
              <ReadOnlyValue label="Earliest booking time" value={`${describeMinutes(settings.minLeadMinutes)} from now`} />
              <ReadOnlyValue label="Latest booking time" value={`${settings.maxAdvanceDays} days ahead`} />
              <ReadOnlyValue label="Open requests per customer" value={String(settings.maxOpenRequests)} />
            </dl>
          </CardContent>
        </Card>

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
                Use default value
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
        open={pendingValue !== null}
        onOpenChange={(open) => (!open ? setPendingValue(null) : undefined)}
        title="Save the cancellation cutoff?"
        description={
          pendingValue !== null
            ? `From now on, customers can cancel an accepted booking ${cutoffRule(pendingValue)} (currently ${cutoffRule(settings.cancelCutoffMinutes)}).`
            : undefined
        }
        confirmLabel="Save"
        pending={mutation.isPending}
        onConfirm={() => mutation.mutate(pendingValue)}
      />
    </div>
  );
}
