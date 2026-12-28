"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * True when `href` (ignoring its query string) matches the current path.
 * "/dashboard" only matches exactly so it is not active on every sub-page.
 * @param {string} href
 * @param {string} pathname
 */
export function isNavItemActive(href, pathname) {
  const base = href.split("?")[0];
  if (base === "/dashboard") return pathname === "/dashboard";
  return pathname === base || pathname.startsWith(`${base}/`);
}

/**
 * How well a nav item matches the current URL: -1 = no match, otherwise the
 * number of query parameters it matched. Items with a query string (filtered
 * shortcuts such as "/dashboard/users?role=CUSTOMER") only match their own
 * path with those exact parameters.
 * @param {string} href
 * @param {string} pathname
 * @param {URLSearchParams} searchParams
 */
export function navMatchScore(href, pathname, searchParams) {
  const [base, query] = href.split("?");
  if (!query) {
    if (!isNavItemActive(base, pathname)) return -1;
    return base === pathname ? base.length + 1000 : base.length;
  }
  if (pathname !== base) return -1;
  const wanted = [...new URLSearchParams(query)];
  return wanted.every(([key, value]) => searchParams.get(key) === value) ? base.length + 1000 + wanted.length : -1;
}

/**
 * The key of the ONE available item that best matches the current URL, so
 * "All Users" and "Customers" are never highlighted together.
 * @param {import("@/constants/navigation").NavGroup[]} groups
 * @param {string} pathname
 * @param {string} [search] current query string, e.g. "role=CUSTOMER"
 * @returns {string | null}
 */
export function findActiveNavKey(groups, pathname, search = "") {
  const params = new URLSearchParams(search);
  let best = null;
  let bestScore = -1;
  for (const item of groups.flatMap((group) => group.items)) {
    if (!item.available) continue;
    const score = navMatchScore(item.href, pathname, params);
    if (score > bestScore) {
      best = item.key;
      bestScore = score;
    }
  }
  return best;
}

function ItemContent({ item, collapsed, nested, badgeCount }) {
  const Icon = item.icon;
  return (
    <>
      <Icon className={cn("shrink-0", nested ? "size-4" : "size-5")} aria-hidden="true" />
      {/* Long names (e.g. "Service Provider Search Configuration") wrap instead of being cut off. */}
      {!collapsed && <span className="min-w-0 break-words leading-snug">{item.label}</span>}
      {!collapsed && !item.available && (
        <span className="ml-auto rounded-full bg-white/15 px-1.5 py-px text-[10px] font-semibold tracking-wide text-amber-200 uppercase">
          Soon
        </span>
      )}
      {!collapsed && item.available && typeof badgeCount === "number" && (
        <span
          data-testid={`sidebar-badge-${item.key}`}
          className={cn(
            "ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
            ["service-listing-pending-approvals", "service-bookings"].includes(item.key) && badgeCount > 0
              ? "bg-amber-400/20 text-amber-200 ring-1 ring-amber-300/30"
              : "bg-white/15 text-sidebar-foreground"
          )}
        >
          {badgeCount}
        </span>
      )}
    </>
  );
}

