import { Loader2 } from "lucide-react";
import { BrandLogo } from "./BrandLogo";

/** Centered brand + spinner, shown while the admin session is being checked. */
export function FullPageLoader({ label = "Checking your session…" }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background p-6" role="status" aria-live="polite">
      <BrandLogo size={56} />
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin text-brand-green" aria-hidden="true" />
        {label}
      </p>
    </div>
  );
}
