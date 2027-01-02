"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, CalendarCheck, CheckCircle2, CircleAlert, Pencil, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { StatusBadge, formatStatusLabel } from "@/components/common/StatusBadge";
import { PERMISSIONS } from "@/constants/permissions";
import { DECISIONS, MAX_NOTE_LENGTH } from "@/constants/users";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { userDetailHref } from "@/features/users/links";
import { errorMessage, formatDate, formatDateTime } from "@/features/users/user-filters";
import { getAdvocateReview, legalKeys } from "@/lib/api/legal";
import { dashboardKeys } from "@/lib/api/dashboard";
import { decideRoleRequest, getRoleRequest, roleRequestKeys } from "@/lib/api/role-requests";
import { userKeys } from "@/lib/api/users";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { AdvocateDocumentsCard } from "./AdvocateDocumentsCard";
import { RegistrationDialog } from "./RegistrationDialog";
import { CONSULTATION_TYPES, LEGAL_PAGES, approvalItemLabel } from "./legal-text";
import { BackLink, Field, detailState } from "./legal-ui";

const ICONS = { APPROVE: CheckCircle2, REJECT: XCircle, SUSPEND: Ban };
const TEXT = {
  APPROVE: { ...DECISIONS.APPROVE, title: "Approve this advocate?", confirm: "Approve advocate", success: "Advocate approved", description: "The advocate can then set up the workspace. People can find the advocate only after the public search is opened." },
  REJECT: { ...DECISIONS.REJECT, title: "Reject this application?", confirm: "Reject application", success: "Application rejected" },
  SUSPEND: { ...DECISIONS.SUSPEND, label: "Suspend", title: "Suspend this advocate?", confirm: "Suspend advocate", success: "Advocate suspended", description: "The advocate loses access at once. Open appointments that have not started are cancelled, and those clients are told." },
};

function Checklist({ missing }) {
  if (!missing.length) {
    return (
      <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
        All details and documents are complete.
      </p>
    );
  }
  return (
    <ul aria-label="Missing for approval" className="grid gap-2 text-sm sm:grid-cols-2">
      {missing.map((code) => (
        <li key={code} className="flex items-start gap-2 text-foreground">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-brand-orange" aria-hidden="true" />
          {approvalItemLabel(code)}
        </li>
      ))}
    </ul>
  );
}

/** The check that cannot be automated: remembered in the audit log with the decision. */
function BarCouncilCheck({ registration, checked, onChange }) {
  return (
    <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm text-foreground">
      <input type="checkbox" className="mt-0.5 size-4 accent-brand-green" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <span className="font-medium">Checked with the State Bar Council</span>
        <span className="block text-muted-foreground">
          I confirmed enrolment {registration.barRegistrationNo} with {registration.stateBarCouncil}.
        </span>
      </span>
    </label>
  );
}