function NavEntry({ item, collapsed, active, nested = false, onNavigate, badgeCount }) {
  const base = cn(
    "group/nav relative flex items-center gap-3 rounded-xl text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
    nested ? "h-9 pr-3 pl-10" : "h-11 px-3 text-[15px]",
    collapsed && "h-10 justify-center px-0 pl-0"
  );

  const entry = item.available ? (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={cn(
        base,
        active
          ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-md shadow-black/20"
          : "text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      )}
    >
      <ItemContent item={item} collapsed={collapsed} nested={nested} badgeCount={badgeCount} />
    </Link>
  ) : (
    <span
      role="link"
      aria-disabled="true"
      aria-label={`${item.label} (coming soon)`}
      tabIndex={collapsed ? 0 : -1}
      className={cn(base, "cursor-not-allowed text-sidebar-foreground/45")}
    >
      <ItemContent item={item} collapsed={collapsed} nested={nested} badgeCount={badgeCount} />
    </span>
  );

  if (!collapsed) return entry;

  return (
    <Tooltip>
      <TooltipTrigger asChild>{entry}</TooltipTrigger>
      <TooltipContent side="right">{item.available ? item.label : `${item.label} — coming soon`}</TooltipContent>
    </Tooltip>
  );
}

/** The "Main" group (Dashboard) is shown as plain top-level links, not a foldable section. */
const isTopLevelGroup = (group) => group.key === "main";

/**
 * One foldable menu section ("Users Management", "Services Management", ...).
 * Its items stay in the DOM while closed (hidden), so the section can be opened
 * without a re-render of the whole menu.
 */
function NavSection({ group, activeKey, open, onToggle, onNavigate, badges }) {
  const Icon = group.icon;
  const listId = `nav-section-${group.key}`;
  const containsActive = group.items.some((item) => item.key === activeKey);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={onToggle}
        className={cn(
          "flex h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] font-medium transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          containsActive ? "text-sidebar-foreground" : "text-sidebar-foreground/85"
        )}
      >
        {Icon && <Icon className="size-5 shrink-0" aria-hidden="true" />}
        <span className="min-w-0 flex-1 truncate">{group.label}</span>
        <Chevron className="size-4 shrink-0 opacity-80" aria-hidden="true" />
      </button>
      <ul id={listId} hidden={!open} className="mt-0.5 flex flex-col gap-0.5">
        {group.items.map((item) => (
          <li key={item.key}>
            <NavEntry item={item} collapsed={false} nested active={item.key === activeKey} onNavigate={onNavigate} badgeCount={badges?.[item.key]} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Navigation shared by the desktop sidebar and the mobile drawer.
 * Expanded: foldable sections; the one holding the current page starts open.
 * Collapsed (icons only): every item as an icon with a tooltip.
 * @param {{ groups: import("@/constants/navigation").NavGroup[], pathname: string, search?: string, collapsed?: boolean, onNavigate?: () => void }} props
 */
export function SidebarNav({ groups, pathname, search = "", collapsed = false, onNavigate, badges }) {
  const activeKey = findActiveNavKey(groups, pathname, search);
  // Sections the admin opened or closed by hand; the others follow the current page.
  const [toggled, setToggled] = useState({});
  const isOpen = (group) => toggled[group.key] ?? group.items.some((item) => item.key === activeKey);

  if (collapsed) {
    return (
      <nav aria-label="Main navigation" className="flex flex-col gap-3 px-3 py-4">
        {groups.map((group, index) => (
          <div key={group.key}>
            {index > 0 && <div className="mx-auto mb-3 h-px w-6 bg-sidebar-border" aria-hidden="true" />}
            <ul className="flex flex-col gap-1">
              {group.items.map((item) => (
                <li key={item.key}>
                  <NavEntry item={item} collapsed active={item.key === activeKey} onNavigate={onNavigate} badgeCount={badges?.[item.key]} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    );
  }

  return (
    <nav aria-label="Main navigation" className="flex flex-col gap-1 px-3 py-4">
      {groups.map((group) =>
        isTopLevelGroup(group) ? (
          <ul key={group.key} className="mb-1 flex flex-col gap-0.5">
            {group.items.map((item) => (
              <li key={item.key}>
                <NavEntry item={item} collapsed={false} active={item.key === activeKey} onNavigate={onNavigate} badgeCount={badges?.[item.key]} />
              </li>
            ))}
          </ul>
        ) : (
          <NavSection
            key={group.key}
            group={group}
            activeKey={activeKey}
            open={isOpen(group)}
            onToggle={() => setToggled((prev) => ({ ...prev, [group.key]: !isOpen(group) }))}
            onNavigate={onNavigate}
            badges={badges}
          />
        )
      )}
    </nav>
  );
}
