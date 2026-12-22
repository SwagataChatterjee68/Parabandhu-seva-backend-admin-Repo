"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { APPLICATION_STATUS_LABELS } from "@/constants/jobs";
import { jobKeys, listJobApplications } from "@/lib/api/jobs";
import { formatDate } from "./job-filters";

const PAGE_SIZE = 10;

const STATUS_VARIANT = { SELECTED: "default", REJECTED: "outline", WITHDRAWN: "outline" };

/** Applicants of one job (read only). App posters manage the status from the app. */
export function JobApplicationsCard({ publicId, applicationCount }) {
  const [page, setPage] = useState(1);
  const params = { page, pageSize: PAGE_SIZE };
  const query = useQuery({
    queryKey: jobKeys.applications(publicId, params),
    queryFn: ({ signal }) => listJobApplications(publicId, params, signal),
    enabled: applicationCount > 0,
  });

  const items = query.data?.items ?? [];
  const total = query.data?.pagination?.total ?? applicationCount;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Applicants ({applicationCount})</CardTitle>
        <CardDescription>People who applied from the app. The person who posted the job updates their status in the app.</CardDescription>
        {applicationCount > 0 && (
          <Link href={`/dashboard/job-applications?job=${encodeURIComponent(publicId)}`} className="text-sm font-medium text-brand-green hover:underline">
            View in Job Applications
          </Link>
        )}
      </CardHeader>
      <CardContent>
        {applicationCount === 0 ? (
          <p className="text-sm text-muted-foreground">No applications yet.</p>
        ) : query.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : query.isError ? (
          <ErrorState title="Could not load applicants" error={query.error} onRetry={query.refetch} />
        ) : (
          <>
            <ul aria-label="Applicants" className="divide-y divide-border">
              {items.map((a) => (
                <li key={a.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{a.applicant?.fullName ?? "—"}</p>
                    <p className="text-xs text-muted-foreground">
                      {[a.applicant?.phone, a.applicant?.email].filter(Boolean).join(" · ") || "No contact details"}
                      {" · "}Applied {formatDate(a.appliedAt)}
                    </p>
                    {a.coverLetter && <p className="mt-1 text-sm whitespace-pre-wrap text-foreground">{a.coverLetter}</p>}
                    {a.resumeUrl && (
                      <a href={a.resumeUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-brand-green hover:underline">
                        Resume link
                      </a>
                    )}
                  </div>
                  <Badge variant={STATUS_VARIANT[a.status] ?? "secondary"} className="shrink-0">
                    {APPLICATION_STATUS_LABELS[a.status] ?? a.status}
                  </Badge>
                </li>
              ))}
            </ul>
            {pages > 1 && (
              <div className="mt-3 flex items-center justify-between text-sm text-muted-foreground">
                <span>
                  Page {page} of {pages}
                </span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    Previous
                  </Button>
                  <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
