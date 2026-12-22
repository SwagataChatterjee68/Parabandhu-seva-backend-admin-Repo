import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** Pastel colour tones used by statistic cards across the panel. */
export const STAT_TONES = {
  green: { card: "from-emerald-50 to-emerald-100/60 border-emerald-200/70 dark:from-emerald-500/10 dark:to-emerald-500/5 dark:border-emerald-500/20", icon: "text-emerald-600 dark:text-emerald-300" },
  sky: { card: "from-sky-50 to-sky-100/60 border-sky-200/70 dark:from-sky-500/10 dark:to-sky-500/5 dark:border-sky-500/20", icon: "text-sky-600 dark:text-sky-300" },
  orange: { card: "from-orange-50 to-amber-100/60 border-orange-200/70 dark:from-orange-500/10 dark:to-orange-500/5 dark:border-orange-500/20", icon: "text-orange-500 dark:text-orange-300" },
  violet: { card: "from-violet-50 to-violet-100/60 border-violet-200/70 dark:from-violet-500/10 dark:to-violet-500/5 dark:border-violet-500/20", icon: "text-violet-600 dark:text-violet-300" },
  rose: { card: "from-rose-50 to-pink-100/60 border-rose-200/70 dark:from-rose-500/10 dark:to-rose-500/5 dark:border-rose-500/20", icon: "text-rose-500 dark:text-rose-300" },
  amber: { card: "from-amber-50 to-yellow-100/60 border-amber-200/70 dark:from-amber-500/10 dark:to-amber-500/5 dark:border-amber-500/20", icon: "text-amber-600 dark:text-amber-300" },
  teal: { card: "from-teal-50 to-teal-100/60 border-teal-200/70 dark:from-teal-500/10 dark:to-teal-500/5 dark:border-teal-500/20", icon: "text-teal-600 dark:text-teal-300" },
  slate: { card: "from-slate-50 to-slate-100/60 border-slate-200/70 dark:from-slate-500/10 dark:to-slate-500/5 dark:border-slate-500/20", icon: "text-slate-500 dark:text-slate-300" },
};

/**
 * One statistic tile. `value` must come from the backend; while it loads pass
 * `loading` instead of a placeholder number.
 *
 * @param {object} props
 * @param {string} props.label
 * @param {import("react").ReactNode} [props.value]
 * @param {import("react").ComponentType<any>} props.icon
 * @param {keyof typeof STAT_TONES} [props.tone]
 * @param {import("react").ReactNode} [props.hint] small text under the value
 * @param {boolean} [props.loading]
 */
export function StatCard({ label, value, icon: Icon, tone = "green", hint, loading = false }) {
  const colours = STAT_TONES[tone] ?? STAT_TONES.green;
  // Long values (money with paise) get a smaller size so they are never cut off.
  const long = typeof value === "string" && value.length > 9;
  return (
    <div className={cn("flex h-full items-center gap-3.5 rounded-2xl border bg-gradient-to-br p-4 shadow-sm", colours.card)}>
      <div className={cn("flex size-12 shrink-0 items-center justify-center rounded-2xl bg-white/80 shadow-xs dark:bg-white/5", colours.icon)}>
        <Icon className="size-7" strokeWidth={2.2} aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <p className="text-sm leading-tight font-semibold text-foreground/80">{label}</p>
        {loading ? (
          <Skeleton className="mt-1.5 h-8 w-24" aria-label={`Loading ${label}`} />
        ) : (
          <p className={cn("leading-tight font-extrabold tracking-tight whitespace-nowrap text-foreground tabular-nums", long ? "text-xl" : "text-[26px]")}>{value ?? "—"}</p>
        )}
        {hint && !loading && <p className="mt-0.5 line-clamp-2 text-xs font-medium text-brand-green">{hint}</p>}
      </div>
    </div>
  );
}
