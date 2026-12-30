"use client";

import { useEffect, useId, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { FileUploadField } from "@/components/common/FileUploadField";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NOTICE_SCOPES, NOTICE_TYPES } from "@/constants/jobs";
import { createGovtNotice, govtNoticeKeys, updateGovtNotice } from "@/lib/api/jobs";
import { uploadNoticeFile } from "@/lib/api/uploads";
import { cn } from "@/lib/utils";
import { EMPTY_GOVT_NOTICE_VALUES, govtNoticeFormSchema, toGovtNoticeFormValues, toGovtNoticePayload } from "./govt-notice-schema";
import { showPushResult } from "./push-result";

const CONTROL =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 [&>option]:bg-popover [&>option]:text-popover-foreground";
const TEXTAREA =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30";

function Field({ id, label, error, hint, className, children }) {
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? <p className="text-xs text-destructive">{error}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function GovtNoticeFormDialog({ open, onOpenChange, notice = null }) {
  const isEdit = Boolean(notice);
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState("");
  const [confirmPayload, setConfirmPayload] = useState(null); // publishing waits for confirmation
  const base = useId();
  const id = (name) => `${base}-${name}`;

  const {
    register,
    handleSubmit,
    reset,
    setError,
    control,
    formState: { errors },
  } = useForm({ resolver: zodResolver(govtNoticeFormSchema), defaultValues: EMPTY_GOVT_NOTICE_VALUES });
  const scope = useWatch({ control, name: "scope" });
  const publish = useWatch({ control, name: "publish" });
  const err = (name) => errors[name]?.message;

  useEffect(() => {
    if (!open) return;
    reset(notice ? toGovtNoticeFormValues(notice) : EMPTY_GOVT_NOTICE_VALUES);
  }, [open, notice, reset]);

  const mutation = useMutation({
    mutationFn: async (values) => {
      const payload = { ...values, attachmentUrl: await uploadNoticeFile(values.attachmentUrl) };
      return isEdit ? updateGovtNotice(notice.publicId, payload) : createGovtNotice(payload);
    },
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: govtNoticeKeys.all });
      toast.success(isEdit ? "Notice updated." : data?.notice?.status === "PUBLISHED" ? "Notice published." : "Notice saved as draft.");
      showPushResult(data?.push);
      setConfirmPayload(null);
      onOpenChange(false);
    },
    onError: (e) => {
      setConfirmPayload(null);
      if (Array.isArray(e?.details)) {
        for (const d of e.details) if (d?.field && d?.message) setError(d.field, { message: d.message });
      }
      const msg = e?.message || "Could not save the notice.";
      setServerError(msg);
      toast.error(msg);
    },
  });

  const pending = mutation.isPending;
  const handleOpenChange = (next) => {
    if (pending) return;
    if (!next) setServerError("");
    onOpenChange(next);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{isEdit ? "Edit notice" : "New government job notice"}</DialogTitle>
            <DialogDescription>Shown in the app under Local Jobs → Government Jobs &amp; Exams once published.</DialogDescription>
          </DialogHeader>

          <form
            className="grid gap-4"
            noValidate
            onSubmit={handleSubmit((values) => {
              setServerError("");
              const payload = toGovtNoticePayload(values, { isEdit });
              if (payload.status === "PUBLISHED") setConfirmPayload(payload);
              else mutation.mutate(payload);
            })}
          >
            {serverError && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {serverError}
              </p>
            )}

            <Field id={id("title")} label="Title *" error={err("title")}>
              <Input id={id("title")} placeholder="e.g. WBPSC Clerkship Examination 2027" disabled={pending} {...register("title")} />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={id("org")} label="Organization *" error={err("organization")}>
                <Input id={id("org")} placeholder="e.g. West Bengal Public Service Commission" disabled={pending} {...register("organization")} />
              </Field>
              <Field id={id("type")} label="Notice type *" error={err("noticeType")}>
                <select id={id("type")} className={CONTROL} disabled={pending} {...register("noticeType")}>
                  {NOTICE_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={id("scope")} label="Government *" error={err("scope")}>
                <select id={id("scope")} className={CONTROL} disabled={pending} {...register("scope")}>
                  {NOTICE_SCOPES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </Field>
              {scope === "STATE" && (
                <Field id={id("state")} label="State *" error={err("stateName")} hint='"West Bengal" notices appear in the app’s WB Govt tab.'>
                  <Input id={id("state")} disabled={pending} {...register("stateName")} />
                </Field>
              )}
            </div>

            <Field id={id("summary")} label="Summary" error={err("summary")} hint="One or two lines shown in the list.">
              <textarea id={id("summary")} rows={2} className={TEXTAREA} disabled={pending} {...register("summary")} />
            </Field>
            <Field id={id("details")} label="Details" error={err("details")}>
              <textarea id={id("details")} rows={5} className={TEXTAREA} disabled={pending} placeholder="Posts, eligibility, fees, how to apply…" {...register("details")} />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={id("vac")} label="Vacancies" error={err("vacancies")}>
                <Input id={id("vac")} inputMode="numeric" disabled={pending} {...register("vacancies")} />
              </Field>
              <Field id={id("qual")} label="Qualification" error={err("qualification")}>
                <Input id={id("qual")} placeholder="e.g. Madhyamik pass" disabled={pending} {...register("qualification")} />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field id={id("start")} label="Application starts" error={err("applicationStartDate")}>
                <Input id={id("start")} type="date" disabled={pending} {...register("applicationStartDate")} />
              </Field>
              <Field id={id("last")} label="Last date" error={err("lastDate")}>
                <Input id={id("last")} type="date" disabled={pending} {...register("lastDate")} />
              </Field>
              <Field id={id("exam")} label="Exam date" error={err("examDate")} hint="Used by Upcoming Exams.">
                <Input id={id("exam")} type="date" disabled={pending} {...register("examDate")} />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={id("url")} label="Official website link" error={err("officialUrl")} hint="The page where people apply.">
                <Input id={id("url")} placeholder="https://…" disabled={pending} {...register("officialUrl")} />
              </Field>
              <Field id={id("pdf")} label="Notification PDF or photo">
                <Controller
                  control={control}
                  name="attachmentUrl"
                  render={({ field, fieldState }) => (
                    <FileUploadField
                      id={id("pdf")}
                      kind="document"
                      name="notification file"
                      value={field.value}
                      onChange={field.onChange}
                      disabled={pending}
                      error={fieldState.error?.message}
                    />
                  )}
                />
              </Field>
            </div>

            {!isEdit && (
              <label htmlFor={id("publish")} className="flex items-center gap-2 text-sm font-medium text-foreground">
                <input id={id("publish")} type="checkbox" disabled={pending} className="size-4 rounded border-input accent-brand-green" {...register("publish")} />
                Publish now and notify all app users (otherwise saved as a draft)
              </label>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
                {isEdit ? "Save changes" : publish ? "Publish notice" : "Save notice"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmPayload !== null}
        onOpenChange={(next) => (!next ? setConfirmPayload(null) : undefined)}
        title="Publish and notify all app users?"
        description="The notice becomes visible in the app and a notification goes to every device that has notifications on. A sent notification cannot be taken back."
        confirmLabel="Publish and notify"
        pending={pending}
        onConfirm={() => mutation.mutate(confirmPayload)}
      />
    </>
  );
}