export function AdvocateReviewView({ publicId }) {
  const access = useAdminAccess();
  const queryClient = useQueryClient();
  const [decision, setDecision] = useState(null);
  const [checked, setChecked] = useState(false);
  const [correcting, setCorrecting] = useState(false);

  const review = useQuery({ queryKey: legalKeys.advocate(publicId), queryFn: ({ signal }) => getAdvocateReview(publicId, signal) });
  // The same request in the role-request API knows which decisions are possible now.
  const request = useQuery({ queryKey: roleRequestKeys.detail(publicId, "ADVOCATE"), queryFn: ({ signal }) => getRoleRequest(publicId, "ADVOCATE", signal) });

  const close = () => {
    setDecision(null);
    setChecked(false);
  };
  const mutation = useMutation({
    mutationFn: ({ note }) =>
      decideRoleRequest(publicId, "ADVOCATE", { decision, ...(note ? { note } : {}), ...(decision === "APPROVE" ? { barCouncilChecked: checked } : {}) }),
    onSuccess: () => {
      toast.success(TEXT[decision].success);
      close();
    },
    onError: (error) => {
      const missing = error?.details?.missing;
      toast.error("Could not save the decision", { description: Array.isArray(missing) ? `Missing: ${missing.map(approvalItemLabel).join(", ")}` : errorMessage(error) });
      if (error?.status === 409) close(); // something changed: show the fresh state
    },
    onSettled: () => {
      for (const queryKey of [legalKeys.all, roleRequestKeys.all, userKeys.all, dashboardKeys.all]) queryClient.invalidateQueries({ queryKey });
    },
  });

  const state = detailState({ query: review, page: "advocates", notFoundCodes: ["ADVOCATE_NOT_FOUND"], notFoundTitle: "Advocate not found" });
  if (state) return state;

  const { user, status, profile: p, practiceAreas, missingForApproval, appliedAt, verifiedAt } = review.data;
  const allowed = request.data?.allowedDecisions ?? [];
  const last = request.data?.lastDecision;
  const offers = [p.offersInPerson && CONSULTATION_TYPES.IN_PERSON, p.offersOnline && CONSULTATION_TYPES.ONLINE, p.offersPhone && CONSULTATION_TYPES.PHONE].filter(Boolean);
  const notReady = missingForApproval.length > 0;

  return (
    <div className="space-y-6">
      <BackLink page="advocates" />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{user.fullName}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <StatusBadge status={status} />
            <span>Applied {formatDateTime(appliedAt)}</span>
            {verifiedAt && <span>· Approved {formatDateTime(verifiedAt)}</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Decisions">
          {allowed.map((value) => {
            const Icon = ICONS[value];
            return (
              <Button key={value} variant={TEXT[value].variant} disabled={value === "APPROVE" && notReady} onClick={() => setDecision(value)}>
                <Icon data-icon="inline-start" aria-hidden="true" />
                {TEXT[value].label}
              </Button>
            );
          })}
        </div>
      </div>

      {user.status !== "ACTIVE" && (
        <p className="flex items-start gap-2 rounded-lg bg-orange-50 px-3 py-2 text-sm text-orange-800 dark:bg-orange-500/10 dark:text-orange-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          This user&apos;s account is {user.status.toLowerCase()}. A decision here does not change the account.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Needed for approval</CardTitle>
          <CardDescription>Approving is possible when nothing is missing. You also confirm the enrolment with the State Bar Council.</CardDescription>
        </CardHeader>
        <CardContent>
          <Checklist missing={missingForApproval} />
        </CardContent>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Registration</CardTitle>
            <CardDescription>The advocate cannot change these after approval.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Bar registration number">{p.barRegistrationNo}</Field>
              <Field label="State Bar Council">{p.stateBarCouncil}</Field>
              <Field label="Enrolled on">{p.enrolledOn ? formatDate(p.enrolledOn) : null}</Field>
              <Field label="Qualification">{p.qualification}</Field>
            </dl>
            <Button variant="outline" size="sm" onClick={() => setCorrecting(true)}>
              <Pencil data-icon="inline-start" aria-hidden="true" />
              Correct registration
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Contact and practice</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Phone">{user.phone}</Field>
              <Field label="Email">{user.email}</Field>
              <Field label="Practice areas">{practiceAreas.map((a) => (a.isActive ? a.name : `${a.name} (switched off)`)).join(", ") || null}</Field>
              <Field label="Consultation">{offers.join(", ") || null}</Field>
              <Field label="Court">{p.courtName}</Field>
              <Field label="Languages">{p.languages?.join(", ").toUpperCase() || null}</Field>
              <Field label="Office address">{[p.officeAddress, p.city, p.district, p.state, p.postalCode].filter(Boolean).join(", ") || null}</Field>
              <Field label="Consultation fee">{p.consultationFee == null ? null : `₹${p.consultationFee}`}</Field>
            </dl>
            <div className="flex flex-wrap gap-2">
              {hasAnyPermission(access, [PERMISSIONS.USERS_VIEW]) && (
                <Button asChild variant="outline" size="sm">
                  <Link href={userDetailHref(user.publicId)}>User profile</Link>
                </Button>
              )}
              {hasAnyPermission(access, [PERMISSIONS.ADVOCATES_MANAGE]) && (
                <Button asChild variant="outline" size="sm">
                  <Link href={`${LEGAL_PAGES.appointments.href}?advocate=${encodeURIComponent(user.publicId)}`}>
                    <CalendarCheck data-icon="inline-start" aria-hidden="true" />
                    Appointments
                  </Link>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <AdvocateDocumentsCard publicId={publicId} documentTypes={review.data.documentTypes} documents={review.data.documents} advocateApproved={status === "APPROVED"} />

      {last && (
        <Card>
          <CardHeader>
            <CardTitle>Latest decision</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-3">
              <Field label="Status change">{last.from && last.to ? `${formatStatusLabel(last.from)} → ${formatStatusLabel(last.to)}` : null}</Field>
              <Field label="Decided by">{last.admin?.fullName}</Field>
              <Field label="Decided on">{formatDateTime(last.decidedAt)}</Field>
              <div className="sm:col-span-3">
                <Field label="Admin note">{last.note || "No note was added."}</Field>
              </div>
            </dl>
          </CardContent>
        </Card>
      )}

      {correcting && <RegistrationDialog publicId={publicId} profile={p} onClose={() => setCorrecting(false)} />}
      {decision && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && close()}
          title={TEXT[decision].title}
          description={TEXT[decision].description}
          confirmLabel={TEXT[decision].confirm}
          variant={TEXT[decision].variant}
          pending={mutation.isPending}
          blocked={decision === "APPROVE" && !checked}
          note={{ label: TEXT[decision].noteLabel, maxLength: MAX_NOTE_LENGTH }}
          onConfirm={(note) => mutation.mutate({ note })}
        >
          {decision === "APPROVE" && <BarCouncilCheck registration={p} checked={checked} onChange={setChecked} />}
        </ConfirmDialog>
      )}
    </div>
  );
}

/** Reads :publicId from the URL. The backend validates it. */
export function AdvocateReviewRoute() {
  const publicId = String(useParams().publicId);
  return <AdvocateReviewView key={publicId} publicId={publicId} />;
}
