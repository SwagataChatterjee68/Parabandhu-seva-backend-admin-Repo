"use client";

import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { correctAdvocateRegistration, legalKeys } from "@/lib/api/legal";
import { TEXTAREA } from "./legal-ui";

const text = (min, max) => z.string().trim().min(min, `At least ${min} ${min === 1 ? "character" : "characters"}`).max(max, `At most ${max} characters`);
// An empty field stays as it is: an admin can correct one detail while another is still missing.
const schema = z.object({
  barRegistrationNo: z.union([z.literal(""), text(1, 120)]),
  stateBarCouncil: z.string().trim().refine((v) => v === "" || (v.length >= 3 && v.length <= 120), "3 to 120 characters"),
  enrolledOn: z.string(),
  reason: text(5, 500),
});

/** @param {{ publicId: string, profile: any, onClose: () => void }} props */
export function RegistrationDialog({ publicId, profile, onClose }) {
  const base = useId();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState("");
  const current = { barRegistrationNo: profile.barRegistrationNo ?? "", stateBarCouncil: profile.stateBarCouncil ?? "", enrolledOn: profile.enrolledOn ?? "" };
  const { register, handleSubmit, formState: { errors } } = useForm({ resolver: zodResolver(schema), defaultValues: { ...current, reason: "" } });

  const mutation = useMutation({
    mutationFn: (body) => correctAdvocateRegistration(publicId, body),
    onSuccess: (data) => {
      queryClient.setQueryData(legalKeys.advocate(publicId), data);
      toast.success("Registration details saved");
      onClose();
    },
    onError: (error) => setServerError(error?.message || "Could not save the registration details."),
  });
  const save = ({ reason, ...values }) => {
    const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => value && value !== current[key]));
    if (!Object.keys(changed).length) {
      setServerError("Change at least one detail first.");
      return;
    }
    setServerError("");
    mutation.mutate({ ...changed, reason });
  };

  const field = (name, label, props) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`${base}-${name}`}>{label}</Label>
      <Input id={`${base}-${name}`} disabled={mutation.isPending} {...props} {...register(name)} />
      {errors[name] && <p className="text-xs text-destructive">{errors[name].message}</p>}
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !mutation.isPending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Correct registration</DialogTitle>
          <DialogDescription>Only after checking new proof. The old and new values are kept in the audit log.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" noValidate onSubmit={handleSubmit(save)}>
          {serverError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {serverError}
            </p>
          )}
          {field("barRegistrationNo", "Bar registration number")}
          {field("stateBarCouncil", "State Bar Council")}
          {field("enrolledOn", "Enrolled on", { type: "date" })}
          <div className="grid gap-1.5">
            <Label htmlFor={`${base}-reason`}>Reason</Label>
            <textarea id={`${base}-reason`} rows={3} maxLength={500} disabled={mutation.isPending} className={TEXTAREA} {...register("reason")} />
            {errors.reason && <p className="text-xs text-destructive">{errors.reason.message}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
