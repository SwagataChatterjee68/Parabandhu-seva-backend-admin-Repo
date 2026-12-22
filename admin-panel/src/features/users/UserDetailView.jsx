"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, BadgeCheck, Ban, ChevronRight, Info, RotateCcw, ShieldCheck, UserRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { StatusBadge, formatStatusLabel } from "@/components/common/StatusBadge";
import { PERMISSIONS } from "@/constants/permissions";
import { MAX_NOTE_LENGTH, roleLabel } from "@/constants/users";
import { useAdminAccess } from "@/features/auth/AdminSessionProvider";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { getUser, setUserStatus, userKeys } from "@/lib/api/users";
import { roleRequestKeys } from "@/lib/api/role-requests";
import { errorMessage, formatDate, formatDateTime, initials } from "./user-filters";
import { roleRequestHref } from "./links";
import { fieldLabel, fieldValue } from "@/features/role-requests/profile-fields";

const STATUS_ACTIONS = {
  SUSPEND: {
    status: "SUSPENDED",
    label: "Suspend account",
    title: "Suspend this account?",
    description:
      "The user is signed out of every device straight away and cannot sign in again until the account is reactivated.",
    confirm: "Suspend account",
    variant: "destructive",
    icon: Ban,
    success: "Account suspended",
    // The backend requires a reason for a suspension (at least 3 characters).
    note: { label: "Reason for suspension (saved in the audit log)", required: true, minLength: 3 },
  },
  REACTIVATE: {
    status: "ACTIVE",
    label: "Reactivate account",
    title: "Reactivate this account?",
    description: "The user can sign in again. Sessions ended by the suspension stay ended, so they must sign in afresh.",
    confirm: "Reactivate account",
    variant: "default",
    icon: RotateCcw,
    success: "Account reactivated",
    note: { label: "Reason (optional, saved in the audit log)" },
  },
};

function Field({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-foreground">{children ?? "—"}</dd>
    </div>
  );
}

function Verified({ value }) {
  return value ? (
    <Badge variant="secondary" className="ml-1.5 gap-1 bg-brand-green-soft text-brand-green">
      <BadgeCheck className="size-3" aria-hidden="true" />
      Verified
    </Badge>
  ) : (
    <Badge variant="secondary" className="ml-1.5 text-muted-foreground">Not verified</Badge>
  );
}

/** Why no status buttons are shown (the backend refuses these changes too). */
function ProtectedNotice({ account }) {
  if (!account.isSelf && !account.isAdmin) return null;
  return (
    <p className="flex items-start gap-2 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800 dark:bg-sky-500/10 dark:text-sky-200">
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      {account.isSelf
        ? "This is your own account. You cannot suspend or reactivate yourself."
        : "This is an admin account. Admin accounts cannot be suspended from user management."}
    </p>
  );
}

