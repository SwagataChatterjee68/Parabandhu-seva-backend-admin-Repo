"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, XCircle } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { errorMessage, formatDateTime } from "@/features/users/user-filters";
import { decideProviderDocument, getProviderDocumentLink, listProviderDocuments, roleRequestKeys } from "@/lib/api/role-requests";

const TYPE_LABELS = { ID_FRONT: "ID (front)", ID_BACK: "ID (back)", SELFIE: "Photo of the provider", CERTIFICATE: "Certificate" };
const typeLabel = (type) => TYPE_LABELS[type] ?? type;

/**
 * ID and certificate photos a service provider uploaded. The files are private: each one
 * opens through a one-minute link, and every opening is written to the audit log.
 * @param {{ userPublicId: string }} props
 */
export function ProviderDocumentsCard({ userPublicId }) {
  const queryClient = useQueryClient();
  const [review, setReview] = useState(null); // { document, decision }
  const queryKey = roleRequestKeys.documents(userPublicId);
  const documents = useQuery({ queryKey, queryFn: ({ signal }) => listProviderDocuments(userPublicId, signal) });

  const open = useMutation({
    // The tab is opened in the click itself; browsers block one opened after a request.
    mutationFn: async ({ id, tab }) => {
      try {
        const { url } = await getProviderDocumentLink(id);
        if (tab) tab.location.replace(url);
      } catch (error) {
        tab?.close();
        throw error;
      }
    },
    onError: (error) => toast.error("Could not open the document", { description: errorMessage(error) }),
  });
  const openDocument = (id) => {
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      toast.error("The browser blocked the new tab", { description: "Allow pop-ups for the admin panel and try again." });
      return;
    }
    tab.opener = null;
    open.mutate({ id, tab });
  };

  const decide = useMutation({
    mutationFn: ({ id, decision, note }) => decideProviderDocument(id, { decision, ...(note ? { note } : {}) }),
    onSuccess: (_data, { decision }) => {
      toast.success(decision === "APPROVE" ? "Document approved" : "Document rejected");
      setReview(null);
    },
    onError: (error) => {
      toast.error("Could not save the decision", { description: errorMessage(error) });
      if (error?.status === 404) setReview(null); // replaced meanwhile: show the new one
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const items = documents.data?.items ?? [];
  const approving = review?.decision === "APPROVE";

  return (
    <Card>
      <CardHeader>
        <CardTitle>ID and documents</CardTitle>
        <CardDescription>Private photos sent by the provider. Opening one is recorded in the audit log. Approving a document does not approve the provider.</CardDescription>
      </CardHeader>
      <CardContent>
        {documents.isPending ? (
          <LoadingSkeleton count={2} />
        ) : documents.isError ? (
          <ErrorState title="Could not load the documents" error={documents.error} onRetry={() => documents.refetch()} />
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No documents uploaded yet.</p>
        ) : (
          <ul className="divide-y divide-border" aria-label="Documents">
            {items.map((d) => (
              <li key={d.id} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                    {typeLabel(d.documentType)}
                    <StatusBadge status={d.status} />
                  </p>
                  <p className="text-xs text-muted-foreground">Uploaded {formatDateTime(d.uploadedAt)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" disabled={open.isPending} onClick={() => openDocument(d.id)} aria-label={`Open ${typeLabel(d.documentType)}`}>
                    <ExternalLink data-icon="inline-start" aria-hidden="true" />
                    Open
                  </Button>
                  {d.status !== "APPROVED" && (
                    <Button size="sm" onClick={() => setReview({ document: d, decision: "APPROVE" })} aria-label={`Approve ${typeLabel(d.documentType)}`}>
                      <CheckCircle2 data-icon="inline-start" aria-hidden="true" />
                      Approve
                    </Button>
                  )}
                  {d.status !== "REJECTED" && (
                    <Button variant="destructive" size="sm" onClick={() => setReview({ document: d, decision: "REJECT" })} aria-label={`Reject ${typeLabel(d.documentType)}`}>
                      <XCircle data-icon="inline-start" aria-hidden="true" />
                      Reject
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      {review && (
        <ConfirmDialog
          open
          onOpenChange={(next) => !next && setReview(null)}
          title={`${approving ? "Approve" : "Reject"} ${typeLabel(review.document.documentType)}?`}
          description={approving ? "The provider is told that the document was approved." : "The provider is asked to upload it again and sees your reason."}
          confirmLabel={approving ? "Approve document" : "Reject document"}
          variant={approving ? "default" : "destructive"}
          pending={decide.isPending}
          note={approving ? undefined : { label: "Reason for the provider", maxLength: 300, required: true }}
          onConfirm={(note) => decide.mutate({ id: review.document.id, decision: review.decision, note })}
        />
      )}
    </Card>
  );
}
