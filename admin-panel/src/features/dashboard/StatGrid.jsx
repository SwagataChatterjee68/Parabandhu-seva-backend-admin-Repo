import {
  Bike,
  CalendarCheck,
  BriefcaseBusiness,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  Coins,
  CreditCard,
  FileCheck2,
  FolderKanban,
  IndianRupee,
  MessageSquareWarning,
  Package,
  ShoppingBag,
  ShoppingCart,
  UserRound,
  Users,
  UtensilsCrossed,
  Wrench,
} from "lucide-react";
import { StatCard } from "@/components/common/StatCard";
import { SUMMARY_ACCESS } from "@/constants/dashboard";
import { hasAnyPermission } from "@/lib/auth/permissions";
import { formatCount, formatMoney, orderByPrimaryCurrency } from "./dashboard-data";

const n = formatCount;

/**
 * Every statistic card the dashboard can show, in display order: the first five
 * are the headline row (users, riders, orders, money collected, commission).
 * `section` names the summary section (and so the permission, see SUMMARY_ACCESS)
 * the card comes from. Count cards use `value`; money cards use `money`, a list
 * of { currency, amount }.
 */
export const STAT_CARDS = [
  { key: "users", section: "users", label: "Total Users", icon: Users, tone: "green", value: (s) => n(s.total), hint: (s) => `${n(s.byStatus.ACTIVE)} active · ${n(s.byStatus.PENDING)} pending` },
  { key: "riders", section: "riders", label: "Total Riders", icon: Bike, tone: "sky", value: (s) => n(s.active), hint: (s) => `${n(s.pendingApproval)} awaiting approval` },
  { key: "food-orders", section: "foodOrders", label: "Food Orders", icon: ShoppingBag, tone: "orange", value: (s) => n(s.total), hint: (s) => `${n(s.inProgress)} in progress · ${n(s.delivered)} delivered` },
  {
    key: "net-collected",
    section: "payments",
    label: "Net Collected",
    icon: IndianRupee,
    tone: "violet",
    money: (s) => s.amounts.map((a) => ({ currency: a.currency, amount: a.net })),
    emptyValue: "No payments yet",
    hint: () => "Captured payments minus refunds",
  },
  {
    key: "revenue",
    section: "revenue",
    label: "Platform Commission",
    icon: Coins,
    tone: "rose",
    money: (s) => s.commission.map((c) => ({ currency: c.currency, amount: c.amount })),
    emptyValue: "None recorded",
    hint: () => "Commission recorded so far",
  },
  { key: "service-bookings", section: "serviceBookings", label: "Service Bookings", icon: CalendarCheck, tone: "sky", value: (s) => n(s.total), hint: (s) => `${n(s.createdToday)} new today · ${n(s.scheduledToday)} jobs today · ${n(s.completed)} completed` },
  { key: "booking-complaints", section: "serviceBookings", label: "Open Complaints", icon: MessageSquareWarning, tone: "rose", value: (s) => n(s.openComplaints), hint: () => "Bookings waiting for a decision" },
  { key: "customers", section: "users", label: "Total Customers", icon: UserRound, tone: "teal", value: (s) => n(s.customers), hint: () => "Accounts with the Customer role" },
  { key: "providers", section: "providers", label: "Total Providers", icon: Wrench, tone: "green", value: (s) => n(s.active), hint: (s) => `${n(s.pendingApproval)} awaiting approval` },
  { key: "role-requests", section: "roleRequests", label: "Pending Role Requests", icon: ClipboardList, tone: "orange", value: (s) => n(s.pending), hint: () => "Waiting for review" },
  { key: "service-categories", section: "services", label: "Active Service Categories", icon: FolderKanban, tone: "teal", value: (s) => n(s.activeCategories), hint: () => "Active SERVICE categories" },
  { key: "services", section: "services", label: "Active Services", icon: FileCheck2, tone: "sky", value: (s) => n(s.activeServices ?? s.active), hint: () => "Published in Service Catalog" },
  { key: "provider-listings", section: "services", label: "Active Provider Listings", icon: ClipboardCheck, tone: "green", value: (s) => n(s.activeProviderListings), hint: (s) => `${n(s.pendingApproval)} awaiting approval` },
  { key: "pending-listings", section: "services", label: "Awaiting Listing Approval", icon: Clock3, tone: "orange", value: (s) => n(s.pendingApproval), hint: () => "Provider listings pending review" },
  { key: "products", section: "products", label: "Pending Products", icon: Package, tone: "amber", value: (s) => n(s.pendingApproval), hint: (s) => `${n(s.active)} active products` },
  { key: "jobs", section: "jobs", label: "Active Jobs", icon: BriefcaseBusiness, tone: "violet", value: (s) => n(s.active), hint: (s) => `${n(s.pendingApproval)} awaiting approval` },
  { key: "restaurants", section: "restaurants", label: "Restaurants", icon: UtensilsCrossed, tone: "rose", value: (s) => n(s.total), hint: (s) => `${n(s.approved)} approved · ${n(s.openNow)} open now` },
  { key: "shopping-orders", section: "shoppingOrders", label: "Shopping Orders", icon: ShoppingCart, tone: "teal", value: (s) => n(s.total), hint: (s) => `${n(s.inProgress)} in progress · ${n(s.delivered)} delivered` },
  { key: "payments", section: "payments", label: "Total Payments", icon: CreditCard, tone: "slate", value: (s) => n(s.total), hint: (s) => `${n(s.captured)} captured · ${n(s.byStatus.FAILED)} failed` },
];

/** The value and hint of a money card: primary currency first, others in the hint. */
function moneyDisplay(card, section) {
  const entries = orderByPrimaryCurrency(card.money(section));
  if (entries.length === 0) return { value: card.emptyValue, hint: card.hint(section) };
  const [main, ...others] = entries;
  return {
    value: formatMoney(main.amount, main.currency),
    hint: others.length ? `Also ${others.map((o) => formatMoney(o.amount, o.currency)).join(" · ")}` : card.hint(section),
  };
}

/** Cards the admin may see AND the backend returned. Hidden cards are never shown as zero. */
export function visibleStatCards(sections, access) {
  return STAT_CARDS.filter((card) => sections?.[card.section] !== undefined && hasAnyPermission(access, SUMMARY_ACCESS[card.section]));
}

/**
 * @param {{ sections?: Record<string, any>, access: import("@/lib/auth/permissions").AdminAccess | null, loading?: boolean }} props
 */
export function StatGrid({ sections, access, loading = false }) {
  if (loading) {
    return (
      <ul aria-label="Key statistics" aria-busy="true" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <li key={i}>
            <StatCard label="Loading" icon={Users} tone="slate" loading />
          </li>
        ))}
      </ul>
    );
  }

  const cards = visibleStatCards(sections, access);
  if (cards.length === 0) return null;

  return (
    <ul aria-label="Key statistics" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
      {cards.map((card) => {
        const section = sections[card.section];
        const display = card.money ? moneyDisplay(card, section) : { value: card.value(section), hint: card.hint(section) };
        return (
          <li key={card.key} aria-label={card.label}>
            <StatCard label={card.label} icon={card.icon} tone={card.tone} value={display.value} hint={display.hint} />
          </li>
        );
      })}
    </ul>
  );
}
