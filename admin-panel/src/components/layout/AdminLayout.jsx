"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { NAV_GROUPS } from "@/constants/navigation";
import { listAllServiceListings, serviceListingKeys } from "@/lib/api/services";
import { AdminSidebar, MobileSidebarContent } from "./AdminSidebar";
import { AdminHeader } from "./AdminHeader";
import { useOpenComplaints } from "./use-open-complaints";

/** localStorage key for the (non-sensitive) sidebar collapse preference. */
export const SIDEBAR_COLLAPSED_KEY = "pbs.admin.sidebarCollapsed";

/**
 * The admin shell: sidebar + header + page content.
 *
 * @param {object} props
 * @param {import("react").ReactNode} props.children
 * @param {import("@/constants/navigation").NavGroup[]} [props.navGroups]
 *   navigation to show. Stage C passes the list filtered by the admin's permissions.
 * @param {object | null} [props.admin]
 * @param {() => void} [props.onSignOut]
 */
export function AdminLayout({ children, navGroups = NAV_GROUPS, admin = null, onSignOut }) {
  const pathname = usePathname() ?? "/dashboard";
  // The query string decides which filtered shortcut (e.g. "Customers") is active.
  const search = useSearchParams()?.toString() ?? "";
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Restore the collapse preference after mount (avoids a hydration mismatch).
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1");
    } catch {
      /* storage unavailable: keep default */
    }
  }, []);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const closeMobile = useCallback(() => setMobileOpen(false), []);
  const panelLabel = admin?.roles?.includes("SUPER_ADMIN") ? "Super Admin Panel" : "Admin Panel";

  const canSeeListings = useMemo(
    () =>
      navGroups.some((g) =>
        g.items.some((i) => i.available && (i.key === "service-listings" || i.key === "service-listing-pending-approvals"))
      ),
    [navGroups]
  );

  const listingCountsQuery = useQuery({
    queryKey: serviceListingKeys.counts(),
    queryFn: ({ signal }) => listAllServiceListings({ page: 1, pageSize: 1 }, signal),
    enabled: Boolean(admin) && canSeeListings,
    staleTime: 30_000,
    retry: false,
  });

  const canSeeBookings = useMemo(() => navGroups.some((g) => g.items.some((i) => i.available && i.key === "service-bookings")), [navGroups]);
  const openComplaints = useOpenComplaints(Boolean(admin) && canSeeBookings);

  const badges = useMemo(() => {
    const counts = listingCountsQuery.data?.counts;
    return {
      ...(counts ? { "service-listings": counts.total, "service-listing-pending-approvals": counts.pendingApproval } : {}),
      ...(openComplaints ? { "service-bookings": openComplaints } : {}), // shown only while there is a complaint
    };
  }, [listingCountsQuery.data, openComplaints]);

  return (
    <div className="flex min-h-dvh w-full bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow"
      >
        Skip to content
      </a>

      <AdminSidebar groups={navGroups} pathname={pathname} search={search} collapsed={collapsed} panelLabel={panelLabel} badges={badges} />

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 max-w-[85vw] gap-0 border-0 p-0 sm:max-w-72" aria-describedby={undefined}>
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">Admin panel sections</SheetDescription>
          <MobileSidebarContent groups={navGroups} pathname={pathname} search={search} onNavigate={closeMobile} panelLabel={panelLabel} badges={badges} />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <AdminHeader
          pathname={pathname}
          collapsed={collapsed}
          onToggleCollapse={toggleCollapsed}
          onOpenMobileNav={() => setMobileOpen(true)}
          admin={admin}
          onSignOut={onSignOut}
          openComplaints={openComplaints}
        />
        <main id="main-content" className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
