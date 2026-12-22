"use client";

import { ChevronDown, LogOut, UserRound } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** "Asha Roy" -> "AR" */
export function initialsOf(name) {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** "SUPER_ADMIN" -> "Super Admin" */
export function formatRoleName(role) {
  return String(role ?? "")
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Profile dropdown in the header.
 * `admin` comes from the backend's /api/admin/auth/me (wired in Stage C).
 *
 * @param {{ admin: { fullName: string, email: string, roles: string[] } | null, onSignOut?: () => void }} props
 */
export function ProfileMenu({ admin, onSignOut }) {
  const name = admin?.fullName ?? "Not signed in";
  const roleLabel = admin?.roles?.length ? admin.roles.map(formatRoleName).join(", ") : "Admin";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-2.5 rounded-full border border-border/70 bg-card py-1 pr-3 pl-1 shadow-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
        <Avatar className="size-10 ring-2 ring-brand-green/70 ring-offset-2 ring-offset-card">
          <AvatarFallback className="bg-brand-green text-sm font-semibold text-white">
            {admin ? initialsOf(admin.fullName) : <UserRound className="size-4" />}
          </AvatarFallback>
        </Avatar>
        <span className="hidden min-w-0 text-left leading-tight sm:block">
          <span className="block max-w-36 truncate text-sm font-semibold text-foreground">{name}</span>
          {admin && <span className="block max-w-36 truncate text-xs font-medium text-brand-green">{roleLabel}</span>}
        </span>
        <ChevronDown className="hidden size-4 text-muted-foreground sm:block" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{name}</p>
          {admin?.email && <p className="truncate text-xs text-muted-foreground">{admin.email}</p>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!admin || !onSignOut} onSelect={() => onSignOut?.()}>
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
