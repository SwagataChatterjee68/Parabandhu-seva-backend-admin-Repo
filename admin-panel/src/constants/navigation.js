/**
 * Sidebar navigation.
 *
 * Each item:
 *  - permissions: the admin needs ANY ONE of these (decision P5). An empty list
 *    means every signed-in admin can see it.
 *  - available: false until the module and its backend API are built. Such items
 *    are shown as "Soon" and are not clickable.
 *  - superAdminOnly: true when the backend endpoint is restricted to SUPER_ADMIN.
 */
import {
  LayoutDashboard,
  Users,
  UserRound,
  GraduationCap,
  ClipboardList,
  BadgeCheck,
  CircleX,
  Wrench,
  FolderTree,
  Layers,
  ListChecks,
  FileCheck2,
  Stethoscope,
  Scale,
  Bike,
  Store,
  Tags,
  Package,
  Building2,
  BriefcaseBusiness,
  UtensilsCrossed,
  ShoppingBag,
  CreditCard,
  Wallet,
  Percent,
  RotateCcw,
  UserCog,
  ShieldCheck,
  KeyRound,
  ScrollText,
  Radar,
  LayoutGrid,
  Settings,
  CalendarCheck,
  Clock3,
  CalendarClock,
  MapPinned,
  Landmark,
  Inbox,
  FileText,
  Smartphone,
  MessageSquareWarning,
} from "lucide-react";
import { PERMISSIONS as P } from "./permissions";
import { PAGE_HREF as PROVIDERS_HREF, PAGE_TITLE as PROVIDERS_TITLE } from "@/features/service-providers/provider-list";
import { PAGE_HREF as COMMISSION_HREF, PAGE_TITLE as COMMISSION_TITLE } from "@/features/commissions/page-text";
import { PAGE_HREF as LOCAL_APP_HREF, PAGE_TITLE as LOCAL_APP_TITLE } from "@/features/local-services-app/page-text";
import { PAGE_HREF as SEARCH_CONFIG_HREF, PAGE_TITLE as SEARCH_CONFIG_TITLE } from "@/features/discovery-settings/page-text";
import { PAGE_HREF as BOOKINGS_HREF, PAGE_TITLE as BOOKINGS_TITLE } from "@/features/service-bookings/booking-format";
import { PAGE_HREF as BOOKING_SETTINGS_HREF, PAGE_TITLE as BOOKING_SETTINGS_TITLE } from "@/features/service-booking-settings/page-text";
import { PAGE_HREF as COVERAGE_SETTINGS_HREF, PAGE_TITLE as COVERAGE_SETTINGS_TITLE } from "@/features/provider-coverage-settings/page-text";
import { PAGE_HREF as PRIVACY_POLICY_HREF, PAGE_TITLE as PRIVACY_POLICY_TITLE } from "@/features/privacy-policy/page-text";
import { LEGAL_PAGES as LEGAL } from "@/features/legal/legal-text";

/**
 * @typedef {object} NavItem
 * @property {string} key
 * @property {string} label
 * @property {string} href
 * @property {import("react").ComponentType<any>} icon
 * @property {string[]} permissions
 * @property {boolean} available
 * @property {boolean} [superAdminOnly]
 *
 * @typedef {object} NavGroup
 * @property {string} key
 * @property {string} label
 * @property {import("react").ComponentType<any>} [icon]
 * @property {NavItem[]} items
 */

