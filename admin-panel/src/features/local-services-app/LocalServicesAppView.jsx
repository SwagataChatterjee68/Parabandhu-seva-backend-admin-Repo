"use client";

import { useEffect, useId, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Lock, Plus, RefreshCw, Trash2 } from "lucide-react";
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
import { getLocalServicesApp, localServicesAppKeys, saveLocalServicesApp } from "@/lib/api/local-services-app";
import { MAX_FAQS, appContentSchema, toFormValues, toPayload } from "./app-content-schema";
import { PopularServicesCard } from "./PopularServicesCard";
import { PAGE_DESCRIPTION, PAGE_TITLE } from "./page-text";

const TEXTAREA =
  "w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30";

const CONTACTS = [
  { name: "phone", label: "Support phone", placeholder: "+91 98765 43210", type: "tel" },
  { name: "whatsapp", label: "WhatsApp number", placeholder: "+919876543210", type: "tel" },
  { name: "email", label: "Support email", placeholder: "support@example.com", type: "email" },
  { name: "hours", label: "Support hours", placeholder: "Every day, 9 AM - 8 PM", type: "text" },
];

function Field({ id, label, error, children }) {
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error && <p className="text-xs text-destructive">{error.message}</p>}
    </div>
  );
}

const LiveBadge = ({ live }) => <Badge variant="secondary">{live ? "Live in the app" : "Not published yet"}</Badge>;

export function LocalServicesAppView() {
  const queryClient = useQueryClient();
  const access = useAdminAccess();
  const base = useId();
  const [serverError, setServerError] = useState("");
  const [conflict, setConflict] = useState(false);

  const query = useQuery({
    queryKey: localServicesAppKeys.all,
    queryFn: ({ signal }) => getLocalServicesApp(signal),
    // A background refetch would replace text that is still being written.
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const data = query.data;
  // The server decides; the session flag only hides controls early.
  const canEdit = Boolean(data?.canEdit && access?.isSuperAdmin);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    control,
    formState: { errors, isDirty },
  } = useForm({ resolver: zodResolver(appContentSchema), defaultValues: toFormValues(null) });
  const popular = useFieldArray({ control, name: "popular" });
  const faqs = useFieldArray({ control, name: "help.faqs" });

  useEffect(() => {
    if (data) reset(toFormValues(data));
  }, [data, reset]);

  const mutation = useMutation({
    mutationFn: (values) => saveLocalServicesApp({ ...toPayload(values), expectedVersion: data.version }),
    onSuccess: (saved) => {
      queryClient.setQueryData(localServicesAppKeys.all, saved);
      toast.success("Saved. The app shows it now.");
    },
    onError: (err) => {
      if (err?.code === "SETTINGS_CHANGED") setConflict(true);
      if (Array.isArray(err?.details)) {
        for (const d of err.details) if (d?.field && d?.message) setError(d.field, { message: d.message });
      }
      const msg = err?.message || "Could not save.";
      setServerError(msg);
      toast.error(msg);
    },
  });

  const reload = async () => {
    const result = await query.refetch();
    if (!result.data) return;
    reset(toFormValues(result.data));
    setConflict(false);
    setServerError("");
  };

  if (query.isLoading) return <LoadingSkeleton count={4} />;
  if (query.isError && !data) return <ErrorState title="Could not load this page" error={query.error} onRetry={query.refetch} />;
  if (!data) return null;

  const disabled = !canEdit || mutation.isPending;

  return (
    <div className="space-y-6">
      <PageHeader title={PAGE_TITLE} description={PAGE_DESCRIPTION} />

      {!canEdit && (
        <p role="note" className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          <Lock className="size-4 shrink-0" aria-hidden="true" />
          You can read this page. Only a Super Admin can change it.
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
              Reload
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
          mutation.mutate(values);
        })}
      >
        <PopularServicesCard list={popular} disabled={disabled} canEdit={canEdit} />

        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              Trust page <LiveBadge live={Boolean(data.trust)} />
            </CardTitle>
            <CardDescription>
              Tell customers how providers are checked. Start a line with ## to make it a heading. Leave the text empty to keep &quot;available
              soon&quot; in the app.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Field id={`${base}-trust-title`} label="Title" error={errors.trust?.title}>
              <Input id={`${base}-trust-title`} autoComplete="off" disabled={disabled} {...register("trust.title")} />
            </Field>
            <Field id={`${base}-trust-content`} label="Trust text" error={errors.trust?.content}>
              <textarea id={`${base}-trust-content`} rows={10} disabled={disabled} className={TEXTAREA} {...register("trust.content")} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              Help page <LiveBadge live={Boolean(data.help)} />
            </CardTitle>
            <CardDescription>Everyone can see these contacts in the app. Fields left empty are not shown.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-6">
            <div className="grid gap-4 sm:grid-cols-2">
              {CONTACTS.map((c) => (
                <Field key={c.name} id={`${base}-${c.name}`} label={c.label} error={errors.help?.[c.name]}>
                  <Input id={`${base}-${c.name}`} type={c.type} autoComplete="off" placeholder={c.placeholder} disabled={disabled} {...register(`help.${c.name}`)} />
                </Field>
              ))}
            </div>

            <fieldset className="grid gap-4">
              <legend className="mb-2 text-sm font-medium text-foreground">Common questions</legend>
              {faqs.fields.length === 0 && <p className="text-sm text-muted-foreground">No questions yet.</p>}
              {faqs.fields.map((faq, index) => (
                <div key={faq.id} className="grid gap-3 rounded-lg border border-border p-3">
                  <Field id={`${base}-q${index}`} label={`Question ${index + 1}`} error={errors.help?.faqs?.[index]?.question}>
                    <Input id={`${base}-q${index}`} autoComplete="off" disabled={disabled} {...register(`help.faqs.${index}.question`)} />
                  </Field>
                  <Field id={`${base}-a${index}`} label={`Answer ${index + 1}`} error={errors.help?.faqs?.[index]?.answer}>
                    <textarea id={`${base}-a${index}`} rows={3} disabled={disabled} className={TEXTAREA} {...register(`help.faqs.${index}.answer`)} />
                  </Field>
                  {canEdit && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="justify-self-end"
                      aria-label={`Remove question ${index + 1}`}
                      disabled={disabled}
                      onClick={() => faqs.remove(index)}
                    >
                      <Trash2 className="mr-1.5 size-4" aria-hidden="true" />
                      Remove
                    </Button>
                  )}
                </div>
              ))}
              {canEdit && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="justify-self-start"
                  disabled={disabled || faqs.fields.length >= MAX_FAQS}
                  onClick={() => faqs.append({ question: "", answer: "" })}
                >
                  <Plus className="mr-1.5 size-4" aria-hidden="true" />
                  Add a question
                </Button>
              )}
            </fieldset>
          </CardContent>
        </Card>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {data.updatedAt
              ? `Last saved ${formatDateTime(data.updatedAt)}${data.updatedBy?.fullName ? ` by ${data.updatedBy.fullName}` : ""}.`
              : "Nothing saved yet."}
          </p>
          {canEdit && (
            <Button type="submit" disabled={mutation.isPending || !isDirty || conflict}>
              {mutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
              Save and publish
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
