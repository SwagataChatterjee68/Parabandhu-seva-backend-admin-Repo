"use client";

import { useEffect, useId, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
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
import { JOB_CATEGORY_ICONS } from "@/constants/jobs";
import { createJobCategory, jobCategoryKeys, jobKeys, updateJobCategory } from "@/lib/api/jobs";
import {
  EMPTY_JOB_CATEGORY_VALUES,
  jobCategoryFormSchema,
  toJobCategoryFormValues,
  toJobCategoryPayload,
} from "./job-category-schema";

export function JobCategoryFormDialog({ open, onOpenChange, category = null }) {
  const isEdit = Boolean(category);
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState("");
  const ids = { name: useId(), slug: useId(), desc: useId(), icon: useId(), sort: useId(), active: useId() };

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm({ resolver: zodResolver(jobCategoryFormSchema), defaultValues: EMPTY_JOB_CATEGORY_VALUES });

  useEffect(() => {
    if (!open) return;
    reset(category ? toJobCategoryFormValues(category) : EMPTY_JOB_CATEGORY_VALUES);
  }, [open, category, reset]);

  const mutation = useMutation({
    mutationFn: (payload) => (isEdit ? updateJobCategory(category.id, payload) : createJobCategory(payload)),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: jobCategoryKeys.all }),
        queryClient.invalidateQueries({ queryKey: jobKeys.all }),
      ]);
      toast.success(isEdit ? "Job category updated." : "Job category created.");
      onOpenChange(false);
    },
    onError: (err) => {
      if (Array.isArray(err?.details)) {
        for (const d of err.details) {
          if (d?.field && d?.message) setError(d.field, { message: d.message });
        }
      }
      if (err?.code === "CATEGORY_SLUG_EXISTS") setError("slug", { message: "This slug is already used by another category" });
      const msg = err?.message || "Could not save job category.";
      setServerError(msg);
      toast.error(msg);
    },
  });

  const handleOpenChange = (next) => {
    if (mutation.isPending) return;
    if (!next) setServerError("");
    onOpenChange(next);
  };

  const pending = mutation.isPending;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit job category" : "New job category"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Changes apply to every job in this category."
              : "Job categories group local jobs, e.g. Driver, Cook or Electrician."}
          </DialogDescription>
        </DialogHeader>

        <form
          className="grid gap-4"
          noValidate
          onSubmit={handleSubmit((values) => {
            setServerError("");
            mutation.mutate(toJobCategoryPayload(values));
          })}
        >
          {serverError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {serverError}
            </p>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor={ids.name}>Name *</Label>
            <Input id={ids.name} placeholder="e.g. Delivery Partner" disabled={pending} {...register("name")} />
            {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <div className="grid gap-1.5">
              <Label htmlFor={ids.slug}>Slug (optional)</Label>
              <Input id={ids.slug} placeholder="Made from the name if left blank" disabled={pending} {...register("slug")} />
              {errors.slug && <p className="text-xs text-destructive">{errors.slug.message}</p>}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor={ids.sort}>Sort order</Label>
              <Input id={ids.sort} type="number" min={0} max={100000} disabled={pending} {...register("sortOrder")} />
              {errors.sortOrder && <p className="text-xs text-destructive">{errors.sortOrder.message}</p>}
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={ids.desc}>Description</Label>
            <textarea
              id={ids.desc}
              rows={3}
              disabled={pending}
              placeholder="Optional: what kind of jobs belong here"
              className="min-h-20 w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
              {...register("description")}
            />
            {errors.description && <p className="text-xs text-destructive">{errors.description.message}</p>}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={ids.icon}>App icon</Label>
            <select
              id={ids.icon}
              disabled={pending}
              className="h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30 [&>option]:bg-popover"
              {...register("icon")}
            >
              <option value="">No icon (app shows a default)</option>
              {JOB_CATEGORY_ICONS.map((i) => (
                <option key={i.value} value={i.value}>
                  {i.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              The icon shown for this category in the app. Lowest sort order first: the first 8 active categories are the app&apos;s
              &quot;Popular job categories&quot;.
            </p>
            {errors.icon && <p className="text-xs text-destructive">{errors.icon.message}</p>}
          </div>

          <label htmlFor={ids.active} className="flex items-center gap-2 text-sm font-medium text-foreground">
            <input
              id={ids.active}
              type="checkbox"
              disabled={pending}
              className="size-4 rounded border-input accent-brand-green"
              {...register("isActive")}
            />
            Active category
          </label>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
              {isEdit ? "Save changes" : "Create category"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
