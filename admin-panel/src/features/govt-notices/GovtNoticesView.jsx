"use client";

import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bell, ExternalLink, FilterX, Landmark, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { NativeSelect } from "@/components/common/NativeSelect";
import { PageHeader } from "@/components/common/PageHeader";
import { Pagination } from "@/components/common/Pagination";
import { SearchInput } from "@/components/common/SearchInput";
import { StatusBadge } from "@/components/common/StatusBadge";
import { NOTICE_SCOPES, NOTICE_SCOPE_LABELS, NOTICE_STATUS_TABS, NOTICE_TYPE_LABELS, NOTICE_TYPES } from "@/constants/jobs";
import { deleteGovtNotice, govtNoticeKeys, listGovtNotices, notifyGovtNotice, setGovtNoticeStatus } from "@/lib/api/jobs";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { cn } from "@/lib/utils";
import { formatDate } from "@/features/jobs/job-filters";
import { GovtNoticeFormDialog } from "./GovtNoticeFormDialog";
import { showPushResult } from "./push-result";

const STATUSES = ["DRAFT", "PUBLISHED", "ARCHIVED"];
const SCOPE_OPTIONS = [{ value: "", label: "Central & state" }, ...NOTICE_SCOPES];
const TYPE_OPTIONS = [{ value: "", label: "All notice types" }, ...NOTICE_TYPES];

/** Status actions per status: PATCH /admin/govt-notices/:publicId/status */
const STATUS_ACTIONS = {
  DRAFT: [{ to: "PUBLISHED", label: "Publish" }],
  PUBLISHED: [
    { to: "ARCHIVED", label: "Archive" },
    { to: "DRAFT", label: "Unpublish" },
  ],
  ARCHIVED: [{ to: "PUBLISHED", label: "Publish again" }],
};
const STATUS_DONE = { PUBLISHED: "Notice published.", ARCHIVED: "Notice archived.", DRAFT: "Notice moved back to draft." };

function readFilters(sp) {
  const pick = (key, allowed) => (allowed.includes(sp.get(key) || "") ? sp.get(key) : "");
  const page = Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(sp.get("pageSize") || "20", 10) || 20));
  return {
    q: sp.get("q") || "",
    status: pick("status", STATUSES),
    scope: pick("scope", ["CENTRAL", "STATE"]),
    type: pick("type", NOTICE_TYPES.map((t) => t.value)),
    page,
    pageSize,
  };
}

function toQuery(f) {
  const q = { page: f.page, pageSize: f.pageSize };
  for (const key of ["q", "status", "scope", "type"]) if (f[key]) q[key] = f[key];
  return q;
}

const scopeText = (n) => (n.scope === "STATE" ? n.stateName || "State" : NOTICE_SCOPE_LABELS.CENTRAL);

