"use client";

import { useRef } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState } from "@/components/common/ErrorState";
import { LoadingSkeleton } from "@/components/common/LoadingSkeleton";
import { Pagination } from "@/components/common/Pagination";
import { StatusBadge } from "@/components/common/StatusBadge";
import { PAGE_SIZES } from "@/constants/users";
import { cn } from "@/lib/utils";
import { LEGAL_PAGES } from "./legal-text";

/** Small building blocks shared by the Legal Services pages. */

export const TEXTAREA =
  "w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30";

export function Field({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm break-words whitespace-pre-line text-foreground">{children ?? "—"}</dd>
    </div>
  );
}

export function LabelledStatus({ status, labels, tones }) {
  return <StatusBadge status={status} label={labels[status]} tone={tones[status]} />;
}

export function BackLink({ page }) {
  const { href, title } = LEGAL_PAGES[page];
  return (
    <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
      <Link href={href}>
        <ArrowLeft data-icon="inline-start" aria-hidden="true" />
        Back to {title}
      </Link>
    </Button>
  );
}

/** Loading and error states of a page about one thing. Returns null when the data is there. */
export function detailState({ query, page, notFoundCodes, notFoundTitle }) {
  if (query.data) return null;
  const notFound = query.isError && [...notFoundCodes, "VALIDATION_ERROR"].includes(query.error?.code);
  return (
    <div className="space-y-6">
      <BackLink page={page} />
      {query.isError ? (
        <Card>
          <CardContent>
            <ErrorState
              title={notFound ? notFoundTitle : "Could not load this page"}
              error={notFound ? { message: "It does not exist, or the link is wrong." } : query.error}
              onRetry={notFound ? undefined : query.refetch}
            />
          </CardContent>
        </Card>
      ) : (
        <LoadingSkeleton count={5} />
      )}
    </div>
  );
}

/** Tabs that filter one list (WAI-ARIA tabs: the arrow keys move between them). */
export function FilterTabs({ label, tabs, value, onChange, panelId }) {
  const refs = useRef([]);
  const index = Math.max(0, tabs.findIndex((tab) => tab.value === value));
  const onKeyDown = (event) => {
    const last = tabs.length - 1;
    const next = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onChange(tabs[next].value);
  };
  return (
    <div role="tablist" aria-label={label} className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" onKeyDown={onKeyDown}>
      {tabs.map((tab, i) => (
        <button
          key={tab.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          aria-selected={i === index}
          aria-controls={panelId}
          tabIndex={i === index ? 0 : -1}
          onClick={() => onChange(tab.value)}
          className={cn(
            "shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            i === index ? "bg-brand-green text-white shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/**
 * A table on wide screens and cards on phones, from one list of columns. The first column is
 * the title of the card; a column without a header holds the actions.
 *
 * @param {object} props
 * @param {string} props.caption
 * @param {Array<any>} props.items
 * @param {(item: any) => string | number} props.rowKey
 * @param {Array<{ header: string, cell: (item: any) => import("react").ReactNode }>} props.columns
 */
export function DataList({ caption, items, rowKey, columns }) {
  const [title, ...others] = columns;
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[720px] text-left text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase">
              {columns.map((c) => (
                <th key={c.header || "actions"} scope="col" className="px-3 py-2.5 font-medium">
                  {c.header || <span className="sr-only">Actions</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map((item) => (
              <tr key={rowKey(item)} className="align-middle transition-colors hover:bg-muted/40">
                {columns.map((c) => (
                  <td key={c.header || "actions"} className={cn("px-3 py-3", !c.header && "text-right")}>
                    {c.cell(item)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul aria-label={caption} className="grid gap-3 md:hidden">
        {items.map((item) => (
          <li key={rowKey(item)} className="rounded-lg border border-border p-4">
            {title.cell(item)}
            <dl className="mt-3 grid grid-cols-2 gap-3">
              {others.filter((c) => c.header).map((c) => (
                <Field key={c.header} label={c.header}>
                  {c.cell(item)}
                </Field>
              ))}
            </dl>
            <div className="mt-3">{others.filter((c) => !c.header).map((c) => <div key="actions">{c.cell(item)}</div>)}</div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The list footer, wired to the URL (useUrlState). */
export function UrlPagination({ pagination, update, itemLabel, disabled }) {
  return (
    <Pagination
      {...pagination}
      pageSizes={PAGE_SIZES}
      itemLabel={itemLabel}
      disabled={disabled}
      onPageChange={(page) => update({ page }, { resetPage: false })}
      onPageSizeChange={(pageSize) => update({ pageSize, page: 1 })}
    />
  );
}
