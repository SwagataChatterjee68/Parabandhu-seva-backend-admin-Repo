import { cn } from "@/lib/utils";

const TONE_CLASSES = {
  success: "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/30",
  warning: "bg-orange-50 text-orange-700 ring-orange-600/20 dark:bg-orange-500/10 dark:text-orange-300 dark:ring-orange-400/30",
  danger: "bg-red-50 text-red-700 ring-red-600/20 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-400/30",
  info: "bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-400/30",
  neutral: "bg-slate-100 text-slate-700 ring-slate-500/20 dark:bg-slate-500/10 dark:text-slate-300 dark:ring-slate-400/30",
};

/**
 * Maps backend status values (from the existing schema ENUMs) to a colour tone.
 * Unknown values fall back to "neutral", so a new status never breaks the UI.
 */
export const STATUS_TONES = {
  // generic / account / approval
  ACTIVE: "success",
  APPROVED: "success",
  PUBLISHED: "success",
  CONNECTED: "success",
  ONLINE: "success",
  SUCCESS: "success",
  PAID: "success",
  DELIVERED: "success",
  COMPLETED: "success",
  PENDING: "warning",
  PENDING_APPROVAL: "warning",
  REQUESTED: "warning",
  PROCESSING: "info",
  CREATED: "info",
  PLACED: "info",
  DRAFT: "neutral",
  INACTIVE: "neutral",
  CLOSED: "neutral",
  ARCHIVED: "neutral",
  PAUSED: "neutral",
  DISABLED: "neutral",
  FROZEN: "info",
  REJECTED: "danger",
  SUSPENDED: "danger",
  FAILED: "danger",
  CANCELLED: "danger",
  DELETED: "danger",
  REFUNDED: "info",
  PARTIALLY_REFUNDED: "info",
  DISCONNECTED: "danger",
  OFFLINE: "danger",
};

/** "PENDING_APPROVAL" -> "Pending approval" */
export function formatStatusLabel(status) {
  const text = String(status ?? "").replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * @param {{ status: string, tone?: keyof typeof TONE_CLASSES, label?: string, className?: string }} props
 */
export function StatusBadge({ status, tone, label, className }) {
  const resolvedTone = tone ?? STATUS_TONES[String(status ?? "").toUpperCase()] ?? "neutral";
  return (
    <span
      data-tone={resolvedTone}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        TONE_CLASSES[resolvedTone],
        className
      )}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {label ?? formatStatusLabel(status)}
    </span>
  );
}
