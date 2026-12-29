"use client";

import { useEffect, useId, useState } from "react";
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
import {
  createServiceCategory,
  listServiceCategories,
  serviceCatalogKeys,
  serviceCategoryKeys,
  updateServiceCategory,
} from "@/lib/api/services";
import { SERVICE_CATEGORY_ICONS } from "@/constants/services";
import { categoryFormSchema, toCategoryPayload } from "./category-schema";

const EMPTY_VALUES = {
  name: "",
  slug: "",
  parentId: "",
  description: "",
  icon: "",
  sortOrder: 0,
  isActive: true,
};

export function CategoryFormDialog({ open, onOpenChange, category = null }) {
  const isEdit = Boolean(category);
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState("");
  const nameId = useId();
  const slugId = useId();
  const parentSelectId = useId();
  const descId = useId();
  const iconId = useId();
  const sortId = useId();
  const activeId = useId();

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(categoryFormSchema),
    defaultValues: EMPTY_VALUES,
  });

  useEffect(() => {
    if (!open) return;
    if (category) {
      reset({
        name: category.name ?? "",
        slug: category.slug ?? "",
        parentId: category.parentId !== null && category.parentId !== undefined ? String(category.parentId) : "",
        description: category.description ?? "",
        icon: category.icon ?? "",
        sortOrder: category.sortOrder ?? 0,
        isActive: Boolean(category.isActive),
      });
    } else {
      reset(EMPTY_VALUES);
    }
  }, [open, category, reset]);

  const optionsQuery = useQuery({
    queryKey: serviceCategoryKeys.allOptions(),
    queryFn: ({ signal }) => listServiceCategories({ page: 1, pageSize: 100 }, signal),
    enabled: open,
    staleTime: 30_000,
  });

  const parentOptions = (optionsQuery.data?.items ?? [])
    .filter((item) => !isEdit || Number(item.id) !== Number(category.id))
    .map((item) => ({
      value: String(item.id),
      label: item.isActive ? item.name : `${item.name} (Inactive)`,
    }));

  const mutation = useMutation({
    mutationFn: (payload) =>
      isEdit ? updateServiceCategory(category.id, payload) : createServiceCategory(payload),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: serviceCategoryKeys.all }),
        queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all }),
      ]);
      toast.success(isEdit ? "Service category updated." : "Service category created.");
      onOpenChange(false);
    },
    onError: (err) => {
      if (Array.isArray(err?.details)) {
        for (const d of err.details) {
          if (d?.field && d?.message) setError(d.field, { message: d.message });
        }
      }
      const msg = err?.message || "Could not save service category.";
      setServerError(msg);
      toast.error(msg);
    },
  });

  const onSubmit = (values) => {
    setServerError("");
    mutation.mutate(toCategoryPayload(values));
  };

  const handleOpenChange = (next) => {
    if (mutation.isPending) return;
    if (!next) setServerError("");
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit service category" : "New service category"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Update this SERVICE category. Non-SERVICE categories cannot be modified here."
              : "Create a new SERVICE category for the Admin Service Catalog."}
          </DialogDescription>
        </DialogHeader>

        <form className="grid gap-4" onSubmit={handleSubmit(onSubmit)} noValidate>
          {serverError && (
            <p
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {serverError}
            </p>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor={nameId}>Name *</Label>
            <Input id={nameId} placeholder="e.g. Home Cleaning" disabled={mutation.isPending} {...register("name")} />
            {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={slugId}>Slug (optional)</Label>
            <Input
              id={slugId}
              placeholder="Auto-generated from name if left blank"
              disabled={mutation.isPending}
              {...register("slug")}
            />
            {errors.slug && <p className="text-xs text-destructive">{errors.slug.message}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor={parentSelectId}>Parent category</Label>
              <select
                id={parentSelectId}
                aria-label="Parent category"
                disabled={mutation.isPending || optionsQuery.isLoading}
                className="h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 [&>option]:bg-popover [&>option]:text-popover-foreground"
                {...register("parentId")}
              >
                <option value="">None (top-level)</option>
                {parentOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {errors.parentId && <p className="text-xs text-destructive">{errors.parentId.message}</p>}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor={sortId}>Sort order</Label>
              <Input
                id={sortId}
                type="number"
                min={0}
                max={100000}
                disabled={mutation.isPending}
                {...register("sortOrder")}
              />
              {errors.sortOrder && <p className="text-xs text-destructive">{errors.sortOrder.message}</p>}
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={descId}>Description</Label>
            <textarea
              id={descId}
              rows={3}
              disabled={mutation.isPending}
              placeholder="Optional description of services in this category"
              className="min-h-20 w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
              {...register("description")}
            />
            {errors.description && <p className="text-xs text-destructive">{errors.description.message}</p>}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={iconId}>App icon</Label>
            <select
              id={iconId}
              disabled={mutation.isPending}
              className="h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30 [&>option]:bg-popover"
              {...register("icon")}
            >
              <option value="">No icon (app shows a default)</option>
              {SERVICE_CATEGORY_ICONS.map((i) => (
                <option key={i.value} value={i.value}>
                  {i.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">Used in the app for this category and its services.</p>
            {errors.icon && <p className="text-xs text-destructive">{errors.icon.message}</p>}
          </div>

          <label htmlFor={activeId} className="flex items-center gap-2 text-sm font-medium text-foreground">
            <input
              id={activeId}
              type="checkbox"
              disabled={mutation.isPending}
              className="size-4 rounded border-input accent-brand-green"
              {...register("isActive")}
            />
            Active category
          </label>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
              {isEdit ? "Save changes" : "Create category"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
