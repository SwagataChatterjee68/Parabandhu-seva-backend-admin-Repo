import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "./NativeSelect";
import { cn } from "@/lib/utils";

const numberFormatter = new Intl.NumberFormat("en-IN");

/** Total number of pages (at least 1). */
export function pageCount(total, pageSize) {
  return Math.max(1, Math.ceil((Number(total) || 0) / pageSize));
}

/**
 * "Showing 21–40 of 135" footer with previous / next buttons and a page-size picker.
 *
 * @param {object} props
 * @param {number} props.page
 * @param {number} props.pageSize
 * @param {number} props.total
 * @param {(page: number) => void} props.onPageChange
 * @param {(size: number) => void} [props.onPageSizeChange]
 * @param {number[]} [props.pageSizes]
 * @param {string} [props.itemLabel] e.g. "users"
 * @param {boolean} [props.disabled] while a page is loading
 * @param {string} [props.className]
 */
export function Pagination({ page, pageSize, total, onPageChange, onPageSizeChange, pageSizes = [], itemLabel = "results", disabled = false, className }) {
  const pages = pageCount(total, pageSize);
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);

  return (
    <nav aria-label="Pagination" className={cn("flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between", className)}>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {total === 0 ? (
          `No ${itemLabel}`
        ) : (
          <>
            Showing <span className="font-medium text-foreground tabular-nums">{numberFormatter.format(first)}</span>–
            <span className="font-medium text-foreground tabular-nums">{numberFormatter.format(last)}</span> of{" "}
            <span className="font-medium text-foreground tabular-nums">{numberFormatter.format(total)}</span> {itemLabel}
          </>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {onPageSizeChange && pageSizes.length > 0 && (
          <NativeSelect
            label="Rows per page"
            hideLabel
            value={String(pageSize)}
            onChange={(v) => onPageSizeChange(Number(v))}
            options={pageSizes.map((size) => ({ value: String(size), label: `${size} / page` }))}
            className="w-28"
          />
        )}
        <span className="px-1 text-sm text-muted-foreground tabular-nums">
          Page {page} of {pages}
        </span>
        <Button variant="outline" size="icon" aria-label="Previous page" disabled={disabled || page <= 1} onClick={() => onPageChange(page - 1)}>
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Button variant="outline" size="icon" aria-label="Next page" disabled={disabled || page >= pages} onClick={() => onPageChange(page + 1)}>
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
