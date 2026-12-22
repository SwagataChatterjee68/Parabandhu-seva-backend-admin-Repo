"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Pencil, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { PageHeader } from "@/components/common/PageHeader";
import { StatusBadge } from "@/components/common/StatusBadge";
import { JOB_STATUS_ACTIONS, JOB_TYPE_LABELS, WORKPLACE_LABELS } from "@/constants/jobs";
import { getJob, jobKeys } from "@/lib/api/jobs";
import { JobApplicationsCard } from "./JobApplicationsCard";
import { JobFormDialog } from "./JobFormDialog";
import { JobStatusDialogs } from "./JobStatusDialogs";
import { formatDate, formatSalary, isPastDate } from "./job-filters";

function Field({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words text-foreground">{children ?? "—"}</dd>
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/dashboard/jobs" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-4" aria-hidden="true" />
      Back to Local Jobs
    </Link>
  );
}

export function JobDetailView({ publicId }) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [statusTarget, setStatusTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const detailQuery = useQuery({
    queryKey: jobKeys.detail(publicId),
    queryFn: ({ signal }) => getJob(publicId, signal),
  });

  if (detailQuery.isLoading) return <LoadingSkeleton rows={6} />;
  if (detailQuery.isError) {
    return (
      <div className="space-y-4">
        <BackLink />
        <ErrorState title="Could not load job" error={detailQuery.error} onRetry={detailQuery.refetch} />
      </div>
    );
  }

  const job = detailQuery.data?.job;
  if (!job) return null;

  const actions = JOB_STATUS_ACTIONS[job.status] ?? [];
  const canDelete = job.applicationCount === 0;
  const deadlinePassed = isPastDate(job.applicationDeadline);
  const address = [job.address, job.locality, job.city, job.state, job.pincode].filter(Boolean).join(", ");

  return (
    <div className="space-y-6">
      <BackLink />

      <PageHeader
        title={job.title}
        description={[job.companyName, job.category?.name].filter(Boolean).join(" · ")}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="mr-1.5 size-4" aria-hidden="true" />
              Edit job
            </Button>
            {actions.map((action) => (
              <Button
                key={action.to}
                variant={action.to === "REJECTED" || action.to === "CLOSED" ? "outline" : "default"}
                onClick={() => setStatusTarget({ job, to: action.to })}
              >
                {action.label}
              </Button>
            ))}
            <Button
              variant="destructive"
              disabled={!canDelete}
              title={canDelete ? undefined : "Jobs with applications cannot be deleted. Close the job instead."}
              onClick={() => setDeleteTarget(job)}
            >
              <Trash2 className="mr-1.5 size-4" aria-hidden="true" />
              Delete
            </Button>
          </div>
        }
      />

      {job.status === "REJECTED" && job.rejectionReason && (
        <p role="note" className="rounded-xl border border-red-300/60 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-400/30 dark:bg-red-500/10 dark:text-red-200">
          <span className="font-medium">Rejected:</span> {job.rejectionReason}
        </p>
      )}
      {job.postedBy && job.status === "PENDING_APPROVAL" && (
        <p role="note" className="rounded-xl border border-sky-300/60 bg-sky-50 px-4 py-3 text-sm text-sky-900 dark:border-sky-400/30 dark:bg-sky-500/10 dark:text-sky-200">
          This job was posted from the app and is waiting for your review. Approve &amp; publish it, or reject it with a reason. The poster is
          notified either way.
        </p>
      )}
      {deadlinePassed && (job.status === "PUBLISHED" || job.status === "DRAFT") && (
        <p role="note" className="flex items-center gap-2 rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
          The application deadline ({formatDate(job.applicationDeadline)}) has passed. Close the job, or edit the deadline to keep it open.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Job information</CardTitle>
            <CardDescription>What job seekers see in the app.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={job.status} />
              {job.source === "USER" ? (
                <Badge variant="secondary">Posted from app</Badge>
              ) : job.source === "EMPLOYER" ? (
                <Badge variant="secondary">Posted by employer</Badge>
              ) : (
                <Badge variant="outline">Posted by admin</Badge>
              )}
              {job.category && !job.category.isActive && <Badge variant="outline">Category inactive</Badge>}
            </div>

            <dl className="grid gap-4 sm:grid-cols-3">
              <Field label="Category">{job.category?.name}</Field>
              <Field label="Job type">{JOB_TYPE_LABELS[job.jobType] ?? job.jobType}</Field>
              <Field label="Workplace">{WORKPLACE_LABELS[job.workplaceType] ?? job.workplaceType}</Field>
              <Field label="Salary">{formatSalary(job)}</Field>
              <Field label="Vacancies">{job.vacancies}</Field>
              <Field label="Experience">
                {job.minExperienceYears ? `${job.minExperienceYears}+ ${job.minExperienceYears === 1 ? "year" : "years"}` : "Freshers welcome"}
              </Field>
              <Field label="Apply by">{job.applicationDeadline ? formatDate(job.applicationDeadline) : "No deadline"}</Field>
              <Field label="Applicants">{job.applicationCount}</Field>
              <Field label="Published">{formatDate(job.publishedAt)}</Field>
            </dl>

            <div>
              <p className="text-xs font-medium text-muted-foreground">Description</p>
              <p className="mt-1 text-sm whitespace-pre-wrap text-foreground">{job.description}</p>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6 lg:order-last lg:col-span-2">
          <JobApplicationsCard publicId={job.publicId} applicationCount={job.applicationCount} />
        </div>

        <div className="space-y-6 lg:col-start-3 lg:row-start-1 lg:row-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Employer & contact</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3">
                <Field label="Company">{job.companyName}</Field>
                {job.employer && (
                  <Field label="Employer account">
                    {job.employer.userName ?? "—"}
                    {job.postedBy?.phone && <span className="text-muted-foreground"> · {job.postedBy.phone}</span>}
                    {job.employer.verificationStatus && (
                      <span className="ml-2 align-middle">
                        <StatusBadge status={job.employer.verificationStatus} />
                      </span>
                    )}
                  </Field>
                )}
                {job.postedBy && !job.employer && (
                  <Field label="Posted from app by">
                    {job.postedBy.fullName}
                    {job.postedBy.phone && <span className="text-muted-foreground"> · {job.postedBy.phone}</span>}
                  </Field>
                )}
                <Field label="Contact person">{job.contactName}</Field>
                <Field label="Phone">{job.contactPhone ? <a className="hover:underline" href={`tel:${job.contactPhone}`}>{job.contactPhone}</a> : null}</Field>
                <Field label="Email">{job.contactEmail ? <a className="hover:underline" href={`mailto:${job.contactEmail}`}>{job.contactEmail}</a> : null}</Field>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Location</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-foreground">{address || "—"}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Record</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3">
                <Field label="Created">{formatDate(job.createdAt)}</Field>
                {job.createdBy && <Field label="Created by">{job.createdBy}</Field>}
                <Field label="Last updated">{formatDate(job.updatedAt)}</Field>
                <Field label="Job ID">
                  <span className="font-mono text-xs">{job.publicId}</span>
                </Field>
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>

      <JobFormDialog open={editOpen} onOpenChange={setEditOpen} job={job} />
      <JobStatusDialogs
        statusTarget={statusTarget}
        onStatusClose={setStatusTarget}
        deleteTarget={deleteTarget}
        onDeleteClose={setDeleteTarget}
        onDeleted={() => router.push("/dashboard/jobs")}
      />
    </div>
  );
}
