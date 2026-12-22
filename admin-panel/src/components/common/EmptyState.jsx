import { Inbox } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Shown when a request succeeded but returned nothing (or a module is not built yet).
 * @param {{ title: string, description?: string, icon?: import("react").ComponentType<any>, action?: import("react").ReactNode, className?: string }} props
 */
export function EmptyState({ title, description, icon: Icon = Inbox, action, className }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-brand-green-soft text-brand-green">
        <Icon className="size-6" aria-hidden="true" />
      </div>
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      {description && <p className="mt-1 max-w-md text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