/** @type {NavGroup[]} */
export const NAV_GROUPS = [
  {
    key: "main",
    icon: LayoutDashboard,
    label: "Main",
    items: [
      { key: "dashboard", label: "Dashboard", href: "/dashboard", icon: LayoutDashboard, permissions: [], available: true },
    ],
  },
  {
    key: "users",
    icon: Users,
    label: "User Management",
    items: [
      { key: "users", label: "All Users", href: "/dashboard/users", icon: Users, permissions: [P.USERS_VIEW], available: true },
      { key: "customers", label: "Customers", href: "/dashboard/users?role=CUSTOMER", icon: UserRound, permissions: [P.USERS_VIEW], available: true },
      { key: "job-seekers", label: "Job Seekers", href: "/dashboard/users?role=JOB_SEEKER", icon: GraduationCap, permissions: [P.USERS_VIEW], available: true },
    ],
  },
  {
    key: "roles",
    icon: BadgeCheck,
    label: "Role Management",
    items: [
      { key: "role-requests", label: "Role Requests", href: "/dashboard/role-requests", icon: ClipboardList, permissions: [P.ROLES_REVIEW], available: true },
      { key: "active-roles", label: "Active Roles", href: "/dashboard/role-requests?status=APPROVED", icon: BadgeCheck, permissions: [P.ROLES_REVIEW], available: true },
      { key: "rejected-requests", label: "Rejected Requests", href: "/dashboard/role-requests?status=REJECTED", icon: CircleX, permissions: [P.ROLES_REVIEW], available: true },
    ],
  },
  {
    key: "services",
    icon: LayoutGrid,
    label: "Service Management",
    items: [
      { key: "service-categories", label: "Service Categories", href: "/dashboard/service-categories", icon: FolderTree, permissions: [P.SERVICES_APPROVE], available: true },
      { key: "service-catalog", label: "Services", href: "/dashboard/services", icon: Layers, permissions: [P.SERVICES_APPROVE], available: true },
      { key: "service-discovery-settings", label: SEARCH_CONFIG_TITLE, href: SEARCH_CONFIG_HREF, icon: Radar, permissions: [P.SERVICES_APPROVE], available: true },
      { key: "service-bookings", label: BOOKINGS_TITLE, href: BOOKINGS_HREF, icon: CalendarCheck, permissions: [P.SERVICES_APPROVE], available: true },
      { key: "service-booking-settings", label: BOOKING_SETTINGS_TITLE, href: BOOKING_SETTINGS_HREF, icon: CalendarClock, permissions: [P.SERVICES_APPROVE], available: true },
      { key: "provider-coverage-settings", label: COVERAGE_SETTINGS_TITLE, href: COVERAGE_SETTINGS_HREF, icon: MapPinned, permissions: [P.SERVICES_APPROVE], available: true },
      { key: "local-services-app", label: LOCAL_APP_TITLE, href: LOCAL_APP_HREF, icon: Smartphone, permissions: [P.SERVICES_APPROVE], available: true },
      { key: "providers", label: PROVIDERS_TITLE, href: PROVIDERS_HREF, icon: Wrench, permissions: [P.PROVIDERS_MANAGE, P.ROLES_REVIEW], available: true },
      { key: "provider-approvals", label: "Provider Approvals", href: `${PROVIDERS_HREF}?status=PENDING`, icon: ListChecks, permissions: [P.PROVIDERS_MANAGE, P.ROLES_REVIEW], available: true },
      { key: "service-listings", label: "Service Listings", href: "/dashboard/service-listings", icon: FileCheck2, permissions: [P.SERVICES_APPROVE], available: true },
      { key: "service-listing-pending-approvals", label: "Pending Approvals", href: "/dashboard/service-listings/pending-approvals", icon: Clock3, permissions: [P.SERVICES_APPROVE], available: true },
      { key: "doctors", label: "Doctors", href: "/dashboard/doctors", icon: Stethoscope, permissions: [P.DOCTORS_MANAGE, P.ROLES_REVIEW], available: false },
      { key: "riders", label: "Riders", href: "/dashboard/riders", icon: Bike, permissions: [P.RIDERS_MANAGE, P.ROLES_REVIEW], available: false },
    ],
  },
  {
    key: "legal",
    icon: Scale,
    label: "Legal Services",
    items: [
      { key: "legal-overview", label: LEGAL.overview.title, href: LEGAL.overview.href, icon: LayoutDashboard, permissions: [P.ADVOCATES_MANAGE, P.ROLES_REVIEW], available: true },
      { key: "advocates", label: LEGAL.advocates.title, href: LEGAL.advocates.href, icon: Scale, permissions: [P.ROLES_REVIEW], available: true }, // the same permission as the backend
      { key: "legal-practice-areas", label: LEGAL.practiceAreas.title, href: LEGAL.practiceAreas.href, icon: Tags, permissions: [P.ADVOCATES_MANAGE], available: true },
      { key: "legal-appointments", label: LEGAL.appointments.title, href: LEGAL.appointments.href, icon: CalendarCheck, permissions: [P.ADVOCATES_MANAGE], available: true },
      { key: "legal-complaints", label: LEGAL.complaints.title, href: LEGAL.complaints.href, icon: MessageSquareWarning, permissions: [P.ADVOCATES_MANAGE], available: true },
      { key: "legal-settings", label: LEGAL.settings.title, href: LEGAL.settings.href, icon: Settings, permissions: [P.ADVOCATES_MANAGE], available: true },
    ],
  },
  {
    key: "business",
    icon: Store,
    label: "Business Management",
    items: [
      { key: "sellers", label: "Sellers", href: "/dashboard/sellers", icon: Store, permissions: [P.SELLERS_MANAGE, P.ROLES_REVIEW], available: false },
      { key: "products", label: "Products", href: "/dashboard/products", icon: Package, permissions: [P.PRODUCTS_APPROVE], available: false },
      { key: "employers", label: "Employers", href: "/dashboard/employers", icon: Building2, permissions: [P.JOBS_MANAGE, P.ROLES_REVIEW], available: false },
      { key: "jobs", label: "Local Jobs", href: "/dashboard/jobs", icon: BriefcaseBusiness, permissions: [P.JOBS_MANAGE], available: true },
      { key: "job-applications", label: "Job Applications", href: "/dashboard/job-applications", icon: Inbox, permissions: [P.JOBS_MANAGE], available: true },
      { key: "job-categories", label: "Job Categories", href: "/dashboard/job-categories", icon: Tags, permissions: [P.JOBS_MANAGE], available: true },
      { key: "govt-notices", label: "Govt Jobs & Exams", href: "/dashboard/govt-notices", icon: Landmark, permissions: [P.JOBS_MANAGE], available: true },
      { key: "restaurants", label: "Restaurants", href: "/dashboard/restaurants", icon: UtensilsCrossed, permissions: [P.RESTAURANTS_MANAGE], available: false },
      { key: "food-orders", label: "Food Orders", href: "/dashboard/food-orders", icon: ShoppingBag, permissions: [P.FOOD_ORDERS_VIEW], available: false },
    ],
  },
  {
    key: "finance",
    icon: Wallet,
    label: "Financial Management",
    items: [
      { key: "payments", label: "Payments", href: "/dashboard/payments", icon: CreditCard, permissions: [P.PAYMENTS_VIEW], available: false },
      { key: "wallets", label: "Wallets", href: "/dashboard/wallets", icon: Wallet, permissions: [P.WALLETS_VIEW], available: false },
      { key: "commissions", label: COMMISSION_TITLE, href: COMMISSION_HREF, icon: Percent, permissions: [P.COMMISSIONS_MANAGE], available: true },
      { key: "refunds", label: "Refunds", href: "/dashboard/refunds", icon: RotateCcw, permissions: [P.PAYMENTS_VIEW], available: false },
    ],
  },
  {
    key: "system",
    icon: Settings,
    label: "System Management",
    items: [
      { key: "privacy-policy", label: PRIVACY_POLICY_TITLE, href: PRIVACY_POLICY_HREF, icon: FileText, permissions: [], available: true },
      { key: "admins", label: "Admin Users", href: "/dashboard/admins", icon: UserCog, permissions: [P.ADMINS_MANAGE], available: false },
      { key: "admin-roles", label: "Admin Roles", href: "/dashboard/admin-roles", icon: ShieldCheck, permissions: [P.ADMINS_MANAGE], available: false },
      { key: "permissions", label: "Permissions", href: "/dashboard/permissions", icon: KeyRound, permissions: [], superAdminOnly: true, available: false },
      { key: "audit-logs", label: "Audit Logs", href: "/dashboard/audit-logs", icon: ScrollText, permissions: [P.AUDIT_LOGS_VIEW], available: false },
    ],
  },
];

/** All items flattened, used for breadcrumbs and page titles. */
export const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);
