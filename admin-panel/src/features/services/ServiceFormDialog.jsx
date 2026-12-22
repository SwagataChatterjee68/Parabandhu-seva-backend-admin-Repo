"use client";

import { useEffect, useId, useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ImageOff, Loader2, Plus, Trash2 } from "lucide-react";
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
import { DEFAULT_CURRENCY, PRICING_LABELS, PRICING_TYPES, SERVICE_STATUSES } from "@/constants/services";
import {
  createService,
  listServiceCategories,
  serviceCatalogKeys,
  serviceCategoryKeys,
  updateService,
} from "@/lib/api/services";
import { serviceFormSchema, toServicePayload } from "./service-schema";

const EMPTY_VALUES = {
  name: "",
  categoryId: "",
  slug: "",
  description: "",
  includedServices: [],
  excludedServices: [],
  additionalCharges: [],
  termsAndConditions: "",
  serviceInstructions: "",
  imageUrl: "",
  pricingType: "QUOTE",
  price: "",
  currency: DEFAULT_CURRENCY,
  status: "ACTIVE",
};

const MAX_LIST_ITEMS = 50;

const textareaClass =
  "min-h-20 w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30";

function StringListSection({
  title,
  description,
  fields,
  errors,
  register,
  fieldArrayName,
  onAdd,
  onMove,
  onRemove,
  placeholder,
  addLabel,
  disabled,
}) {
  const arrayError = errors?.[fieldArrayName]?.message || errors?.[fieldArrayName]?.root?.message;
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || fields.length >= MAX_LIST_ITEMS}
          onClick={onAdd}
        >
          <Plus className="mr-1 size-3.5" aria-hidden="true" />
          {addLabel}
        </Button>
      </div>

      {arrayError && <p className="text-xs text-destructive">{arrayError}</p>}

      {fields.length === 0 ? (
        <p className="text-xs text-muted-foreground">No items added yet.</p>
      ) : (
        <div className="space-y-2">
          {fields.map((field, index) => {
            const itemError = errors?.[fieldArrayName]?.[index]?.value?.message;
            return (
              <div key={field.id} className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <Input
                    aria-label={`${title} item ${index + 1}`}
                    placeholder={placeholder}
                    disabled={disabled}
                    {...register(`${fieldArrayName}.${index}.value`)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${title} item ${index + 1} up`}
                    disabled={disabled || index === 0}
                    onClick={() => onMove(index, index - 1)}
                  >
                    <ArrowUp className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${title} item ${index + 1} down`}
                    disabled={disabled || index === fields.length - 1}
                    onClick={() => onMove(index, index + 1)}
                  >
                    <ArrowDown className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${title} item ${index + 1}`}
                    disabled={disabled}
                    onClick={() => onRemove(index)}
                  >
                    <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                  </Button>
                </div>
                {itemError && <p className="text-xs text-destructive">{itemError}</p>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

const selectClass =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 [&>option]:bg-popover [&>option]:text-popover-foreground";

export function ServiceFormDialog({ open, onOpenChange, service = null }) {
  const isEdit = Boolean(service);
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState("");
  const [failedImageUrl, setFailedImageUrl] = useState("");

  const nameId = useId();
  const categorySelectId = useId();
  const slugId = useId();
  const descId = useId();
  const imageId = useId();
  const pricingId = useId();
  const priceId = useId();
  const currencyId = useId();
  const statusId = useId();
  const termsId = useId();
  const instructionsId = useId();

  const {
    register,
    handleSubmit,
    reset,
    setError,
    setValue,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(serviceFormSchema),
    defaultValues: EMPTY_VALUES,
  });

  const includedArray = useFieldArray({ control, name: "includedServices" });
  const excludedArray = useFieldArray({ control, name: "excludedServices" });
  const chargesArray = useFieldArray({ control, name: "additionalCharges" });

  const pricingType = useWatch({ control, name: "pricingType" });
  const watchedImageUrl = useWatch({ control, name: "imageUrl" });

  useEffect(() => {
    if (!open) return;
    if (service) {
      reset({
        name: service.name ?? "",
        categoryId: service.categoryId !== undefined && service.categoryId !== null ? String(service.categoryId) : "",
        slug: service.slug ?? "",
        description: service.description ?? "",
        includedServices: (Array.isArray(service.includedServices) ? service.includedServices : []).map((v) => ({
          value: String(v ?? ""),
        })),
        excludedServices: (Array.isArray(service.excludedServices) ? service.excludedServices : []).map((v) => ({
          value: String(v ?? ""),
        })),
        additionalCharges: (Array.isArray(service.additionalCharges) ? service.additionalCharges : []).map((item) => ({
          title: String(item?.title ?? ""),
          description: String(item?.description ?? ""),
        })),
        termsAndConditions: service.termsAndConditions ?? "",
        serviceInstructions: service.serviceInstructions ?? "",
        imageUrl: service.imageUrl ?? "",
        pricingType: service.pricingType ?? "QUOTE",
        price: service.price !== null && service.price !== undefined ? String(service.price) : "",
        currency: service.currency ?? DEFAULT_CURRENCY,
        status: service.status ?? "ACTIVE",
      });
    } else {
      reset(EMPTY_VALUES);
    }
  }, [open, service, reset]);

  const categoriesQuery = useQuery({
    queryKey: serviceCategoryKeys.allOptions(),
    queryFn: ({ signal }) => listServiceCategories({ page: 1, pageSize: 100 }, signal),
    enabled: open,
    staleTime: 30_000,
  });

  const allCategories = categoriesQuery.data?.items ?? [];
  const categoryOptions = allCategories.filter((cat) => {
    if (cat.isActive) return true;
    // Allow keeping the service's existing inactive category during edit; backend validates changes.
    return isEdit && Number(cat.id) === Number(service.categoryId);
  });

  const mutation = useMutation({
    mutationFn: (payload) => (isEdit ? updateService(service.publicId, payload) : createService(payload)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all });
      toast.success(isEdit ? "Service updated." : "Service created.");
      onOpenChange(false);
    },
    onError: (err) => {
      if (Array.isArray(err?.details)) {
        for (const d of err.details) {
          if (d?.field && d?.message) setError(d.field, { message: d.message });
        }
      }
      const msg = err?.message || "Could not save service.";
      setServerError(msg);
      toast.error(msg);
    },
  });

  const handleOpenChange = (next) => {
    if (mutation.isPending) return;
    if (!next) {
      setServerError("");
      setFailedImageUrl("");
    }
    onOpenChange(next);
  };

  const onSubmit = (values) => {
    setServerError("");
    mutation.mutate(toServicePayload(values, { isEdit }));
  };

  const trimmedImage = (watchedImageUrl || "").trim();
  const canPreviewImage = /^https?:\/\//i.test(trimmedImage) && trimmedImage !== failedImageUrl;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit service" : "New service"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Update this Admin Service Catalog entry."
              : "Create a new service in the Admin Service Catalog."}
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

          <section className="space-y-4 rounded-lg border border-border p-4">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Basic Service Information</h3>
              <p className="text-xs text-muted-foreground">Core catalog details, pricing, image, and summary description.</p>
            </div>

          <div className="grid gap-1.5">
            <Label htmlFor={nameId}>Name *</Label>
            <Input id={nameId} placeholder="e.g. AC Repair & Servicing" disabled={mutation.isPending} {...register("name")} />
            {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor={categorySelectId}>Category *</Label>
              <select
                id={categorySelectId}
                aria-label="Category"
                disabled={mutation.isPending || categoriesQuery.isLoading}
                className={selectClass}
                {...register("categoryId")}
              >
                <option value="">Select category…</option>
                {categoryOptions.map((cat) => (
                  <option key={cat.id} value={String(cat.id)}>
                    {cat.isActive ? cat.name : `${cat.name} (Inactive)`}
                  </option>
                ))}
              </select>
              {errors.categoryId && <p className="text-xs text-destructive">{errors.categoryId.message}</p>}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor={slugId}>Slug (optional)</Label>
              <Input id={slugId} placeholder="Auto-generated if blank" disabled={mutation.isPending} {...register("slug")} />
              {errors.slug && <p className="text-xs text-destructive">{errors.slug.message}</p>}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid gap-1.5">
              <Label htmlFor={pricingId}>Pricing type</Label>
              <select
                id={pricingId}
                aria-label="Pricing type"
                disabled={mutation.isPending}
                className={selectClass}
                {...register("pricingType", {
                  onChange: (e) => {
                    if (e.target.value === "FREE") setValue("price", "", { shouldValidate: true });
                  },
                })}
              >
                {PRICING_TYPES.map((pt) => (
                  <option key={pt} value={pt}>
                    {PRICING_LABELS[pt]}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor={priceId}>
                Price {pricingType === "FIXED" || pricingType === "HOURLY" ? "*" : ""}
              </Label>
              <Input
                id={priceId}
                placeholder={pricingType === "FREE" ? "Not applicable" : "e.g. 499.00"}
                disabled={mutation.isPending || pricingType === "FREE"}
                {...register("price")}
              />
              {errors.price && <p className="text-xs text-destructive">{errors.price.message}</p>}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor={currencyId}>Currency</Label>
              <Input id={currencyId} maxLength={3} disabled={mutation.isPending} {...register("currency")} />
              {errors.currency && <p className="text-xs text-destructive">{errors.currency.message}</p>}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor={imageId}>Image URL</Label>
              <Input
                id={imageId}
                type="url"
                placeholder="https://example.com/service.jpg"
                disabled={mutation.isPending}
                {...register("imageUrl")}
              />
              {errors.imageUrl && <p className="text-xs text-destructive">{errors.imageUrl.message}</p>}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor={statusId}>Status</Label>
              <select id={statusId} aria-label="Status" disabled={mutation.isPending} className={selectClass} {...register("status")}>
                {SERVICE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s === "ACTIVE" ? "Active" : "Inactive"}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {trimmedImage && (
            <div className="flex items-center gap-3 rounded-lg border border-border p-2.5">
              {canPreviewImage ? (
                <img
                  src={trimmedImage}
                  alt="Service preview"
                  className="size-12 shrink-0 rounded-md object-cover"
                  onError={() => setFailedImageUrl(trimmedImage)}
                />
              ) : (
                <div
                  aria-label="Image preview unavailable"
                  className="flex size-12 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
                >
                  <ImageOff className="size-5" aria-hidden="true" />
                </div>
              )}
              <span className="truncate text-xs text-muted-foreground">
                {canPreviewImage ? "Image preview" : "Could not load image preview"}
              </span>
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor={descId}>Description</Label>
            <textarea
              id={descId}
              rows={3}
              disabled={mutation.isPending}
              placeholder="Describe what this service covers…"
              className={textareaClass}
              {...register("description")}
            />
            {errors.description && <p className="text-xs text-destructive">{errors.description.message}</p>}
          </div>
          </section>

          <StringListSection
            title="Included Services"
            description="Tasks included in this service (up to 50 items)."
            fields={includedArray.fields}
            errors={errors}
            register={register}
            fieldArrayName="includedServices"
            onAdd={() => includedArray.append({ value: "" })}
            onMove={(from, to) => includedArray.move(from, to)}
            onRemove={(idx) => includedArray.remove(idx)}
            placeholder="e.g. AC inspection"
            addLabel="Add included task"
            disabled={mutation.isPending}
          />

          <StringListSection
            title="Excluded Services"
            description="Items or tasks not covered by this service (up to 50 items)."
            fields={excludedArray.fields}
            errors={errors}
            register={register}
            fieldArrayName="excludedServices"
            onAdd={() => excludedArray.append({ value: "" })}
            onMove={(from, to) => excludedArray.move(from, to)}
            onRemove={(idx) => excludedArray.remove(idx)}
            placeholder="e.g. Spare parts"
            addLabel="Add excluded task"
            disabled={mutation.isPending}
          />

          <section className="space-y-3 rounded-lg border border-border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Additional Charges</h3>
                <p className="text-xs text-muted-foreground">
                  Optional extra charges that may apply separately (no fixed prices here).
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={mutation.isPending || chargesArray.fields.length >= MAX_LIST_ITEMS}
                onClick={() => chargesArray.append({ title: "", description: "" })}
              >
                <Plus className="mr-1 size-3.5" aria-hidden="true" />
                Add charge
              </Button>
            </div>

            {(errors.additionalCharges?.message || errors.additionalCharges?.root?.message) && (
              <p className="text-xs text-destructive">
                {errors.additionalCharges?.message || errors.additionalCharges?.root?.message}
              </p>
            )}

            {chargesArray.fields.length === 0 ? (
              <p className="text-xs text-muted-foreground">No additional charges added yet.</p>
            ) : (
              <div className="space-y-3">
                {chargesArray.fields.map((field, index) => {
                  const titleErr = errors.additionalCharges?.[index]?.title?.message;
                  const descErr = errors.additionalCharges?.[index]?.description?.message;
                  return (
                    <div key={field.id} className="space-y-2 rounded-md border border-border/80 bg-muted/20 p-3">
                      <div className="flex items-start gap-2">
                        <div className="grid flex-1 gap-2 sm:grid-cols-2">
                          <div className="space-y-1">
                            <Input
                              aria-label={`Additional charge ${index + 1} title`}
                              placeholder="Title * (e.g. Gas Refill)"
                              disabled={mutation.isPending}
                              {...register(`additionalCharges.${index}.title`)}
                            />
                            {titleErr && <p className="text-xs text-destructive">{titleErr}</p>}
                          </div>
                          <div className="space-y-1">
                            <Input
                              aria-label={`Additional charge ${index + 1} description`}
                              placeholder="Description (optional)"
                              disabled={mutation.isPending}
                              {...register(`additionalCharges.${index}.description`)}
                            />
                            {descErr && <p className="text-xs text-destructive">{descErr}</p>}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Move additional charge ${index + 1} up`}
                            disabled={mutation.isPending || index === 0}
                            onClick={() => chargesArray.move(index, index - 1)}
                          >
                            <ArrowUp className="size-4" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Move additional charge ${index + 1} down`}
                            disabled={mutation.isPending || index === chargesArray.fields.length - 1}
                            onClick={() => chargesArray.move(index, index + 1)}
                          >
                            <ArrowDown className="size-4" aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove additional charge ${index + 1}`}
                            disabled={mutation.isPending}
                            onClick={() => chargesArray.remove(index)}
                          >
                            <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="space-y-2 rounded-lg border border-border p-4">
            <Label htmlFor={termsId} className="text-sm font-semibold">
              Terms &amp; Conditions
            </Label>
            <textarea
              id={termsId}
              rows={3}
              disabled={mutation.isPending}
              placeholder="Service-specific terms and conditions…"
              className={textareaClass}
              {...register("termsAndConditions")}
            />
            {errors.termsAndConditions && <p className="text-xs text-destructive">{errors.termsAndConditions.message}</p>}
          </section>

          <section className="space-y-2 rounded-lg border border-border p-4">
            <Label htmlFor={instructionsId} className="text-sm font-semibold">
              Service Instructions
            </Label>
            <textarea
              id={instructionsId}
              rows={3}
              disabled={mutation.isPending}
              placeholder="Preparation or customer instructions before the visit…"
              className={textareaClass}
              {...register("serviceInstructions")}
            />
            {errors.serviceInstructions && <p className="text-xs text-destructive">{errors.serviceInstructions.message}</p>}
          </section>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
              {isEdit ? "Save changes" : "Create service"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

