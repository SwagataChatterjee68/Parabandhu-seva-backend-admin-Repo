"use client";

import Image from "next/image";
import { ScrollArea } from "@/components/ui/scroll-area";
import { BrandLogo } from "@/components/common/BrandLogo";
import { SidebarNav } from "./SidebarNav";
import { cn } from "@/lib/utils";
import { config } from "@/lib/config";

/** "Para Bandhu" in Bengali, shown under the logo. */
export const BRAND_NAME_BN = "পাড়া বন্ধু";
const APP_VERSION = config.appVersion ? `v${config.appVersion}` : "";

/** White logo area at the top of the sidebar. */
function SidebarBrand({ collapsed }) {
  return (
    <div className={cn("flex h-20 shrink-0 items-center bg-white dark:bg-card", collapsed ? "justify-center px-2" : "px-4")}>
      <BrandLogo showText={!collapsed} size={collapsed ? 40 : 48} subtitle={BRAND_NAME_BN} />
    </div>
  );
}

/** "Super Admin Panel" band under the logo. */
function PanelBand({ label }) {
  return (
    <div className="mx-3 mt-3 flex items-center gap-2 border-b border-sidebar-border px-2 pb-3 text-lg font-semibold text-white">
      <span className="truncate">{label}</span>
    </div>
  );
}

/** Brand card at the bottom of the sidebar. */
function SidebarFooter() {
  return (
    <div className="m-3 flex items-center gap-3 rounded-2xl bg-white p-3 shadow-lg shadow-black/20 dark:bg-card">
      <Image src="/logo-256.png" alt="" width={40} height={40} className="shrink-0 rounded-full" />
      <div className="min-w-0 leading-tight">
        <p className="truncate text-sm font-bold text-brand-green">
          Para Bandhu <span className="text-xs font-semibold text-muted-foreground">{APP_VERSION}</span>
        </p>
        <p className="truncate text-[11px] text-muted-foreground">All-in-One Local Services Platform</p>
      </div>
    </div>
  );
}

const SIDEBAR_SURFACE = "bg-gradient-to-b from-sidebar to-sidebar-deep text-sidebar-foreground";

/**
 * Desktop sidebar (visible from the `lg` breakpoint). Collapses to icons only.
 * @param {{ groups: import("@/constants/navigation").NavGroup[], pathname: string, search?: string, collapsed: boolean, panelLabel?: string }} props
 */
export function AdminSidebar({ groups, pathname, search, collapsed, panelLabel = "Admin Panel", badges }) {
  return (
    <aside
      data-collapsed={collapsed}
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col shadow-xl transition-[width] duration-200 lg:flex",
        SIDEBAR_SURFACE,
        collapsed ? "w-[76px]" : "w-72"
      )}
    >
      <SidebarBrand collapsed={collapsed} />
      {!collapsed && <PanelBand label={panelLabel} />}
      <ScrollArea className="min-h-0 flex-1">
        <SidebarNav groups={groups} pathname={pathname} search={search} collapsed={collapsed} badges={badges} />
      </ScrollArea>
      {!collapsed && <SidebarFooter />}
    </aside>
  );
}

/**
 * Same navigation inside the mobile drawer.
 * @param {{ groups: import("@/constants/navigation").NavGroup[], pathname: string, search?: string, onNavigate: () => void, panelLabel?: string, badges?: Record<string, number> }} props
 */
export function MobileSidebarContent({ groups, pathname, search, onNavigate, panelLabel = "Admin Panel", badges }) {
  return (
    <div className={cn("flex h-full flex-col", SIDEBAR_SURFACE)}>
      <SidebarBrand collapsed={false} />
      <PanelBand label={panelLabel} />
      <ScrollArea className="min-h-0 flex-1">
        <SidebarNav groups={groups} pathname={pathname} search={search} onNavigate={onNavigate} badges={badges} />
      </ScrollArea>
      <SidebarFooter />
    </div>
  );
}
