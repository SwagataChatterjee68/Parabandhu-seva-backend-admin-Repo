"use client";

import { useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { JOB_TYPE_LABELS, JOB_TYPES, SALARY_PERIOD_LABELS, SALARY_PERIODS, WORKPLACE_LABELS, WORKPLACE_TYPES } from "@/constants/jobs";
import { createJob, jobCategoryKeys, jobKeys, listJobCategories, updateJob } from "@/lib/api/jobs";
import { cn } from "@/lib/utils";
import {
  EMPTY_JOB_VALUES,
  changedFields,
  deadlineError,
  makeJobFormSchema,
  toJobFormValues,
  toJobPayload,
} from "./job-schema";

const CONTROL =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 [&>option]:bg-popover [&>option]:text-popover-foreground";

function Field({ id, label, error, hint, className, children }) {
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

function Section({ title, children }) {
  return (
    <fieldset className="grid gap-4 rounded-xl border border-border p-4">
      <legend className="px-1 text-sm font-semibold text-foreground">{title}</legend>
      {children}
    </fieldset>
  );
}

/**
 * Create (job = null) or edit a local job.
 * New jobs are saved as a draft or published straight away.
 */
export function JobFormDialog({ open, onOpenChange, job = null, onSaved }) {
  const isEdit = Boolean(job);
  const isEmployerJob = job?.source === "EMPLOYER";
  // Applicants receive the contact of a job posted from the app, so it must keep one.
  const contactOptional = isEmployerJob && !job.postedBy;
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState("");
  const baseId = useId();
  const id = (name) => `${baseId}-${name}`;

  const schema = useMemo(() => makeJobFormSchema({ requireContact: !contactOptional }), [contactOptional]);
  const initialValues = useMemo(() => (job ? toJobFormValues(job) : EMPTY_JOB_VALUES), [job]);

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema), defaultValues: initialValues });

  useEffect(() => {
    if (!open) return;
    reset(initialValues);
  }, [open, initialValues, reset]);

  const categoriesQuery = useQuery({
    queryKey: [...jobCategoryKeys.allOptions(), "active"],
    queryFn: ({ signal }) => listJobCategories({ isActive: "true", page: 1, pageSize: 100 }, signal),
    enabled: open,
    staleTime: 30_000,
  });

  const categoryOptions = useMemo(() => {
    const options = (categoriesQuery.data?.items ?? []).map((c) => ({ value: String(c.id), label: c.name }));
    // Keep the job's current category selectable even if it was deactivated.
    if (job?.category && !options.some((o) => o.value === String(job.category.id))) {
      options.unshift({ value: String(job.category.id), label: `${job.category.name} (Inactive)` });
    }
    return options;
  }, [categoriesQuery.data, job]);
  const noCategories = categoriesQuery.isSuccess && categoryOptions.length === 0;

  const mutation = useMutation({
    mutationFn: ({ body }) => (isEdit ? updateJob(job.publicId, body) : createJob(body)),
    onSuccess: async (data, { status }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: jobKeys.all }),
        queryClient.invalidateQueries({ queryKey: jobCategoryKeys.all }),
      ]);
      toast.success(isEdit ? "Job updated." : status === "PUBLISHED" ? "Job published." : "Job saved as draft.");
      onOpenChange(false);
      onSaved?.(data?.job);
    },
    onError: (err) => {
      if (Array.isArray(err?.details)) {
        for (const d of err.details) {
          if (d?.field && d?.message && d.field in EMPTY_JOB_VALUES) setError(d.field, { message: d.message });
        }
      }
      const msg = err?.message || "Could not save the job.";
      setServerError(msg);
      toast.error(msg);
    },
  });

  const submit = (status) =>
    handleSubmit((values) => {
      setServerError("");
      const deadlineMsg = deadlineError(values.applicationDeadline, initialValues.applicationDeadline);
      if (deadlineMsg) {
        setError("applicationDeadline", { message: deadlineMsg });
        return;
      }
      const payload = toJobPayload(values);
      if (!isEdit) {
        mutation.mutate({ body: { ...payload, status }, status });
        return;
      }
      const body = changedFields(payload, toJobPayload(initialValues));
      if (Object.keys(body).length === 0) {
        toast.info?.("No changes to save.");
        onOpenChange(false);
        return;
      }
      mutation.mutate({ body });
    });

  const pending = mutation.isPending;
  const handleOpenChange = (next) => {
    if (pending) return;
    if (!next) setServerError("");
    onOpenChange(next);
  };
  const err = (name) => errors[name]?.message;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit job" : "Post a local job"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? isEmployerJob
                ? "This job was posted by an employer from the app. Changes are visible to job seekers."
                : "Update the job details. Changes to a published job are visible right away."
              : "Fields marked * are required. Save as a draft to finish later, or publish it now."}
          </DialogDescription>
        </DialogHeader>

        <form className="grid gap-5" noValidate onSubmit={submit(isEdit ? undefined : "PUBLISHED")}>
          {serverError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {serverError}
            </p>
          )}

          <Section title="Job details">
            <Field id={id("title")} label="Job title *" error={err("title")}>
              <Input id={id("title")} placeholder="e.g. Delivery boy for grocery shop" disabled={pending} {...register("title")} />
            </Field>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                id={id("category")}
                label="Category *"
                error={err("categoryId")}
                hint={noCategories ? <>No active categories. <Link href="/dashboard/job-categories" className="underline">Add categories</Link> first.</> : undefined}
              >
                <select id={id("category")} className={CONTROL} disabled={pending || categoriesQuery.isLoading} {...register("categoryId")}>
                  <option value="">{categoriesQuery.isLoading ? "Loading…" : "Choose a category"}</option>
                  {categoryOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id={id("jobType")} label="Job type *" error={err("jobType")}>
                <select id={id("jobType")} className={CONTROL} disabled={pending} {...register("jobType")}>
                  {JOB_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {JOB_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id={id("workplace")} label="Workplace" error={err("workplaceType")}>
                <select id={id("workplace")} className={CONTROL} disabled={pending} {...register("workplaceType")}>
                  {WORKPLACE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {WORKPLACE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field id={id("description")} label="Description *" error={err("description")} hint="Work to be done, timings, requirements and benefits.">
              <textarea
                id={id("description")}
                rows={5}
                disabled={pending}
                className="min-h-28 w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
                {...register("description")}
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field id={id("vacancies")} label="Vacancies *" error={err("vacancies")}>
                <Input id={id("vacancies")} type="number" min={1} max={10000} disabled={pending} {...register("vacancies")} />
              </Field>
              <Field id={id("experience")} label="Minimum experience (years)" error={err("minExperienceYears")}>
                <Input id={id("experience")} type="number" min={0} max={50} placeholder="Freshers welcome" disabled={pending} {...register("minExperienceYears")} />
              </Field>
              <Field id={id("deadline")} label="Apply by" error={err("applicationDeadline")} hint="Leave empty for no deadline.">
                <Input id={id("deadline")} type="date" disabled={pending} {...register("applicationDeadline")} />
              </Field>
            </div>
          </Section>

          <Section title="Salary">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field id={id("salaryMin")} label="Minimum (₹)" error={err("salaryMin")}>
                <Input id={id("salaryMin")} inputMode="decimal" placeholder="e.g. 9000" disabled={pending} {...register("salaryMin")} />
              </Field>
              <Field id={id("salaryMax")} label="Maximum (₹)" error={err("salaryMax")}>
                <Input id={id("salaryMax")} inputMode="decimal" placeholder="e.g. 12000" disabled={pending} {...register("salaryMax")} />
              </Field>
              <Field id={id("salaryPeriod")} label="Paid" error={err("salaryPeriod")}>
                <select id={id("salaryPeriod")} className={CONTROL} disabled={pending} {...register("salaryPeriod")}>
                  {SALARY_PERIODS.map((p) => (
                    <option key={p} value={p}>
                      {SALARY_PERIOD_LABELS[p]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </Section>

          <Section title="Employer & contact">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={id("company")} label="Company / employer name *" error={err("companyName")}>
                <Input id={id("company")} placeholder="e.g. Maa Tara Stores" disabled={pending} {...register("companyName")} />
              </Field>
              <Field id={id("contactName")} label="Contact person" error={err("contactName")}>
                <Input id={id("contactName")} disabled={pending} {...register("contactName")} />
              </Field>
              <Field
                id={id("phone")}
                label={contactOptional ? "Contact phone" : "Contact phone *"}
                error={err("contactPhone")}
                hint={contactOptional ? undefined : "A phone number or an email is required."}
              >
                <Input id={id("phone")} type="tel" inputMode="tel" placeholder="9876543210" disabled={pending} {...register("contactPhone")} />
              </Field>
              <Field id={id("email")} label="Contact email" error={err("contactEmail")}>
                <Input id={id("email")} type="email" disabled={pending} {...register("contactEmail")} />
              </Field>
            </div>
          </Section>

          <Section title="Location">
            <Field id={id("address")} label="Address" error={err("address")}>
              <Input id={id("address")} placeholder="Shop / office address" disabled={pending} {...register("address")} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-4">
              <Field id={id("locality")} label="Locality / area" error={err("locality")}>
                <Input id={id("locality")} disabled={pending} {...register("locality")} />
              </Field>
              <Field id={id("city")} label="City" error={err("city")}>
                <Input id={id("city")} disabled={pending} {...register("city")} />
              </Field>
              <Field id={id("state")} label="State" error={err("state")}>
                <Input id={id("state")} disabled={pending} {...register("state")} />
              </Field>
              <Field id={id("pincode")} label="PIN code" error={err("pincode")}>
                <Input id={id("pincode")} inputMode="numeric" maxLength={6} disabled={pending} {...register("pincode")} />
              </Field>
            </div>
          </Section>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            {isEdit ? (
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
                Save changes
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" disabled={pending} onClick={submit("DRAFT")}>
                  Save as draft
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
                  Publish job
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
