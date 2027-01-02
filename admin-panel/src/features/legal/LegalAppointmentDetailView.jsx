"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { errorMessage, formatDateTime } from "@/features/users/user-filters";
import { cancelLegalAppointment, getLegalAppointment, legalKeys } from "@/lib/api/legal";
import { ACTORS, APPOINTMENT_EVENTS, APPOINTMENT_STATUSES, APPOINTMENT_TONES, CONSULTATION_TYPES, formatIndiaTime } from "./legal-text";
import { BackLink, Field, LabelledStatus, detailState } from "./legal-ui";
import { PersonLink } from "./PersonLink";

function History({ items }) {
  return (
    <ol aria-label="History" className="relative space-y-5 border-l border-border pl-5">
      {items.map((e, index) => (
        <li key={index} className="relative">
          <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full bg-brand-green ring-4 ring-background" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">{APPOINTMENT_EVENTS[e.event] ?? e.event}</p>
          <p className="text-xs text-muted-foreground">
            {ACTORS[e.by] ?? e.by} · {formatDateTime(e.at)}
          </p>
          {e.period && (
            <p className="mt-1 text-sm text-muted-foreground">
              {e.event === "RESCHEDULED" ? "Before" : "Asked for"}: {formatIndiaTime(e.period.startsAt)}
            </p>
          )}
          {e.reason && <p className="mt-1 text-sm text-foreground">Reason: {e.reason}</p>}
        </li>
      ))}
    </ol>
  );
}

export function LegalAppointmentDetailView({ code }) {
  const queryClient = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const query = useQuery({ queryKey: legalKeys.appointment(code), queryFn: ({ signal }) => getLegalAppointment(code, signal) });
  const cancel = useMutation({
    mutationFn: (reason) => cancelLegalAppointment(code, { reason }),
    onSuccess: () => {
      toast.success("Appointment cancelled. Both sides were told.");
      setCancelling(false);
    },
    onError: (error) => {
      toast.error("Could not cancel the appointment", { description: errorMessage(error) });
      if (error?.status === 409) setCancelling(false);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: legalKeys.all }),
  });

  const state = detailState({ query, page: "appointments", notFoundCodes: ["APPOINTMENT_NOT_FOUND"], notFoundTitle: "Appointment not found" });
  if (state) return state;
  const a = query.data.appointment;

  return (
    <div className="space-y-6">
      <BackLink page="appointments" />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-mono text-2xl font-semibold text-foreground">{a.appointmentCode}</h1>
          <div className="mt-1">
            <LabelledStatus status={a.status} labels={APPOINTMENT_STATUSES} tones={APPOINTMENT_TONES} />
          </div>
        </div>
        {["PENDING", "CONFIRMED"].includes(a.status) && (
          <Button variant="destructive" onClick={() => setCancelling(true)}>
            <Ban data-icon="inline-start" aria-hidden="true" />
            Cancel appointment
          </Button>
        )}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Appointment</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Starts (India time)">{formatIndiaTime(a.startsAt)}</Field>
              <Field label="Ends (India time)">{formatIndiaTime(a.endsAt)}</Field>
              <Field label="Advocate"><PersonLink person={a.advocate} advocate /></Field>
              <Field label="Client"><PersonLink person={a.client} /></Field>
              <Field label="Type">{CONSULTATION_TYPES[a.consultationType] ?? a.consultationType}</Field>
              <Field label="Requested">{formatDateTime(a.requestedAt)}</Field>
              {a.cancelledBy && <Field label="Cancelled by">{ACTORS[a.cancelledBy] ?? a.cancelledBy}</Field>}
            </dl>
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              The subject, the client&apos;s note, the meeting link and the summary are private and not shown to admins.
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>History</CardTitle>
          </CardHeader>
          <CardContent>
            <History items={a.history} />
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title="Cancel this appointment?"
        description="This cannot be undone. The client and the advocate are told, and both can read the reason."
        confirmLabel="Cancel appointment"
        variant="destructive"
        pending={cancel.isPending}
        note={{ label: "Reason", required: true, minLength: 5, maxLength: 500 }}
        onConfirm={(reason) => cancel.mutate(reason)}
      />
    </div>
  );
}

/** Reads :code from the URL. The backend validates it. */
export function LegalAppointmentDetailRoute() {
  const code = String(useParams().code);
  return <LegalAppointmentDetailView key={code} code={code} />;
}
