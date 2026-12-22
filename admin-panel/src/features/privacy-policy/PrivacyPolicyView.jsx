"use client";

import { useEffect, useId, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Lock, RefreshCw } from "lucide-react";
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
import { getPrivacyPolicy, privacyPolicyKeys, savePrivacyPolicy } from "@/lib/api/privacy-policy";
import { CONTENT_MAX, policyFormSchema, toFormValues, toSections } from "./policy-schema";
import { PAGE_DESCRIPTION, PAGE_TITLE } from "./page-text";

function FieldError({ error }) {
  return error ? <p className="text-xs text-destructive">{error.message}</p> : null;
}

/** The text as the app receives it: split into sections. */
function PolicyPreview({ title, effectiveDate, content }) {
  const sections = toSections(content);
  return (
    <div role="region" aria-label="Preview" className="max-h-[36rem] space-y-4 overflow-y-auto rounded-lg border border-border bg-muted/30 p-4 text-sm">
      <div>
        <p className="text-lg font-semibold text-foreground">{title || PAGE_TITLE}</p>
        {effectiveDate && <p className="text-xs text-muted-foreground">Effective from {effectiveDate}</p>}
      </div>
      {sections.length === 0 && <p className="text-muted-foreground">Nothing written yet.</p>}
      {sections.map((section, index) => (
        <div key={index} className="space-y-1">
          {section.heading && <p className="font-semibold text-foreground">{section.heading}</p>}
          {section.body && <p className="break-words whitespace-pre-wrap text-muted-foreground">{section.body}</p>}
        </div>
      ))}
    </div>
  );
}

export function PrivacyPolicyView() {
  const queryClient = useQueryClient();
  const access = useAdminAccess();
  const base = useId();
  const [serverError, setServerError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [pendingValues, setPendingValues] = useState(null); // values waiting for confirmation

  const policyQuery = useQuery({
    queryKey: privacyPolicyKeys.all,
    queryFn: ({ signal }) => getPrivacyPolicy(signal),
    // A background refetch would replace text that is still being written.
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const data = policyQuery.data;
  // The server decides; the session flag only hides controls early.
  const canEdit = Boolean(data?.canEdit && access?.isSuperAdmin);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    control,
    formState: { errors, isDirty },
  } = useForm({ resolver: zodResolver(policyFormSchema), defaultValues: toFormValues(null) });
  const typed = useWatch({ control });

  useEffect(() => {
    if (data) reset(toFormValues(data.policy));
  }, [data, reset]);

  const mutation = useMutation({
    mutationFn: (values) => savePrivacyPolicy({ ...values, expectedVersion: data.version }),
    onSuccess: (saved) => {
      queryClient.setQueryData(privacyPolicyKeys.all, saved);
      setPendingValues(null);
      toast.success("Privacy policy saved. The app shows it now.");
    },
    onError: (err) => {
      setPendingValues(null);
      if (err?.code === "SETTINGS_CHANGED") setConflict(true);
      if (Array.isArray(err?.details)) {
        for (const d of err.details) if (d?.field && d?.message) setError(d.field, { message: d.message });
      }
      const msg = err?.message || "Could not save the privacy policy.";
      setServerError(msg);
      toast.error(msg);
    },
  });

  const reload = async () => {
    const result = await policyQuery.refetch();
    if (!result.data) return;
    reset(toFormValues(result.data.policy));
    setConflict(false);
    setServerError("");
  };

  if (policyQuery.isLoading) return <LoadingSkeleton count={4} />;
  if (policyQuery.isError && !data) {
    return <ErrorState title="Could not load the privacy policy" error={policyQuery.error} onRetry={policyQuery.refetch} />;
  }
  if (!data) return null;

  const disabled = !canEdit || mutation.isPending;

  return (
    <div className="space-y-6">
      <PageHeader
        title={PAGE_TITLE}
        description={PAGE_DESCRIPTION}
        actions={<Badge variant="secondary">{data.policy ? "Live in the app" : "Not published yet"}</Badge>}
      />

      {!canEdit && (
        <p role="note" className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          <Lock className="size-4 shrink-0" aria-hidden="true" />
          You can read the policy. Only a Super Admin can change it.
        </p>
      )}

      {serverError && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between"
        >
          <span>
            {serverError}
            {conflict && " Copy any text you want to keep before reloading."}
          </span>
          {conflict && (
            <Button type="button" variant="outline" size="sm" onClick={reload}>
              <RefreshCw className="mr-1.5 size-4" aria-hidden="true" />
              Reload current policy
            </Button>
          )}
        </div>
      )}

      <form
        className="space-y-6"
        noValidate
        aria-label={PAGE_TITLE}
        onSubmit={handleSubmit((values) => {
          setServerError("");
          setPendingValues(values);
        })}
      >
        <div className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Policy text</CardTitle>
              <CardDescription>Start a line with ## to make it a heading, for example: ## Information we collect</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
                <div className="grid content-start gap-1.5">
                  <Label htmlFor={`${base}-title`}>Title</Label>
                  <Input id={`${base}-title`} autoComplete="off" disabled={disabled} aria-invalid={errors.title ? "true" : undefined} {...register("title")} />
                  <FieldError error={errors.title} />
                </div>
                <div className="grid content-start gap-1.5">
                  <Label htmlFor={`${base}-date`}>Effective from</Label>
                  <Input
                    id={`${base}-date`}
                    type="date"
                    disabled={disabled}
                    aria-invalid={errors.effectiveDate ? "true" : undefined}
                    {...register("effectiveDate")}
                  />
                  <FieldError error={errors.effectiveDate} />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${base}-content`}>Text</Label>
                <textarea
                  id={`${base}-content`}
                  rows={20}
                  disabled={disabled}
                  aria-invalid={errors.content ? "true" : undefined}
                  placeholder="Write or paste the policy here."
                  className="w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
                  {...register("content")}
                />
                <FieldError error={errors.content} />
                <p className="text-right text-xs text-muted-foreground tabular-nums">
                  {(typed.content ?? "").length}/{CONTENT_MAX}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Preview</CardTitle>
              <CardDescription>How the text is divided for the app.</CardDescription>
            </CardHeader>
            <CardContent>
              <PolicyPreview title={typed.title} effectiveDate={typed.effectiveDate} content={typed.content ?? ""} />
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {data.updatedAt
              ? `Last saved ${formatDateTime(data.updatedAt)}${data.updatedBy?.fullName ? ` by ${data.updatedBy.fullName}` : ""}.`
              : "Users see nothing until the first save."}
          </p>
          {canEdit && (
            <Button type="submit" disabled={mutation.isPending || !isDirty || conflict}>
              {mutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
              Save and publish
            </Button>
          )}
        </div>
      </form>

      <ConfirmDialog
        open={pendingValues !== null}
        onOpenChange={(open) => (!open ? setPendingValues(null) : undefined)}
        title="Publish this privacy policy?"
        description={
          data.policy
            ? "App users see the new text immediately. It replaces the current text, and the old text is not kept."
            : "App users see it immediately."
        }
        confirmLabel="Publish"
        pending={mutation.isPending}
        onConfirm={() => mutation.mutate(pendingValues)}
      />
    </div>
  );
}
