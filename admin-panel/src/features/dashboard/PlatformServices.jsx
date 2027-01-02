import Link from "next/link";
import {
  Bike,
  BriefcaseBusiness,
  FolderTree,
  Scale,
  Settings,
  ShoppingCart,
  Stethoscope,
  Store,
  UtensilsCrossed,
  Wrench,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NAV_ITEMS } from "@/constants/navigation";
import { canAccessNavItem } from "@/lib/auth/permissions";
import { cn } from "@/lib/utils";
import { DASH_CARD, DASH_TITLE } from "./dashboard-ui";

/**
 * The platform's service areas as tiles. Each tile opens a sidebar module
 * (`navKey`), so it follows the same permissions and "coming soon" state.
 */
export const PLATFORM_TILES = [
  { navKey: "riders", label: "Ride Booking", icon: Bike, color: "text-emerald-600" },
  { navKey: "restaurants", label: "Food Delivery", icon: UtensilsCrossed, color: "text-orange-500" },
  { navKey: "doctors", label: "Doctor Directory", icon: Stethoscope, color: "text-sky-600" },
  { navKey: "jobs", label: "Local Jobs", icon: BriefcaseBusiness, color: "text-violet-600" },
  { navKey: "legal-overview", label: "Legal Services", icon: Scale, color: "text-amber-700" },
  { navKey: "sellers", label: "Local Shop", icon: Store, color: "text-emerald-600" },
  { navKey: "products", label: "Online Shopping", icon: ShoppingCart, color: "text-sky-600" },
  { navKey: "providers", label: "Service Providers", icon: Wrench, color: "text-rose-500" },
  { navKey: "service-categories", label: "Service Categories", icon: FolderTree, color: "text-teal-600" },
  { navKey: "service-catalog", label: "Service Settings", icon: Settings, color: "text-slate-600" },
];

const NAV_BY_KEY = new Map(NAV_ITEMS.map((item) => [item.key, item]));

/** Tiles whose module this admin may open (built or not). */
export function visiblePlatformTiles(access) {
  return PLATFORM_TILES.map((tile) => ({ ...tile, nav: NAV_BY_KEY.get(tile.navKey) })).filter(
    (tile) => tile.nav && canAccessNavItem(tile.nav, access)
  );
}

const TILE =
  "flex h-full min-h-24 flex-col items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-1.5 py-2 text-center text-xs leading-tight font-semibold break-words hyphens-auto shadow-xs";

/** @param {{ access: any }} props */
export function PlatformServices({ access }) {
  const tiles = visiblePlatformTiles(access);
  if (tiles.length === 0) return null;

  return (
    <Card className={DASH_CARD}>
      <CardHeader>
        <CardTitle className={DASH_TITLE}>
          Platform Services <span className="font-semibold text-brand-green">(Manage)</span>
        </CardTitle>
        <CardDescription>Open a service area. Modules still being built are marked &ldquo;Soon&rdquo;.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul aria-label="Platform services" className="grid grid-cols-3 gap-2.5 sm:grid-cols-5 lg:grid-cols-4 2xl:grid-cols-5">
          {tiles.map(({ navKey, label, icon: Icon, color, nav }) => (
            <li key={navKey}>
              {nav.available ? (
                <Link
                  href={nav.href}
                  className={cn(TILE, "transition hover:-translate-y-0.5 hover:border-brand-green hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none")}
                >
                  <Icon className={cn("size-7", color)} aria-hidden="true" />
                  {label}
                </Link>
              ) : (
                <span aria-disabled="true" aria-label={`${label} (coming soon)`} className={cn(TILE, "cursor-not-allowed opacity-60")}>
                  <Icon className={cn("size-7", color)} aria-hidden="true" />
                  {label}
                  <span className="rounded-full bg-brand-orange-soft px-1.5 py-px text-[9px] font-bold tracking-wide text-brand-orange uppercase">
                    Soon
                  </span>
                </span>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
