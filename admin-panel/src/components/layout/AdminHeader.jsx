"use client";

import { Menu, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Breadcrumbs } from "./Breadcrumbs";
import { ThemeToggle } from "./ThemeToggle";
import { ProfileMenu } from "./ProfileMenu";

/**
 * Top bar: menu buttons, breadcrumbs, theme toggle and profile menu.
 * No notification bell: there is no admin notification API yet.
 *
 * @param {object} props
 * @param {string} props.pathname
 * @param {boolean} props.collapsed
 * @param {() => void} props.onToggleCollapse desktop sidebar collapse
 * @param {() => void} props.onOpenMobileNav mobile drawer
 * @param {object | null} props.admin
 * @param {() => void} [props.onSignOut]
 */
export function AdminHeader({ pathname, collapsed, onToggleCollapse, onOpenMobileNav, admin, onSignOut }) {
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
        <ThemeToggle />
        <ProfileMenu admin={admin} onSignOut={onSignOut} />
      </div>
    </header>
  );
}
