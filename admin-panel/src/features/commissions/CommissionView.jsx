"use client";

import { useEffect, useId, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { formatDateTime } from "@/features/users/user-filters";
import { commissionKeys, getCommission, saveCommission } from "@/lib/api/commissions";
import { PERCENT_MAX, commissionFormSchema, exampleText, percentText } from "./commission-schema";
import { PAGE_DESCRIPTION, PAGE_TITLE } from "./page-text";

export function CommissionView() {
  const queryClient = useQueryClient();
  const inputId = useId();
  const [serverError, setServerError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [pendingValue, setPendingValue] = useState(null); // waiting for confirmation

  const query = useQuery({ queryKey: commissionKeys.all, queryFn: ({ signal }) => getCommission(signal) });
  const data = query.data;

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isDirty },
  } = useForm({ resolver: zodResolver(commissionFormSchema), defaultValues: { commissionPercent: "" } });

  useEffect(() => {
    if (data) reset({ commissionPercent: percentText(data.commissionPercent) });
  }, [data, reset]);

  const example = exampleText(useWatch({ control, name: "commissionPercent" }));

  const mutation = useMutation({
    mutationFn: (value) => saveCommission({ commissionPercent: value, expectedVersion: data.version }),
    onSuccess: (saved) => {
      queryClient.setQueryData(commissionKeys.all, saved);
      setPendingValue(null);
      toast.success(saved.changed ? `${PAGE_TITLE} saved.` : "No changes to save.");
    },
    onError: (err) => {
      setPendingValue(null);
      setConflict(err?.code === "SETTINGS_CHANGED");
      const msg = err?.message || "Could not save the commission.";
      setServerError(msg);
      toast.error(msg);
    },
  });

  const reload = async () => {
    const result = await query.refetch();
    if (!result.data) return;
    setConflict(false);
    setServerError("");
    reset({ commissionPercent: percentText(result.data.commissionPercent) });
  };

  if (query.isLoading) return <LoadingSkeleton count={3} />;
  if (query.isError) return <ErrorState title="Could not load the commission" error={query.error} onRetry={query.refetch} />;
  if (!data) return null;

  const current = data.commissionPercent === null ? "Not set (no commission)" : `${percentText(data.commissionPercent)}%`;
  const onSubmit = (values) => {
    setServerError("");
    setPendingValue(Number(values.commissionPercent));
  };

  return (
    <div className="space-y-6">
      <PageHeader title={PAGE_TITLE} description={PAGE_DESCRIPTION} actions={<Badge variant="secondary">Now: {current}</Badge>} />

      <form onSubmit={handleSubmit(onSubmit)} noValidate aria-label={PAGE_TITLE}>
        <Card>
          <CardHeader>
            <CardTitle>Commission percentage</CardTitle>
            <CardDescription>
              Applies to cash payments that providers confirm after you save. Payments already recorded keep their old rate.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {serverError && (
              <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
                <span>{serverError}</span>
                {conflict && (
                  <Button type="button" variant="outline" size="sm" onClick={reload}>
                    <RefreshCw className="mr-1.5 size-4" aria-hidden="true" />
                    Reload current value
                  </Button>
                )}
              </div>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor={inputId}>Commission</Label>
              <div className="flex items-center gap-2">
                <Input
                  id={inputId}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="e.g. 10"
                  aria-describedby={`${inputId}-help`}
                  aria-invalid={errors.commissionPercent ? "true" : undefined}
                  disabled={mutation.isPending}
                  className="max-w-32"
                  {...register("commissionPercent")}
                />
                <span className="text-sm text-muted-foreground">%</span>
              </div>
              <p id={`${inputId}-help`} className="text-xs text-muted-foreground">
                {example || `From 0 to ${PERCENT_MAX}. 0 means no commission.`}
              </p>
              {errors.commissionPercent && <p className="text-xs text-destructive">{errors.commissionPercent.message}</p>}
            </div>
            <div>
              <Button type="submit" disabled={mutation.isPending || !isDirty || conflict}>
                {mutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
                Save commission
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      <Card>
        <CardHeader>
          <CardTitle>Recent changes</CardTitle>
        </CardHeader>
        <CardContent>
          {data.history.length === 0 ? (
            <p className="text-sm text-muted-foreground">The commission has not been set yet.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {data.history.map((h) => (
                <li key={`${h.effectiveFrom}-${h.commissionPercent}`} className="flex flex-wrap justify-between gap-2 py-2">
                  <span className="font-medium">{percentText(h.commissionPercent)}%</span>
                  <span className="text-muted-foreground">
                    {formatDateTime(h.effectiveFrom)} – {h.effectiveUntil ? formatDateTime(h.effectiveUntil) : "now"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={pendingValue !== null}
        onOpenChange={(open) => (!open ? setPendingValue(null) : undefined)}
        title="Change the commission?"
        description={pendingValue !== null ? `New commission: ${pendingValue}%. Current: ${current}. ${exampleText(pendingValue)}` : undefined}
        confirmLabel="Save"
        pending={mutation.isPending}
        onConfirm={() => mutation.mutate(pendingValue)}
      />
    </div>
  );
}
