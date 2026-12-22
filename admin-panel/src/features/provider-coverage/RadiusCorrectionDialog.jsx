"use client";

import { useId, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { correctProviderServiceRadius, providerCoverageKeys } from "@/lib/api/provider-coverage";
import { roleRequestKeys } from "@/lib/api/role-requests";
import { serviceCatalogKeys, serviceListingKeys } from "@/lib/api/services";
import { RADIUS_LIMIT_KM, isAboveMax, radiusField } from "@/features/provider-coverage-settings/settings-schema";
import { formatKm } from "./coverage-helpers";

export const MAX_CORRECTION_NOTE_LENGTH = 500;

/** Form rules: the backend's (> 0, <= 200, 2 decimals) plus the current maximum when it is known. */
export function correctionSchema(maxRadiusKm) {
  return z.object({
    coverageRadiusKm: radiusField("Coverage radius").refine(
      (v) => maxRadiusKm === null || maxRadiusKm === undefined || !isAboveMax(v, maxRadiusKm),
      `Must be at most the current maximum of ${formatKm(maxRadiusKm)}`
    ),
    note: z.string().trim().max(MAX_CORRECTION_NOTE_LENGTH, `At most ${MAX_CORRECTION_NOTE_LENGTH} characters`),
  });
}

/**
 * Admin correction of one provider's coverage radius for one service:
 * PATCH /api/admin/provider-coverage/:userPublicId/services/:servicePublicId (roles.review).
 *
 * The backend updates the radius saved on the application and on the listing (whichever
 * exist) and never changes an approval status. Nothing is capped: a value above the
 * current maximum is refused with a message, here and by the backend.
 *
 * @param {object} props
 * @param {boolean} props.open
 * @param {(open: boolean) => void} props.onOpenChange
 * @param {string} props.userPublicId
 * @param {{ publicId: string, name: string }} props.service
 * @param {number | null} props.savedRadiusKm currently saved radius (null = default applies)
 * @param {number | null} props.maxRadiusKm current maximum, if known
 * @param {(result: object) => void} [props.onCorrected]
 */
export function RadiusCorrectionDialog({ open, onOpenChange, userPublicId, service, savedRadiusKm, maxRadiusKm, onCorrected }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && (
          <CorrectionForm
            userPublicId={userPublicId}
            service={service}
            savedRadiusKm={savedRadiusKm}
            maxRadiusKm={maxRadiusKm}
            onClose={() => onOpenChange(false)}
            onCorrected={onCorrected}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CorrectionForm({ userPublicId, service, savedRadiusKm, maxRadiusKm, onClose, onCorrected }) {
  const queryClient = useQueryClient();
  const id = useId();
  const [serverError, setServerError] = useState("");
  const effectiveMax = maxRadiusKm ?? null;
  const schema = useMemo(() => correctionSchema(effectiveMax), [effectiveMax]);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { coverageRadiusKm: savedRadiusKm === null || savedRadiusKm === undefined ? "" : String(savedRadiusKm), note: "" },
  });

  const mutation = useMutation({
    mutationFn: (values) =>
      correctProviderServiceRadius(userPublicId, service.publicId, {
        coverageRadiusKm: Number(values.coverageRadiusKm),
        ...(values.note.trim() ? { note: values.note.trim() } : {}),
      }),
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: providerCoverageKeys.all }),
        queryClient.invalidateQueries({ queryKey: roleRequestKeys.all }),
        queryClient.invalidateQueries({ queryKey: serviceListingKeys.all }),
        queryClient.invalidateQueries({ queryKey: serviceCatalogKeys.all }),
      ]);
      toast.success(`Coverage radius for ${service.name} set to ${formatKm(result?.coverageRadiusKm)}.`);
      onCorrected?.(result);
      onClose();
    },
    onError: (err) => {
      const detail = Array.isArray(err?.details) ? err.details.find((d) => d?.field === "coverageRadiusKm") : null;
      if (detail?.message) setError("coverageRadiusKm", { message: detail.message });
      // If the maximum was lowered after this page loaded, the server message names the new one.
      setServerError(err?.message || "Could not correct the coverage radius.");
    },
  });

  const pending = mutation.isPending;

  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={handleSubmit((values) => {
        setServerError("");
        mutation.mutate(values);
      })}
    >
      <DialogHeader>
        <DialogTitle>Correct coverage radius</DialogTitle>
        <DialogDescription>
          {service.name}. The new radius is saved on the provider&apos;s application and listing for this service. Approval status does not change.
        </DialogDescription>
      </DialogHeader>

      <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted px-3 py-2">
        <div>
          <dt className="text-xs text-muted-foreground">Saved radius</dt>
          <dd className="font-medium tabular-nums text-foreground">{savedRadiusKm === null || savedRadiusKm === undefined ? "Not chosen (default)" : formatKm(savedRadiusKm)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Current maximum</dt>
          <dd className="font-medium tabular-nums text-foreground">{effectiveMax === null ? "Unknown" : formatKm(effectiveMax)}</dd>
        </div>
      </dl>

      {serverError && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {serverError}
        </p>
      )}

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-radius`}>New coverage radius</Label>
        <div className="flex items-center gap-2">
          <Input
            id={`${id}-radius`}
            inputMode="decimal"
            autoComplete="off"
            disabled={pending}
            className="max-w-32"
            aria-invalid={errors.coverageRadiusKm ? "true" : undefined}
            aria-describedby={`${id}-radius-help`}
            {...register("coverageRadiusKm")}
          />
          <span className="text-sm text-muted-foreground">km</span>
        </div>
        <p id={`${id}-radius-help`} className="text-xs text-muted-foreground">
          More than 0, at most {effectiveMax === null ? `${RADIUS_LIMIT_KM} km (the server checks the current maximum)` : formatKm(effectiveMax)}, up to 2 decimals.
        </p>
        {errors.coverageRadiusKm && <p className="text-xs text-destructive">{errors.coverageRadiusKm.message}</p>}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-note`}>Note for the audit log (optional)</Label>
        <textarea
          id={`${id}-note`}
          rows={2}
          maxLength={MAX_CORRECTION_NOTE_LENGTH}
          disabled={pending}
          className="w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
          {...register("note")}
        />
        {errors.note && <p className="text-xs text-destructive">{errors.note.message}</p>}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden="true" />}
          Save radius
        </Button>
      </DialogFooter>
    </form>
  );
}
