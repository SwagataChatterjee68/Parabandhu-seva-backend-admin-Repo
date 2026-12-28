"use client";

import Link from "next/link";
import { Menu, MessageSquareWarning, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Breadcrumbs } from "./Breadcrumbs";
import { ThemeToggle } from "./ThemeToggle";
import { ProfileMenu } from "./ProfileMenu";

/**
 * Top bar: menu buttons, breadcrumbs, open complaints (only when there are any),
 * theme toggle and profile menu.
 *
 * @param {object} props
 * @param {string} props.pathname
 * @param {boolean} props.collapsed
 * @param {() => void} props.onToggleCollapse desktop sidebar collapse
 * @param {() => void} props.onOpenMobileNav mobile drawer
 * @param {object | null} props.admin
 * @param {() => void} [props.onSignOut]
 * @param {number} [props.openComplaints] bookings with an open customer complaint
 */
export function AdminHeader({ pathname, collapsed, onToggleCollapse, onOpenMobileNav, admin, onSignOut, openComplaints }) {
  return (
    <header className="sticky top-0 z-30 flex h-[68px] shrink-0 items-center gap-2 border-b border-border/60 bg-card/90 px-3 shadow-xs backdrop-blur supports-backdrop-filter:bg-card/75 sm:px-5">
      <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation" onClick={onOpenMobileNav}>
        <Menu />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="hidden lg:inline-flex"
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-pressed={collapsed}
        onClick={onToggleCollapse}
      >
        {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
      </Button>

      <div className="min-w-0 flex-1 overflow-hidden">
        <Breadcrumbs pathname={pathname} />
      </div>

      <div className="flex items-center gap-2">
        {openComplaints > 0 && (
          <Button variant="outline" size="sm" className="border-destructive/40 text-destructive hover:text-destructive" asChild>
            <Link href="/dashboard/service-bookings?status=DISPUTED" aria-label={`Open complaints: ${openComplaints}`}>
              <MessageSquareWarning className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">Complaints</span> {openComplaints}
            </Link>
          </Button>
        )}
        <ThemeToggle />
        <ProfileMenu admin={admin} onSignOut={onSignOut} />
      </div>
    </header>
  );
}
