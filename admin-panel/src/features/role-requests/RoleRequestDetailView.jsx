"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, Ban, CheckCircle2, ChevronRight, Info, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { StatusBadge, formatStatusLabel } from "@/components/common/StatusBadge";
import { PERMISSIONS } from "@/constants/permissions";
import { DECISIONS, MAX_NOTE_LENGTH, roleLabel } from "@/constants/users";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { decideRoleRequest, getRoleRequest, roleRequestKeys } from "@/lib/api/role-requests";
import { userKeys } from "@/lib/api/users";
import { dashboardKeys } from "@/lib/api/dashboard";
import { errorMessage, formatDate, formatDateTime, initials } from "@/features/users/user-filters";
import { userDetailHref } from "@/features/users/links";
import { advocateHref } from "@/features/legal/legal-text";
import { ProviderDocumentsCard } from "./ProviderDocumentsCard";
import { fieldLabel, fieldValue } from "./profile-fields";
import { CoverageConflictDialog } from "@/features/provider-coverage/CoverageConflictDialog";
import { ProviderCoverageCard } from "@/features/provider-coverage/ProviderCoverageCard";
import { parseRadiusConflict } from "@/features/provider-coverage/coverage-helpers";

const DECISION_ICONS = { APPROVE: CheckCircle2, REJECT: XCircle, SUSPEND: Ban };
const DECISION_LABELS = { APPROVE: "Approved", REJECT: "Rejected", SUSPEND: "Suspended" };


function Field({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words whitespace-pre-line text-foreground">{children ?? "—"}</dd>
    </div>
  );
}

/**
 * One role request: the applicant, the details they submitted, and the
 * approve / reject / suspend decisions the backend allows for its status.
 * @param {{ userPublicId: string, roleKey: string }} props
 */
