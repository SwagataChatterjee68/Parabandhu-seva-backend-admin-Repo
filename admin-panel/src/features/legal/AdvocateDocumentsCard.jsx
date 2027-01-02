"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { StatusBadge } from "@/components/common/StatusBadge";
import { MAX_NOTE_LENGTH } from "@/constants/users";
import { errorMessage, formatDateTime } from "@/features/users/user-filters";
import { decideAdvocateDocument, downloadAdvocateDocument, legalKeys } from "@/lib/api/legal";
import { DOCUMENT_LABELS } from "./legal-text";

const EXTENSIONS = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

/** Saves the file to the admin's computer. It is never opened inside the panel. */
function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const fileSize = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/**
 * Verification documents of one advocate.
 * @param {{ publicId: string, documentTypes: any[], documents: any[], advocateApproved: boolean }} props
 */
export function AdvocateDocumentsCard({ publicId, documentTypes, documents, advocateApproved }) {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState(null); // { document, decision }

  const download = useMutation({
    mutationFn: (document) => downloadAdvocateDocument(document.publicId),
    onSuccess: (blob, document) => saveFile(blob, `${document.documentType.toLowerCase().replaceAll("_", "-")}.${EXTENSIONS[document.mimeType] ?? "bin"}`),
    onError: (error) => toast.error("Could not download the document", { description: errorMessage(error) }),
  });
  const decide = useMutation({
    mutationFn: (note) => decideAdvocateDocument(target.document.publicId, { decision: target.decision, ...(note ? { note } : {}) }),
    onSuccess: () => {
      toast.success(target.decision === "APPROVE" ? "Document approved" : "Document rejected");
      setTarget(null);
    },
    onError: (error) => {
      toast.error("Could not save the decision", { description: errorMessage(error) });
      if (error?.status === 404 || error?.status === 409) setTarget(null); // replaced or changed meanwhile
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: legalKeys.advocate(publicId) }),
  });

  // Types that are switched off now can still have an older document.
  const known = new Set(documentTypes.map((t) => t.documentType));
  const types = [...documentTypes, ...documents.filter((d) => !known.has(d.documentType)).map((d) => ({ documentType: d.documentType, label: DOCUMENT_LABELS[d.documentType] ?? d.documentType, required: false }))];
  const reject = target?.decision === "REJECT";

  return (
    <Card>
      <CardHeader>
        <CardTitle>Verification documents</CardTitle>
        <CardDescription>Stored encrypted. Every download is written to the audit log: delete the file from your computer after checking it.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul aria-label="Verification documents" className="divide-y divide-border">
          {types.map(({ documentType, label, required }) => {
            const document = documents.find((d) => d.documentType === documentType);
            return (
              <li key={documentType} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium text-foreground">
                    {label} <span className="text-xs font-normal text-muted-foreground">{required ? "Required" : "Optional"}</span>
                  </p>
                  {document ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <StatusBadge status={document.status} />
                        <span>
                          {fileSize(document.sizeBytes)} · Sent {formatDateTime(document.uploadedAt)}
                        </span>
                      </div>
                      {document.reviewNote && <p className="text-sm text-muted-foreground">Note: {document.reviewNote}</p>}
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">Not sent yet</p>
                  )}
                </div>
                {document && (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" aria-label={`Download ${label}`} disabled={download.isPending} onClick={() => download.mutate(document)}>
                      {download.isPending && download.variables?.publicId === document.publicId ? <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden="true" /> : <Download data-icon="inline-start" aria-hidden="true" />}
                      Download
                    </Button>
                    {document.status !== "APPROVED" && (
                      <Button size="sm" aria-label={`Approve ${label}`} onClick={() => setTarget({ document, label, decision: "APPROVE" })}>
                        Approve
                      </Button>
                    )}
                    {/* The approval of the advocate is based on this document: suspend first. */}
                    {document.status !== "REJECTED" && !(advocateApproved && document.status === "APPROVED") && (
                      <Button variant="destructive" size="sm" aria-label={`Reject ${label}`} onClick={() => setTarget({ document, label, decision: "REJECT" })}>
                        Reject
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>

      {target && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setTarget(null)}
          title={reject ? "Reject this document?" : "Approve this document?"}
          description={`${target.label}. ${reject ? "The advocate reads the reason and can send a new file." : "Only after you have opened and checked the file."}`}
          confirmLabel={reject ? "Reject document" : "Approve document"}
          variant={reject ? "destructive" : "default"}
          pending={decide.isPending}
          note={{ label: reject ? "Reason for the advocate" : "Note (optional)", required: reject, maxLength: MAX_NOTE_LENGTH }}
          onConfirm={(note) => decide.mutate(note)}
        />
      )}
    </Card>
  );
}
