import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Generic loading placeholders.
 * @param {{ variant?: "lines" | "cards" | "table", count?: number, className?: string }} props
 */
export function LoadingSkeleton({ variant = "lines", count = 3, className }) {
  const items = Array.from({ length: count }, (_, i) => i);

  if (variant === "cards") {
    return (
      <div className={cn("grid gap-4 sm:grid-cols-2 xl:grid-cols-4", className)} aria-busy="true" aria-label="Loading">
        {items.map((i) => (
          <Skeleton key={i} className="h-24 rounded-2xl" />
        ))}
      </div>
    );
  }

  if (variant === "table") {
    return (
      <div className={cn("space-y-2", className)} aria-busy="true" aria-label="Loading">
        <Skeleton className="h-9 w-full" />
        {items.map((i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }

  return (
    <div className={cn("space-y-2", className)} aria-busy="true" aria-label="Loading">
      {items.map((i) => (
        <Skeleton key={i} className={cn("h-4", i === count - 1 ? "w-2/3" : "w-full")} />
      ))}
    </div>
  );
}
