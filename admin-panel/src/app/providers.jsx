"use client";

import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { createQueryClient } from "@/lib/query-client";
import { AdminSessionProvider } from "@/features/auth/AdminSessionProvider";

/** App-wide client providers: theme, server-state cache, admin session, tooltips, toasts. */
export function Providers({ children }) {
  // One QueryClient per browser session (never shared between requests).
  const [queryClient] = useState(createQueryClient);

  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <AdminSessionProvider>
          <TooltipProvider delayDuration={200}>
            {children}
            <Toaster position="top-right" richColors closeButton />
          </TooltipProvider>
        </AdminSessionProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