function RolesCard({ roles, userId, canReview }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Roles</CardTitle>
        <CardDescription>Every role this user holds or has requested, with its current status.</CardDescription>
      </CardHeader>
      <CardContent>
        {roles.length === 0 ? (
          <EmptyState icon={UserRound} title="No roles" description="This user has no roles yet." className="py-6" />
        ) : (
          <ul aria-label="User roles" className="divide-y divide-border">
            {roles.map((role) => (
              <li key={role.roleKey} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{role.displayName ?? roleLabel(role.roleKey)}</p>
                  <p className="text-xs text-muted-foreground">
                    {role.approvalRequired ? "Needs admin approval" : "No approval needed"}
                    {role.requestedAt ? ` · since ${formatDate(role.requestedAt)}` : ""}
                  </p>
                  {role.profile && (
                    <div role="group" aria-label={`${roleLabel(role.roleKey)} details`} className="mt-1.5">
                      <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                        {Object.entries(role.profile).map(([name, value]) => (
                          <div key={name} className="min-w-0">
                            <dt className="inline text-muted-foreground">{fieldLabel(name)}: </dt>
                            <dd className="inline break-words text-foreground">{fieldValue(name, value) ?? "—"}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={role.status} />
                  {role.approvalRequired && canReview && (
                    <Button asChild variant="ghost" size="sm">
                      <Link href={roleRequestHref(userId, role.roleKey)} aria-label={`Review ${roleLabel(role.roleKey)} request`}>
                        Review
                        <ChevronRight data-icon="inline-end" aria-hidden="true" />
                      </Link>
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * One user's profile, roles and account status, with suspend / reactivate
 * controls for admins holding users.manage. Data: GET /api/admin/users/:publicId.
 * @param {{ publicId: string }} props
 */
export function UserDetailView({ publicId }) {
  const access = useAdminAccess();
  const queryClient = useQueryClient();
  const [pendingAction, setPendingAction] = useState(null);

  const detail = useQuery({
    queryKey: userKeys.detail(publicId),
    queryFn: ({ signal }) => getUser(publicId, signal),
  });

  const mutation = useMutation({
    mutationFn: ({ status, reason }) => setUserStatus(publicId, { status, ...(reason ? { reason } : {}) }),
    onSuccess: (result, { action }) => {
      const revoked = result.sessionsRevoked;
      toast.success(STATUS_ACTIONS[action].success, {
        description: revoked > 0 ? `${revoked} active session${revoked === 1 ? "" : "s"} signed out.` : undefined,
      });
      setPendingAction(null);
    },
    onError: (error) => {
      toast.error("Could not change the account status", { description: errorMessage(error) });
      // The account may have changed meanwhile (e.g. another admin acted): reload it.
      if (error?.status === 409 || error?.status === 403) setPendingAction(null);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: userKeys.detail(publicId) });
      queryClient.invalidateQueries({ queryKey: userKeys.lists() });
      queryClient.invalidateQueries({ queryKey: roleRequestKeys.all });
    },
  });

  const back = (
    <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
      <Link href="/dashboard/users">
        <ArrowLeft data-icon="inline-start" aria-hidden="true" />
        Back to users
      </Link>
    </Button>
  );

  if (detail.isPending) {
    return (
      <div className="flex flex-col gap-6">
        {back}
        <LoadingSkeleton variant="cards" count={3} className="xl:grid-cols-3" />
        <LoadingSkeleton variant="table" count={3} />
      </div>
    );
  }

  if (detail.isError) {
    const notFound = detail.error?.code === "USER_NOT_FOUND";
    return (
      <div className="flex flex-col gap-6">
        {back}
        <Card>
          <CardContent>
            <ErrorState
              title={notFound ? "User not found" : "Could not load this user"}
              error={notFound ? { message: "The user may have been removed, or the link is wrong." } : detail.error}
              onRetry={notFound ? undefined : () => detail.refetch()}
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const { user, profile, roles, account } = detail.data;
  const canManage = hasAnyPermission(access, [PERMISSIONS.USERS_MANAGE]);
  const canReview = hasAnyPermission(access, [PERMISSIONS.ROLES_REVIEW]);
  const actions = canManage ? account.allowedActions : [];
  const dialog = pendingAction ? STATUS_ACTIONS[pendingAction] : null;

  return (
    <div className="flex flex-col gap-6">
      {back}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden="true"
            className="flex size-14 shrink-0 items-center justify-center rounded-full bg-brand-green-soft text-lg font-semibold text-brand-green"
          >
            {initials(user.fullName)}
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-foreground">{user.fullName}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <StatusBadge status={user.status} label={`Account ${formatStatusLabel(user.status).toLowerCase()}`} />
              {account.isAdmin && (
                <Badge className="gap-1 bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300">
                  <ShieldCheck className="size-3" aria-hidden="true" />
                  Admin
                </Badge>
              )}
              {account.isSelf && <Badge variant="secondary">You</Badge>}
            </div>
          </div>
        </div>
        {actions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {actions.map((action) => {
              const config = STATUS_ACTIONS[action];
              if (!config) return null;
              const Icon = config.icon;
              return (
                <Button key={action} variant={config.variant === "destructive" ? "destructive" : "default"} onClick={() => setPendingAction(action)}>
                  <Icon data-icon="inline-start" aria-hidden="true" />
                  {config.label}
                </Button>
              );
            })}
          </div>
        )}
      </div>

      <ProtectedNotice account={account} />

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Email">
                {user.email ? (
                  <>
                    {user.email}
                    <Verified value={user.emailVerified} />
                  </>
                ) : (
                  "No email"
                )}
              </Field>
              <Field label="Phone">
                <span className="tabular-nums">{user.phone}</span>
                <Verified value={user.phoneVerified} />
              </Field>
              <Field label="Gender">{profile.gender ? formatStatusLabel(profile.gender) : null}</Field>
              <Field label="Date of birth">{profile.dateOfBirth ? formatDate(profile.dateOfBirth) : null}</Field>
              <Field label="Preferred language">{profile.preferredLanguage}</Field>
              <Field label="User ID">
                <span className="font-mono text-xs break-all">{user.id}</span>
              </Field>
              <div className="sm:col-span-2">
                <Field label="Bio">{profile.bio ? <span className="whitespace-pre-line">{profile.bio}</span> : null}</Field>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Account</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Field label="Status">
                <StatusBadge status={user.status} />
              </Field>
              <Field label="Registered">
                <time dateTime={user.createdAt}>{formatDateTime(user.createdAt)}</time>
              </Field>
              <Field label="Last login">
                {user.lastLoginAt ? <time dateTime={user.lastLoginAt}>{formatDateTime(user.lastLoginAt)}</time> : "Never"}
              </Field>
              <Field label="Signed-in sessions">
                <span className="tabular-nums">
                  {account.activeSessions.app} app
                  {account.isAdmin ? ` · ${account.activeSessions.admin} admin panel` : ""}
                </span>
              </Field>
            </dl>
          </CardContent>
        </Card>
      </div>

      <RolesCard roles={roles} userId={user.id} canReview={canReview} />

      {dialog && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setPendingAction(null)}
          title={dialog.title}
          description={
            <>
              <span className="font-medium text-foreground">{user.fullName}</span> — {dialog.description}
            </>
          }
          confirmLabel={dialog.confirm}
          variant={dialog.variant}
          pending={mutation.isPending}
          note={{ ...dialog.note, maxLength: MAX_NOTE_LENGTH }}
          onConfirm={(reason) => mutation.mutate({ action: pendingAction, status: dialog.status, reason })}
        />
      )}
    </div>
  );
}
