"use client";

import { useEffect, useId, useState } from "react";
import { FormProvider, useForm, useFormContext, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CircleAlert, Loader2, Lock, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { StatusBadge } from "@/components/common/StatusBadge";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { errorMessage, formatDateTime } from "@/features/users/user-filters";
import { getLegalSettings, legalKeys, saveLegalSettings } from "@/lib/api/legal";
import { DOCUMENT_LABELS, LEGAL_PAGES, gateItemLabel } from "./legal-text";
import { TEXTAREA } from "./legal-ui";
import { FEATURES, OUTCOMES, REQUIRED_TOPICS, REQUIREMENTS, TOPICS, settingsFormSchema, toFormValues, toSettings } from "./settings-schema";

const SWITCHES = {
  directoryEnabled: { gate: "directory", label: "Advocate search in the app" },
  bookingEnabled: { gate: "booking", label: "Appointment booking in the app" },
  uploadsEnabled: { gate: "uploads", label: "Document upload" },
};
const SELECT = "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30 [&>option]:bg-popover";
const CHECKBOX = "mt-0.5 size-4 shrink-0 accent-brand-green disabled:opacity-50";

/** One labelled control of the form, with its error. `as`: "input", "textarea" or "select". */
function FormField({ name, label, hint, as = "input", options, className, ...props }) {
  const id = useId();
  const { register, getFieldState, formState } = useFormContext();
  const { error } = getFieldState(name, formState);
  const shared = { id, "aria-invalid": error ? "true" : undefined, "aria-describedby": error || hint ? `${id}-hint` : undefined, ...props, ...register(name) };
  return (
    <div className={`grid content-start gap-1.5 ${className ?? ""}`}>
      <Label htmlFor={id}>{label}</Label>
      {as === "textarea" && <textarea className={TEXTAREA} {...shared} />}
      {as === "input" && <Input autoComplete="off" {...shared} />}
      {as === "select" && (
        <select className={SELECT} {...shared}>
          {Object.entries(options).map(([value, text]) => (
            <option key={value} value={value}>{text}</option>
          ))}
        </select>
      )}
      {(error || hint) && <p id={`${id}-hint`} className={`text-xs ${error ? "text-destructive" : "text-muted-foreground"}`}>{error?.message ?? hint}</p>}
    </div>
  );
}

function Check({ name, label, value, disabled, hint }) {
  const { register } = useFormContext();
  return (
    <label className="flex items-start gap-2 text-sm text-foreground">
      <input type="checkbox" className={CHECKBOX} value={value} disabled={disabled} {...register(name)} />
      <span>
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

function Section({ title, description, children }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

/** A switch can be turned on only when its saved conditions are met. Turning off always works. */
function SwitchRow({ name, gate, disabled }) {
  const on = useWatch({ name });
  const locked = gate.missing.length > 0 && !on;
  return (
    <div className="space-y-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Check name={name} label={<span className="font-medium">{SWITCHES[name].label}</span>} disabled={disabled || locked} />
        <StatusBadge status={gate.open ? "OPEN" : "CLOSED"} label={gate.open ? "Open now" : "Closed now"} tone={gate.open ? "success" : "neutral"} />
      </div>
      {gate.missing.length > 0 && (
        <ul aria-label={`Missing for: ${SWITCHES[name].label}`} className="space-y-1 pl-6 text-sm text-muted-foreground">
          {gate.missing.map((code) => (
            <li key={code} className="flex items-start gap-2">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-brand-orange" aria-hidden="true" />
              {gateItemLabel(code)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OpinionFields({ disabled }) {
  const has = useWatch({ name: "hasOpinion" });
  const field = (name, label, props) => <FormField name={`legalOpinion.${name}`} label={label} disabled={disabled} {...props} />;
  return (
    <>
      <Check name="hasOpinion" label="A written opinion of an Indian lawyer was received" disabled={disabled} />
      {has && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {field("lawyerName", "Lawyer")}
            {field("lawyerEnrolmentNo", "Enrolment number of the lawyer")}
            {field("opinionDate", "Date of the opinion", { type: "date" })}
            {field("documentReference", "Document reference", { hint: "Where the signed document is kept" })}
            {field("outcome", "Outcome", { as: "select", options: { "": "Choose…", ...OUTCOMES } })}
            {field("approvedBy", "Approved by", { hint: "Who decided for the platform" })}
          </div>
          {field("conditions", "Conditions", { as: "textarea", rows: 3, hint: "Write “None” when there are none" })}
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">The opinion covers these features</legend>
            {Object.entries(FEATURES).map(([value, label]) => <Check key={value} name="legalOpinion.features" value={value} label={label} disabled={disabled} />)}
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-foreground">The opinion covers these topics</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {Object.entries(TOPICS).map(([value, label]) => (
                <Check key={value} name="legalOpinion.topics" value={value} label={`${value}: ${label}${REQUIRED_TOPICS.includes(value) ? " (needed)" : ""}`} disabled={disabled} />
              ))}
            </div>
          </fieldset>
        </div>
      )}
    </>
  );
}

/** The server shows only the fingerprint of a key, never the key. */
function KeyFingerprints({ loadedKeys, disabled }) {
  const { setValue } = useFormContext();
  const recorded = useWatch({ name: "documentKeyFingerprints" }) ?? [];
  const versions = [...new Set([...loadedKeys, ...recorded].map((k) => k.version))].sort((a, b) => a - b);
  if (!versions.length) return <p className="text-sm text-muted-foreground">No encryption key is set up on the server.</p>;
  return (
    <ul aria-label="Encryption keys" className="space-y-2 text-sm">
      {versions.map((version) => {
        const loaded = loadedKeys.find((k) => k.version === version);
        const saved = recorded.find((k) => k.version === version);
        const matches = loaded && saved?.fingerprint === loaded.fingerprint;
        return (
          <li key={version} className="flex flex-wrap items-center gap-2">
            <span>
              Key version {version}: <span className="font-mono text-xs">{(loaded ?? saved).fingerprint}</span>
            </span>
            {matches && <StatusBadge status="RECORDED" tone="success" />}
            {saved && !loaded && <StatusBadge status="MISSING" label="Not on the server" tone="danger" />}
            {saved && loaded && !matches && <StatusBadge status="DIFFERENT" label="Different key on the server" tone="danger" />}
            {!saved && (
              <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setValue("documentKeyFingerprints", [...recorded, { version, fingerprint: loaded.fingerprint }], { shouldDirty: true })}>
                Record key version {version}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function LegalSettingsView() {
  const access = useAdminAccess();
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [pendingValues, setPendingValues] = useState(null); // waiting for confirmation: something opens

  const query = useQuery({
    queryKey: legalKeys.settings,
    queryFn: ({ signal }) => getLegalSettings(signal),
    // A background refetch would replace what is being typed.
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const data = query.data;
  const canEdit = Boolean(data?.canEdit && access?.isSuperAdmin); // the server decides; this only hides controls
  const form = useForm({ resolver: zodResolver(settingsFormSchema), values: data ? toFormValues(data.settings) : undefined });
  const { isDirty } = form.formState;

  const mutation = useMutation({
    mutationFn: (values) => saveLegalSettings({ ...toSettings(values), expectedVersion: data.version }),
    onSuccess: (saved) => {
      queryClient.setQueryData(legalKeys.settings, saved);
      queryClient.invalidateQueries({ queryKey: legalKeys.overview });
      toast.success("Legal settings saved");
    },
    onError: (error) => {
      if (error?.code === "SETTINGS_CHANGED") setConflict(true);
      const missing = error?.details?.missing;
      setServerError(`${errorMessage(error)}${Array.isArray(missing) ? ` Missing: ${missing.map(gateItemLabel).join("; ")}.` : ""}`);
      toast.error("The settings were not saved");
    },
    onSettled: () => setPendingValues(null),
  });

  // The message sits at the top of a long page.
  useEffect(() => {
    if (serverError) document.getElementById("legal-settings-error")?.scrollIntoView?.({ block: "center" });
  }, [serverError]);

  if (!data) return query.isError ? <ErrorState title="Could not load the legal settings" error={query.error} onRetry={query.refetch} /> : <LoadingSkeleton count={5} />;

  const reload = async () => {
    const { data: fresh } = await query.refetch();
    if (!fresh) return;
    form.reset(toFormValues(fresh.settings));
    setConflict(false);
    setServerError("");
  };
  const submit = (values) => {
    setServerError("");
    const opens = Object.keys(SWITCHES).filter((name) => values[name] && !data.settings[name]);
    if (opens.length) setPendingValues({ values, opens });
    else mutation.mutate(values);
  };
  const disabled = !canEdit || mutation.isPending;

  return (
    <FormProvider {...form}>
      <div className="space-y-6">
        <PageHeader title={LEGAL_PAGES.settings.title} description={LEGAL_PAGES.settings.description} />

        {!canEdit && (
          <p role="note" className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
            <Lock className="size-4 shrink-0" aria-hidden="true" />
            You can read these settings. Only a Super Admin can change them.
          </p>
        )}
        {data.invalidStoredValue && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            The stored settings are damaged, so everything is closed and the default values are shown. Check them and save again.
          </p>
        )}
        {serverError && (
          <div id="legal-settings-error" role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
            <span>{serverError}</span>
            {conflict && (
              <Button type="button" variant="outline" size="sm" onClick={reload}>
                <RefreshCw data-icon="inline-start" aria-hidden="true" />
                Reload current settings
              </Button>
            )}
          </div>
        )}

        <form className="space-y-6" noValidate aria-label={LEGAL_PAGES.settings.title} onSubmit={form.handleSubmit(submit, () => toast.error("Please check the marked fields"))}>
          <Section title="Switches" description="A switch stays locked until everything listed under it is done and saved.">
            <div className="divide-y divide-border">
              {Object.entries(SWITCHES).map(([name, { gate }]) => <SwitchRow key={name} name={name} gate={data.gates[gate]} disabled={disabled} />)}
            </div>
          </Section>

          <Section title="Legal opinion" description="Write down what the lawyer really gave you. Without it, the search and booking cannot open.">
            <OpinionFields disabled={disabled} />
          </Section>

          <Section title="Terms and disclaimer" description="Clients accept this version when they book. Change the version whenever the text changes.">
            <FormField name="consentVersion" label="Terms version" hint="“draft” means: not approved yet" disabled={disabled} className="sm:max-w-xs" />
            <FormField name="disclaimerText" label="Disclaimer" as="textarea" rows={6} disabled={disabled} />
          </Section>

          <Section title="Booking rules">
            <div className="grid gap-4 sm:grid-cols-3">
              <FormField name="minLeadMinutes" label="Shortest notice (minutes)" type="number" min={30} max={10080} disabled={disabled} />
              <FormField name="maxAdvanceDays" label="Bookable days ahead" type="number" min={1} max={90} disabled={disabled} />
              <FormField name="maxPendingAppointments" label="Open requests per client" type="number" min={1} max={10} disabled={disabled} />
            </div>
            <Check name="showConsultationFee" label="Show the consultation fee in the app" hint="Only when the legal opinion allows it (topic C2)" disabled={disabled} />
          </Section>

          <Section title="Verification documents" description="What an advocate must send before approval.">
            <div className="grid gap-4 sm:grid-cols-3">
              {Object.entries(DOCUMENT_LABELS).map(([type, label]) => (
                <FormField
                  key={type}
                  name={`documentRequirements.${type}`}
                  label={label}
                  as="select"
                  // Fixed: an application without proof of enrolment cannot be checked.
                  options={type === "BAR_COUNCIL_ID" ? { REQUIRED: REQUIREMENTS.REQUIRED } : REQUIREMENTS}
                  disabled={disabled}
                />
              ))}
            </div>
          </Section>

          <Section title="Upload conditions" description="Confirm only what was really checked.">
            <KeyFingerprints loadedKeys={data.loadedKeys} disabled={disabled} />
            <Check name="uploadConfirmations.keyBackupsChecked" label="Two separate key backups were made and tested" hint="Without the key, no stored document can ever be opened again" disabled={disabled} />
            <Check name="uploadConfirmations.fileBackupWorking" label="The backup of the stored files works" disabled={disabled} />
            <Check name="uploadConfirmations.retentionAndNoticeApproved" label="The retention rules and the privacy notice are approved" disabled={disabled} />
            <FormField
              name="closedCaseRetentionDays"
              label="Keep closed cases (days)"
              type="number"
              min={30}
              max={3650}
              hint="Empty: not decided. This is only recorded: closed cases are not deleted automatically yet."
              disabled={disabled}
              className="sm:max-w-xs"
            />
          </Section>

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              {data.updatedAt ? `Last saved ${formatDateTime(data.updatedAt)}${data.updatedBy?.fullName ? ` by ${data.updatedBy.fullName}` : ""}.` : "Never saved: these are the default values."}
            </p>
            {canEdit && (
              <Button type="submit" disabled={mutation.isPending || conflict || (!isDirty && !data.invalidStoredValue)}>
                {mutation.isPending && <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden="true" />}
                Save settings
              </Button>
            )}
          </div>
        </form>

        <ConfirmDialog
          open={pendingValues !== null}
          onOpenChange={(open) => !open && setPendingValues(null)}
          title="Open this in the app?"
          description={`App users get access at once: ${(pendingValues?.opens ?? []).map((name) => SWITCHES[name].label).join(", ")}.`}
          confirmLabel="Save and open"
          pending={mutation.isPending}
          onConfirm={() => mutation.mutate(pendingValues.values)}
        />
      </div>
    </FormProvider>
  );
}
