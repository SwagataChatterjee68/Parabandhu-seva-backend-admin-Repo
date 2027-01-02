"use client";

import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Tags } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { StatusBadge } from "@/components/common/StatusBadge";
import { errorMessage } from "@/features/users/user-filters";
import { createPracticeArea, legalKeys, listPracticeAreas, updatePracticeArea } from "@/lib/api/legal";
import { LEGAL_PAGES } from "./legal-text";
import { DataList, TEXTAREA } from "./legal-ui";

const details = {
  name: z.string().trim().min(2, "At least 2 characters").max(120, "At most 120 characters"),
  description: z.string().trim().max(500, "At most 500 characters").refine((v) => v.length !== 1, "At least 2 characters"),
  sortOrder: z.string().trim().refine((v) => /^\d+$/.test(v) && Number(v) <= 10000, "A whole number from 0 to 10000"),
};
const editSchema = z.object(details);
const createSchema = z.object({ ...details, key: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,59}$/, "Use 2-60 letters, digits or underscores, e.g. FAMILY") });

function AreaDialog({ area, onClose }) {
  const base = useId();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState("");
  const { register, handleSubmit, setError, formState: { errors } } = useForm({
    resolver: zodResolver(area ? editSchema : createSchema),
    defaultValues: { key: "", name: area?.name ?? "", description: area?.description ?? "", sortOrder: String(area?.sortOrder ?? 0) },
  });
  const mutation = useMutation({
    mutationFn: ({ key, name, description, sortOrder }) => {
      const body = { name, description: description || null, sortOrder: Number(sortOrder) };
      return area ? updatePracticeArea(area.id, body) : createPracticeArea({ key, ...body });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: legalKeys.practiceAreas });
      toast.success(area ? "Practice area saved" : "Practice area added");
      onClose();
    },
    onError: (error) => {
      if (error?.code === "PRACTICE_AREA_EXISTS") setError("key", { message: "This key is already used" });
      setServerError(errorMessage(error));
    },
  });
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
          <DialogTitle>{area ? "Edit practice area" : "New practice area"}</DialogTitle>
          <DialogDescription>{area ? `Key ${area.key}. The key cannot be changed.` : "Advocates choose from these when they apply."}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          noValidate
          onSubmit={handleSubmit((values) => {
            setServerError("");
            mutation.mutate(values);
          })}
        >
          {serverError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {serverError}
            </p>
          )}
          {field("name", "Name", { placeholder: "e.g. Family" })}
          {!area && field("key", "Key", { placeholder: "e.g. FAMILY" })}
          {field("sortOrder", "Sort order (lowest first)", { type: "number", min: 0, max: 10000 })}
          <div className="grid gap-1.5">
            <Label htmlFor={`${base}-description`}>Description (optional)</Label>
            <textarea id={`${base}-description`} rows={3} maxLength={500} disabled={mutation.isPending} className={TEXTAREA} {...register("description")} />
            {errors.description && <p className="text-xs text-destructive">{errors.description.message}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {area ? "Save changes" : "Add practice area"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PracticeAreasView() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(null); // { area } or null
  const [target, setTarget] = useState(null); // area to switch on or off
  const list = useQuery({ queryKey: legalKeys.practiceAreas, queryFn: ({ signal }) => listPracticeAreas(signal) });
  const items = list.data?.items ?? [];

  const toggle = useMutation({
    mutationFn: (area) => updatePracticeArea(area.id, { isActive: !area.isActive }),
    onSuccess: (_data, area) => toast.success(area.isActive ? "Practice area switched off" : "Practice area switched on"),
    onError: (error) => toast.error("Could not change the practice area", { description: errorMessage(error) }),
    onSettled: () => {
      setTarget(null);
      queryClient.invalidateQueries({ queryKey: legalKeys.practiceAreas });
    },
  });

  const columns = [
    {
      header: "Name",
      cell: (a) => (
        <>
          <p className="font-medium text-foreground">{a.name}</p>
          <p className="font-mono text-xs text-muted-foreground">{a.key}</p>
          {a.description && <p className="max-w-md truncate text-xs text-muted-foreground">{a.description}</p>}
        </>
      ),
    },
    { header: "Advocates", cell: (a) => a.advocateCount },
    { header: "Sort order", cell: (a) => a.sortOrder },
    { header: "Status", cell: (a) => <StatusBadge status={a.isActive ? "ACTIVE" : "INACTIVE"} label={a.isActive ? "On" : "Off"} /> },
    {
      header: "",
      cell: (a) => (
        <div className="flex gap-1.5 md:justify-end">
          <Button variant="outline" size="sm" aria-label={`Edit ${a.name}`} onClick={() => setForm({ area: a })}>
            Edit
          </Button>
          <Button variant="outline" size="sm" aria-label={`Switch ${a.isActive ? "off" : "on"} ${a.name}`} onClick={() => setTarget(a)}>
            Switch {a.isActive ? "off" : "on"}
          </Button>
        </div>
      ),
    },
  ];
  const addButton = (
    <Button onClick={() => setForm({ area: null })}>
      <Plus data-icon="inline-start" aria-hidden="true" />
      New practice area
    </Button>
  );

  return (
    <div className="space-y-6">
      <PageHeader title={LEGAL_PAGES.practiceAreas.title} description={LEGAL_PAGES.practiceAreas.description} actions={addButton} />
      <Card>
        <CardContent>
          {list.isPending ? (
            <LoadingSkeleton count={5} />
          ) : list.isError ? (
            <ErrorState title="Could not load the practice areas" error={list.error} onRetry={list.refetch} />
          ) : items.length ? (
            <DataList caption="Practice areas" items={items} rowKey={(a) => a.id} columns={columns} />
          ) : (
            <EmptyState icon={Tags} title="No practice areas yet" description="Advocates cannot finish an application before at least one practice area exists." />
          )}
        </CardContent>
      </Card>
      {form && <AreaDialog area={form.area} onClose={() => setForm(null)} />}
      {target && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setTarget(null)}
          title={`Switch ${target.isActive ? "off" : "on"} “${target.name}”?`}
          description={target.isActive ? "It disappears from the lists in the app. Existing appointments and cases keep it." : "Advocates and clients can choose it again."}
          confirmLabel={`Switch ${target.isActive ? "off" : "on"}`}
          variant={target.isActive ? "destructive" : "default"}
          pending={toggle.isPending}
          onConfirm={() => toggle.mutate(target)}
        />
      )}
    </div>
  );
}
