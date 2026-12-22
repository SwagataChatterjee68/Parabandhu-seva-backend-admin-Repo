"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Info, ShieldCheck } from "lucide-react";
import { BrandLogo } from "@/components/common/BrandLogo";
import { FullPageLoader } from "@/components/common/FullPageLoader";
import { LoginForm } from "./LoginForm";
import { useAdminSession } from "./AdminSessionProvider";
import { safeNextPath } from "@/lib/auth/redirects";
import { SESSION_END_MESSAGES } from "@/lib/auth/session-events";

/** The /login page: brand panel + sign-in card. */
export function LoginScreen() {
  const { status, login } = useAdminSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNextPath(searchParams.get("next"));
  const reasonMessage = SESSION_END_MESSAGES[searchParams.get("reason") ?? ""] ?? null;

  // Already signed in (e.g. the session was restored from the cookie): go straight in.
  useEffect(() => {
    if (status === "authenticated") router.replace(next);
  }, [status, next, router]);

  if (status === "restoring" || status === "authenticated") {
    return <FullPageLoader label={status === "authenticated" ? "Opening the dashboard…" : undefined} />;
  }

  return (
    <div className="grid min-h-dvh bg-background lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel (desktop) */}
      <aside className="relative hidden overflow-hidden border-r border-sidebar-border bg-sidebar lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div
          className="pointer-events-none absolute -top-24 -right-24 size-96 rounded-full bg-brand-orange-soft blur-3xl"
          aria-hidden="true"
        />
        <BrandLogo size={56} subtitle="Admin Panel" />
        <div className="relative max-w-md">
          <h2 className="text-3xl leading-tight font-semibold tracking-tight text-sidebar-foreground">
            Manage users, services and approvals in one place.
          </h2>
          <p className="mt-3 text-sm text-sidebar-foreground/70">
            The administration panel for Para Bandhu Seva, the all-in-one local services platform.
          </p>
        </div>
        <p className="relative flex items-center gap-2 text-xs text-sidebar-foreground/60">
          <ShieldCheck className="size-4 text-brand-green" aria-hidden="true" />
          Authorised administrators only. Every sign-in is recorded in the audit log.
        </p>
      </aside>

      {/* Sign-in card */}
      <main className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <BrandLogo size={48} />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Sign in</h1>
          <p className="mt-1 mb-6 text-sm text-muted-foreground">Use your administrator email and password.</p>

          {reasonMessage && (
            <div
              role="status"
              className="mb-5 flex items-start gap-2 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2.5 text-sm text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-200"
            >
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{reasonMessage}</span>
            </div>
          )}

          <LoginForm
            onSubmit={async (values) => {
              await login(values);
            }}
          />

          <p className="mt-6 text-xs leading-relaxed text-muted-foreground">
            Sessions last up to 12 hours and end when you sign out. Forgot your password? Ask a Super Admin to help;
            self-service password reset is not available yet.
          </p>
        </div>
      </main>
    </div>
  );
}
