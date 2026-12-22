import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/EmptyState";

/** Shown when a signed-in admin opens a module they have no permission for. */
export function AccessDenied() {
  return (
    <EmptyState
      icon={ShieldAlert}
      title="Access denied"
      description="Your admin role does not include permission for this section. Ask a Super Admin if you need access."
      action={
        <Button asChild variant="outline">
          <Link href="/dashboard">Back to dashboard</Link>
        </Button>
      }
    />
  );
}