export function GovtNoticesView() {
  const queryClient = useQueryClient();
  const { searchParams, update } = useUrlState();
  const filters = readFilters(searchParams);
  const apiQuery = toQuery(filters);
  const hasFilters = Boolean(filters.q || filters.scope || filters.type);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [notifyTarget, setNotifyTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const listQuery = useQuery({
    queryKey: govtNoticeKeys.list(apiQuery),
    queryFn: ({ signal }) => listGovtNotices(apiQuery, signal),
    placeholderData: keepPreviousData,
  });

  const statusMutation = useMutation({
    mutationFn: ({ notice, to }) => setGovtNoticeStatus(notice.publicId, to),
    onSuccess: async (data, { to }) => {
      await queryClient.invalidateQueries({ queryKey: govtNoticeKeys.all });
      toast.success(STATUS_DONE[to]);
      showPushResult(data?.push);
      setStatusTarget(null);
    },
    onError: (e) => toast.error(e?.message || "Could not change the notice status."),
  });

  const notifyMutation = useMutation({
    mutationFn: (notice) => notifyGovtNotice(notice.publicId),
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: govtNoticeKeys.all });
      showPushResult(data?.push);
      setNotifyTarget(null);
    },
    onError: (e) => toast.error(e?.message || "Could not send the notification."),
  });

  const deleteMutation = useMutation({
    mutationFn: (notice) => deleteGovtNotice(notice.publicId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: govtNoticeKeys.all });
      toast.success("Notice deleted.");
      setDeleteTarget(null);
    },
    onError: (e) => toast.error(e?.message || "Could not delete the notice."),
  });

  const items = listQuery.data?.items ?? [];
  const statusCounts = listQuery.data?.statusCounts ?? null;
  const pagination = listQuery.data?.pagination ?? { page: filters.page, pageSize: filters.pageSize, total: 0 };
  const countFor = (value) => (statusCounts ? (value ? statusCounts[value] ?? 0 : Object.values(statusCounts).reduce((a, b) => a + b, 0)) : null);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const actions = (n) => (
    <>
      <Button variant="outline" size="sm" aria-label={`Edit ${n.title}`} onClick={() => { setEditing(n); setFormOpen(true); }}>
        <Pencil className="mr-1 size-3.5" aria-hidden="true" />
        Edit
      </Button>
      {(STATUS_ACTIONS[n.status] ?? []).map((a) => (
        <Button
          key={a.to}
          size="sm"
          variant={a.to === "PUBLISHED" ? "default" : "outline"}
          aria-label={`${a.label} ${n.title}`}
          onClick={() => setStatusTarget({ notice: n, ...a })}
        >
          {a.label}
        </Button>
      ))}
      {n.status === "PUBLISHED" && !n.notifiedAt && (
        <Button variant="outline" size="sm" aria-label={`Send notification for ${n.title}`} onClick={() => setNotifyTarget(n)}>
          <Bell className="mr-1 size-3.5" aria-hidden="true" />
          Send notification
        </Button>
      )}
      <Button variant="ghost" size="sm" aria-label={`Delete ${n.title}`} onClick={() => setDeleteTarget(n)}>
        <Trash2 className="size-3.5" aria-hidden="true" />
      </Button>
    </>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Govt Jobs & Exams"
        description="Government job notifications, admit cards, results, exam dates and syllabus shown in the app's Local Jobs section."
        actions={
          <Button onClick={openCreate}>
            <Plus className="mr-1.5 size-4" aria-hidden="true" />
            New notice
          </Button>
        }
      />

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div role="tablist" aria-label="Notice status" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
            {NOTICE_STATUS_TABS.map((tab) => {
              const selected = filters.status === tab.value;
              const count = countFor(tab.value);
              return (
                <button
                  key={tab.value || "all"}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => update({ status: tab.value })}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                    selected ? "bg-brand-green text-white shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  {tab.label}
                  {count !== null && <span className={cn("rounded-full px-1.5 text-xs tabular-nums", selected ? "bg-white/20" : "bg-muted text-foreground")}>{count}</span>}
                </button>
              );
            })}
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
            <SearchInput value={filters.q} onSearch={(v) => update({ q: v })} placeholder="Title, organization or state…" label="Search notices" className="lg:w-72" />
            <NativeSelect label="Government" hideLabel value={filters.scope} onChange={(v) => update({ scope: v })} options={SCOPE_OPTIONS} className="lg:w-44" />
            <NativeSelect label="Notice type" hideLabel value={filters.type} onChange={(v) => update({ type: v })} options={TYPE_OPTIONS} className="lg:w-44" />
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={() => update({ q: "", scope: "", type: "" })}>
                <FilterX className="mr-1.5 size-4" aria-hidden="true" />
                Clear filters
              </Button>
            )}
          </div>

          {listQuery.isLoading ? (
            <LoadingSkeleton rows={5} />
          ) : listQuery.isError ? (
            <ErrorState title="Could not load notices" error={listQuery.error} onRetry={listQuery.refetch} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Landmark}
              title={hasFilters || filters.status ? "No matching notices" : "No notices yet"}
              description={
                hasFilters || filters.status
                  ? "Try another status tab or clear your filters."
                  : "Add the first government job notice. Until then the app shows “No notices right now”."
              }
              action={!hasFilters && !filters.status ? <Button onClick={openCreate}>New notice</Button> : undefined}
            />
          ) : (
            <>
              <ul aria-label="Government job notices" className="divide-y divide-border">
                {items.map((n) => (
                  <li key={n.publicId} className="flex flex-col gap-3 py-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-foreground">{n.title}</p>
                        <StatusBadge status={n.status} />
                        {n.notifiedAt && <Badge variant="outline">Users notified</Badge>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span>{n.organization}</span>
                        <Badge variant="outline">{scopeText(n)}</Badge>
                        <Badge variant="secondary">{NOTICE_TYPE_LABELS[n.noticeType] ?? n.noticeType}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {[
                          n.lastDate && `Last date ${formatDate(n.lastDate)}`,
                          n.examDate && `Exam ${formatDate(n.examDate)}`,
                          n.vacancies && `${n.vacancies} vacancies`,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "No dates given"}
                      </p>
                      {(n.officialUrl || n.attachmentUrl) && (
                        <p className="flex flex-wrap gap-x-3">
                          {[
                            [n.officialUrl, "Official link"],
                            [n.attachmentUrl, "PDF / photo"],
                          ].map(
                            ([href, text]) =>
                              href && (
                                <a key={text} href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-brand-green hover:underline">
                                  {text} <ExternalLink className="size-3" aria-hidden="true" />
                                </a>
                              )
                          )}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-1.5">{actions(n)}</div>
                  </li>
                ))}
              </ul>
              <Pagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                onPageChange={(p) => update({ page: p }, { resetPage: false })}
                onPageSizeChange={(s) => update({ pageSize: s, page: 1 })}
              />
            </>
          )}
        </CardContent>
      </Card>

      <GovtNoticeFormDialog open={formOpen} onOpenChange={setFormOpen} notice={editing} />

      <ConfirmDialog
        open={Boolean(statusTarget)}
        onOpenChange={(open) => (!open ? setStatusTarget(null) : undefined)}
        title={statusTarget ? `${statusTarget.label}: "${statusTarget.notice.title}"?` : ""}
        description={
          statusTarget?.to === "PUBLISHED"
            ? statusTarget.notice.notifiedAt
              ? "The notice will be visible in the app. Users were already notified, so no new notification is sent."
              : "The notice will be visible in the app and a notification goes to all app users. A sent notification cannot be taken back."
            : "The notice will no longer be visible in the app."
        }
        confirmLabel={statusTarget?.label ?? "Confirm"}
        pending={statusMutation.isPending}
        onConfirm={() => statusMutation.mutate(statusTarget)}
      />
      <ConfirmDialog
        open={Boolean(notifyTarget)}
        onOpenChange={(open) => (!open ? setNotifyTarget(null) : undefined)}
        title={notifyTarget ? `Notify all app users about "${notifyTarget.title}"?` : ""}
        description="A notification goes to every device that has notifications on. It cannot be taken back."
        confirmLabel="Send notification"
        pending={notifyMutation.isPending}
        onConfirm={() => notifyMutation.mutate(notifyTarget)}
      />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => (!open ? setDeleteTarget(null) : undefined)}
        title={deleteTarget ? `Delete "${deleteTarget.title}"?` : ""}
        description="This removes the notice permanently. To only hide it from the app, archive it instead."
        confirmLabel="Delete notice"
        variant="destructive"
        pending={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate(deleteTarget)}
      />
    </div>
  );
}
