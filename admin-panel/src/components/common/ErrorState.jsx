import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Shown when a request failed. Only displays the safe message from the backend
 * (or our own network message); never raw error objects or stack traces.
 *
 * @param {{ title?: string, error?: { message?: string, code?: string } | null, onRetry?: () => void, className?: string }} props
 */
export function ErrorState({ title = "Could not load data", error, onRetry, className }) {
  return (
    <div role="alert" className={cn("flex flex-col items-center justify-center px-6 py-10 text-center", className)}>
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300">
        <AlertTriangle className="size-6" aria-hidden="true" />
      </div>
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      {error?.message && <p className="mt-1 max-w-md text-sm text-muted-foreground">{error.message}</p>}
      {error?.code && <p className="mt-1 font-mono text-xs text-muted-foreground/80">{error.code}</p>}
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          <RefreshCw data-icon="inline-start" />
          Try again
        </Button>
      )}
    </div>
  );
}
