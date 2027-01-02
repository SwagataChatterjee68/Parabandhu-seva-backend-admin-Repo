"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { errorMessage, formatDateTime } from "@/features/users/user-filters";
import { getLegalComplaint, legalKeys, setLegalComplaintStatus } from "@/lib/api/legal";
import { APPOINTMENT_STATUSES, CASE_STATUSES, COMPLAINT_CATEGORIES, COMPLAINT_STATUSES, COMPLAINT_TONES, appointmentHref, formatIndiaTime } from "./legal-text";
import { BackLink, Field, LabelledStatus, detailState } from "./legal-ui";
import { PersonLink } from "./PersonLink";

const ANSWER = { label: "Answer for the client", required: true, minLength: 5, maxLength: 2000 };
const STEPS = {
  IN_REVIEW: { button: "Start review", variant: "outline", title: "Start the review?", description: "The client sees that somebody is looking at the complaint.", success: "Complaint is in review" },
  RESOLVED: { button: "Resolve", variant: "default", title: "Resolve this complaint?", description: "This is final. The client reads your answer.", success: "Complaint resolved", note: ANSWER },
  REJECTED: { button: "Reject", variant: "destructive", title: "Reject this complaint?", description: "This is final. Explain why: the client reads your answer.", success: "Complaint rejected", note: ANSWER },
};

export function LegalComplaintDetailView({ code }) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState(null);
  const query = useQuery({ queryKey: legalKeys.complaint(code), queryFn: ({ signal }) => getLegalComplaint(code, signal) });
  const mutation = useMutation({
    mutationFn: (note) => setLegalComplaintStatus(code, { status: step, ...(note ? { note } : {}) }),
    onSuccess: () => {
      toast.success(STEPS[step].success);
      setStep(null);
    },
    onError: (error) => {
      toast.error("Could not save the complaint", { description: errorMessage(error) });
      if (error?.status === 409) setStep(null);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: legalKeys.all }),
  });

  const state = detailState({ query, page: "complaints", notFoundCodes: ["COMPLAINT_NOT_FOUND"], notFoundTitle: "Complaint not found" });
  if (state) return state;
  const c = query.data.complaint;
  const dialog = step && STEPS[step];

  return (
    <div className="space-y-6">
      <BackLink page="complaints" />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{COMPLAINT_CATEGORIES[c.category] ?? c.category}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <LabelledStatus status={c.status} labels={COMPLAINT_STATUSES} tones={COMPLAINT_TONES} />
            <span className="font-mono">{c.complaintCode}</span>
            <span>Sent {formatDateTime(c.createdAt)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Next steps">
          {c.nextStatuses.map((status) => (
            <Button key={status} variant={STEPS[status].variant} onClick={() => setStep(status)}>
              {STEPS[status].button}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>What the client wrote</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm break-words whitespace-pre-wrap text-foreground">{c.description}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>About</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Client"><PersonLink person={c.complainant} /></Field>
              <Field label="Advocate"><PersonLink person={c.advocate} advocate /></Field>
              {c.appointment && (
                <Field label="Appointment">
                  <Link href={appointmentHref(c.appointment.appointmentCode)} className="font-mono font-medium text-brand-green hover:underline">{c.appointment.appointmentCode}</Link>
                  {`\n${APPOINTMENT_STATUSES[c.appointment.status] ?? c.appointment.status}, ${formatIndiaTime(c.appointment.startsAt)}`}
                </Field>
              )}
              {c.case && <Field label="Case">{`${c.case.caseCode}\n${CASE_STATUSES[c.case.status] ?? c.case.status}`}</Field>}
            </dl>
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              The case itself, its notes and documents stay private between the client and the advocate.
            </p>
          </CardContent>
        </Card>
      </div>

      {c.handledBy && (
        <Card>
          <CardHeader>
            <CardTitle>Answer</CardTitle>
            <CardDescription>
              Handled by {c.handledBy.fullName}, {formatDateTime(c.closedAt ?? c.updatedAt)}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm break-words whitespace-pre-wrap text-foreground">{c.resolutionNote ?? "No answer yet."}</p>
          </CardContent>
        </Card>
      )}

      {dialog && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setStep(null)}
          title={dialog.title}
          description={dialog.description}
          confirmLabel={dialog.button}
          variant={dialog.variant === "destructive" ? "destructive" : "default"}
          pending={mutation.isPending}
          note={dialog.note}
          onConfirm={(note) => mutation.mutate(note)}
        >
          {step === "RESOLVED" && <p className="text-sm text-muted-foreground">To act against the advocate, suspend the advocate on the review page.</p>}
        </ConfirmDialog>
      )}
    </div>
  );
}

/** Reads :code from the URL. The backend validates it. */
export function LegalComplaintDetailRoute() {
  const code = String(useParams().code);
  return <LegalComplaintDetailView key={code} code={code} />;
}