export function RoleRequestDetailView({ userPublicId, roleKey }) {
  const access = useAdminAccess();
  const queryClient = useQueryClient();
  const [decision, setDecision] = useState(null);
  // 409 COVERAGE_RADIUS_ABOVE_MAXIMUM from an approval: which radii must be corrected first.
  const [coverageConflict, setCoverageConflict] = useState(null);

  const request = useQuery({
    queryKey: roleRequestKeys.detail(userPublicId, roleKey),
    queryFn: ({ signal }) => getRoleRequest(userPublicId, roleKey, signal),
  });

  const mutation = useMutation({
    mutationFn: ({ decision: value, note }) => decideRoleRequest(userPublicId, roleKey, { decision: value, ...(note ? { note } : {}) }),
    onSuccess: (_result, { decision: value }) => {
      toast.success(DECISIONS[value].success);
      setDecision(null);
    },
    onError: (error) => {
      const conflict = parseRadiusConflict(error);
      if (conflict) {
        // Not approved: show which saved radius is above the maximum and how to correct it.
        setDecision(null);
        setCoverageConflict(conflict);
        return;
      }
      toast.error("Could not save the decision", { description: errorMessage(error) });
      // Someone else may have decided first: close and show the fresh status.
      if (error?.status === 409) setDecision(null);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: roleRequestKeys.all });
      queryClient.invalidateQueries({ queryKey: userKeys.all });
      queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });

  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
      <Link href="/dashboard/role-requests">
        <ArrowLeft data-icon="inline-start" aria-hidden="true" />
        Back to role requests
      </Link>
    </Button>
  );

  if (request.isPending) {
    return (
      <div className="flex flex-col gap-6">
        {back}
        <LoadingSkeleton variant="cards" count={2} className="xl:grid-cols-2" />
        <LoadingSkeleton count={5} />
      </div>
    );
  }

  if (request.isError) {
    const code = request.error?.code;
    const notFound = code === "ROLE_REQUEST_NOT_FOUND" || code === "ROLE_HAS_NO_APPROVAL" || code === "VALIDATION_ERROR";
    return (
      <div className="flex flex-col gap-6">
        {back}
        <Card>
          <CardContent>
            <ErrorState
              title={notFound ? "Role request not found" : "Could not load this role request"}
              error={notFound ? { message: "This user has no request for this role, or the link is wrong." } : request.error}
              onRetry={notFound ? undefined : () => request.refetch()}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const { user, profile, status, requestedAt, allowedDecisions = [], lastDecision = null } = request.data;
  // An advocate needs the document checklist and the Bar Council check: decided on an own page.
  const isAdvocate = request.data.roleKey === "ADVOCATE";
  const role = roleLabel(request.data.roleKey);
  const canViewUser = hasAnyPermission(access, [PERMISSIONS.USERS_VIEW]);
  const dialog = decision ? DECISIONS[decision] : null;
  const employerSuspend = decision === "SUSPEND" && request.data.roleKey === "EMPLOYER";

  return (
    <div className="flex flex-col gap-6">
      {back}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{role} request</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <StatusBadge status={status} />
            <span>
              Requested <time dateTime={requestedAt}>{formatDateTime(requestedAt)}</time>
            </span>
          </div>
        </div>
        {isAdvocate && (
          <Button asChild>
            <Link href={advocateHref(user.id)}>
              Review documents and decide
              <ChevronRight data-icon="inline-end" aria-hidden="true" />
            </Link>
          </Button>
        )}
        {!isAdvocate && allowedDecisions.length > 0 && (
          <div className="flex flex-wrap gap-2" aria-label="Decisions">
            {allowedDecisions.map((value) => {
              const config = DECISIONS[value];
              if (!config) return null;
              const Icon = DECISION_ICONS[value];
              return (
                <Button key={value} variant={config.variant === "destructive" ? "destructive" : "default"} onClick={() => setDecision(value)}>
                  <Icon data-icon="inline-start" aria-hidden="true" />
                  {config.label}
                </Button>
              );
            })}
          </div>
        )}
      </div>

      {user.status !== "ACTIVE" && (
        <p className="flex items-start gap-2 rounded-lg bg-orange-50 px-3 py-2 text-sm text-orange-800 dark:bg-orange-500/10 dark:text-orange-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          This user&apos;s account is {user.status.toLowerCase()}. Approving the role does not reactivate the account.
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Applicant</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-green-soft text-sm font-semibold text-brand-green">
                {initials(user.fullName)}
              </span>
              <div className="min-w-0">
                <p className="truncate font-medium text-foreground">{user.fullName}</p>
                <StatusBadge status={user.status} label={`Account ${user.status.toLowerCase()}`} />
              </div>
            </div>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Email">{user.email || "No email"}</Field>
              <Field label="Phone"><span className="tabular-nums">{user.phone}</span></Field>
              <Field label="Registered">{user.createdAt ? formatDate(user.createdAt) : null}</Field>
              <Field label="User ID"><span className="font-mono text-xs break-all">{user.id}</span></Field>
            </dl>
            {canViewUser && (
              <Button asChild variant="outline" size="sm">
                <Link href={userDetailHref(user.id)}>
                  View full user profile
                  <ChevronRight data-icon="inline-end" aria-hidden="true" />
                </Link>
              </Button>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Application details</CardTitle>
            <CardDescription>What the applicant submitted for the {role.toLowerCase()} role.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2">
              {Object.entries(profile ?? {}).map(([name, value]) => (
                <Field key={name} label={fieldLabel(name)}>
                  {fieldValue(name, value)}
                </Field>
              ))}
            </dl>
          </CardContent>
        </Card>
      </div>

      {request.data.roleKey === "SERVICE_PROVIDER" && <ProviderDocumentsCard userPublicId={userPublicId} />}
      {request.data.roleKey === "SERVICE_PROVIDER" && <ProviderCoverageCard userPublicId={userPublicId} profile={profile} />}

      {lastDecision && (
        <Card>
          <CardHeader>
            <CardTitle>Latest decision</CardTitle>
            <CardDescription>From the admin audit log.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Decision">{DECISION_LABELS[lastDecision.decision] ?? lastDecision.decision}</Field>
              <Field label="Status change">
                {lastDecision.from && lastDecision.to
                  ? `${formatStatusLabel(lastDecision.from)} → ${formatStatusLabel(lastDecision.to)}`
                  : null}
              </Field>
              <Field label="Decided by">{lastDecision.admin?.fullName ?? null}</Field>
              <Field label="Decided on">
                {lastDecision.decidedAt ? <time dateTime={lastDecision.decidedAt}>{formatDateTime(lastDecision.decidedAt)}</time> : null}
              </Field>
              <div className="sm:col-span-2 lg:col-span-4">
                <Field label="Admin note">{lastDecision.note || "No note was added."}</Field>
              </div>
            </dl>
          </CardContent>
        </Card>
      )}

      {allowedDecisions.length === 0 && (
        <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          No decision is available for a request with this status.
        </p>
      )}

      {coverageConflict && (
        <CoverageConflictDialog
          conflict={coverageConflict}
          userPublicId={userPublicId}
          subject={`The ${role.toLowerCase()} request`}
          onClose={() => setCoverageConflict(null)}
        />
      )}

      {dialog && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDecision(null)}
          title={dialog.title}
          description={
            <>
              <span className="font-medium text-foreground">{user.fullName}</span> · {role}. {dialog.description}
            </>
          }
          confirmLabel={dialog.confirm}
          variant={dialog.variant}
          pending={mutation.isPending}
          note={{ label: dialog.noteLabel, maxLength: MAX_NOTE_LENGTH }}
          onConfirm={(note) => mutation.mutate({ decision, note })}
        >
          {employerSuspend && (
            <p className="rounded-lg bg-orange-50 px-3 py-2 text-sm text-orange-800 dark:bg-orange-500/10 dark:text-orange-200">
              Employer profiles have no &quot;suspended&quot; status, so the request will be marked as rejected.
            </p>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
