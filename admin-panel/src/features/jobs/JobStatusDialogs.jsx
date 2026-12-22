"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { deleteJob, jobCategoryKeys, jobKeys, setJobStatus } from "@/lib/api/jobs";

const COPY = {
  PUBLISHED: (job) => ({
    title: job.status === "PENDING_APPROVAL" ? `Approve "${job.title}"?` : job.status === "CLOSED" ? `Reopen "${job.title}"?` : `Publish "${job.title}"?`,
    description: "Job seekers will see this job and can apply. Its category must be active and the deadline must not have passed.",
    confirmLabel: job.status === "PENDING_APPROVAL" ? "Approve & publish" : job.status === "CLOSED" ? "Reopen" : "Publish",
    done: job.status === "PENDING_APPROVAL" ? "Job approved and published." : job.status === "CLOSED" ? "Job reopened." : "Job published.",
    variant: "default",
  }),
  CLOSED: (job) => ({
    title: `Close "${job.title}"?`,
    description: "The job stops taking applications. Existing applications are kept, and you can reopen it later.",
    confirmLabel: "Close job",
    done: "Job closed.",
    variant: "destructive",
  }),
  DRAFT: (job) => ({
    title: `Unpublish "${job.title}"?`,
    description: "The job is hidden from job seekers and moved back to drafts.",
    confirmLabel: "Unpublish",
    done: "Job moved to drafts.",
    variant: "default",
  }),
  REJECTED: (job) => ({
    title: `Reject "${job.title}"?`,
    description: "The employer will see the reason. A rejected job can still be published later.",
    confirmLabel: "Reject job",
    done: "Job rejected.",
    variant: "destructive",
    note: { label: "Reason for rejection", placeholder: "e.g. Company details could not be verified", required: true, minLength: 3, maxLength: 500 },
  }),
};

/**
 * Status-change and delete confirmations for a job.
 *
 * @param {object} props
 * @param {{ job: object, to: string } | null} props.statusTarget
 * @param {(t: null) => void} props.onStatusClose
 * @param {object | null} props.deleteTarget
 * @param {(t: null) => void} props.onDeleteClose
 * @param {() => void} [props.onDeleted]
 */
export function JobStatusDialogs({ statusTarget, onStatusClose, deleteTarget, onDeleteClose, onDeleted }) {
  const queryClient = useQueryClient();
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: jobKeys.all }),
      queryClient.invalidateQueries({ queryKey: jobCategoryKeys.all }),
    ]);

  const copy = statusTarget ? COPY[statusTarget.to]?.(statusTarget.job) : null;

  const statusMutation = useMutation({
    mutationFn: ({ publicId, to, reason }) => setJobStatus(publicId, to, reason),
    onSuccess: async (_data, { done }) => {
      await refresh();
      toast.success(done);
      onStatusClose(null);
    },
    onError: (err) => {
      toast.error(err?.message || "Could not change the job status.");
      onStatusClose(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (publicId) => deleteJob(publicId),
    onSuccess: async () => {
      await refresh();
      toast.success("Job deleted.");
      onDeleteClose(null);
      onDeleted?.();
    },
    onError: (err) => {
      toast.error(
        err?.code === "JOB_HAS_APPLICATIONS"
          ? "This job has applications and cannot be deleted. Close it instead."
          : err?.message || "Could not delete the job."
      );
      onDeleteClose(null);
    },
  });

  return (
    <>
      <ConfirmDialog
        open={Boolean(copy)}
        onOpenChange={(open) => (!open ? onStatusClose(null) : undefined)}
        title={copy?.title ?? ""}
        description={copy?.description}
        confirmLabel={copy?.confirmLabel ?? "Confirm"}
        variant={copy?.variant}
        note={copy?.note}
        pending={statusMutation.isPending}
        onConfirm={(note) =>
          statusMutation.mutate({
            publicId: statusTarget.job.publicId,
            to: statusTarget.to,
            reason: statusTarget.to === "REJECTED" ? note : undefined,
            done: copy.done,
          })
        }
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => (!open ? onDeleteClose(null) : undefined)}
        title={`Delete "${deleteTarget?.title ?? ""}"?`}
        description="This permanently deletes the job. Jobs that already have applications cannot be deleted; close them instead."
        confirmLabel="Delete job"
        variant="destructive"
        pending={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate(deleteTarget.publicId)}
      />
    </>
  );
}
