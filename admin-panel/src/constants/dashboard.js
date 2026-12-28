/**
 * Admin dashboard: which permissions unlock which statistic.
 *
 * This is an exact mirror of backend/src/constants/dashboardAccess.js (a test
 * keeps them identical). The backend already leaves out every section the
 * admin may not see; the panel checks again so a card is shown only when the
 * admin is allowed to see it AND the backend actually returned it.
 * An admin needs ANY ONE of the listed permissions; the Super Admin sees all.
 */
import { PERMISSIONS as P } from "./permissions";

export const SUMMARY_ACCESS = Object.freeze({
  users: [P.USERS_VIEW, P.REPORTS_VIEW],
  providers: [P.PROVIDERS_MANAGE, P.ROLES_REVIEW, P.REPORTS_VIEW],
  riders: [P.RIDERS_MANAGE, P.ROLES_REVIEW, P.REPORTS_VIEW],
  roleRequests: [P.ROLES_REVIEW],
  services: [P.SERVICES_APPROVE, P.REPORTS_VIEW],
  serviceBookings: [P.SERVICES_APPROVE, P.REPORTS_VIEW],
  products: [P.PRODUCTS_APPROVE, P.REPORTS_VIEW],
  jobs: [P.JOBS_MANAGE, P.REPORTS_VIEW],
  restaurants: [P.RESTAURANTS_MANAGE, P.REPORTS_VIEW],
  foodOrders: [P.FOOD_ORDERS_VIEW, P.REPORTS_VIEW],
  shoppingOrders: [P.REPORTS_VIEW],
  payments: [P.PAYMENTS_VIEW],
  revenue: [P.PAYMENTS_VIEW],
  recentActivity: [P.AUDIT_LOGS_VIEW],
});

export const PENDING_APPROVAL_ACCESS = Object.freeze({
  ROLE_REQUESTS: [P.ROLES_REVIEW],
  SERVICE_LISTINGS: [P.SERVICES_APPROVE],
  PRODUCTS: [P.PRODUCTS_APPROVE],
  JOBS: [P.JOBS_MANAGE],
  RESTAURANTS: [P.RESTAURANTS_MANAGE],
  ADVERTISEMENTS: [P.ADS_APPROVE],
});

export const TREND_ACCESS = Object.freeze({
  registrations: [P.USERS_VIEW, P.REPORTS_VIEW],
  serviceBookings: [P.SERVICES_APPROVE, P.REPORTS_VIEW],
  shoppingOrders: [P.REPORTS_VIEW],
  foodOrders: [P.FOOD_ORDERS_VIEW, P.REPORTS_VIEW],
  payments: [P.PAYMENTS_VIEW],
  revenue: [P.PAYMENTS_VIEW],
});

/** Periods offered by GET /api/admin/dashboard/trends?days= */
export const TREND_PERIODS = Object.freeze([7, 30, 90]);
export const DEFAULT_TREND_DAYS = 30;

export const PENDING_APPROVAL_LABELS = Object.freeze({
  ROLE_REQUESTS: "Role requests",
  SERVICE_LISTINGS: "Service listings",
  PRODUCTS: "Products",
  JOBS: "Job posts",
  RESTAURANTS: "Restaurants",
  ADVERTISEMENTS: "Advertisements",
});

/** Display names for the application roles that need approval (roles table). */
export const ROLE_LABELS = Object.freeze({
  SERVICE_PROVIDER: "Service providers",
  SELLER: "Sellers",
  EMPLOYER: "Employers",
  DOCTOR: "Doctors",
  ADVOCATE: "Advocates",
  RIDER: "Riders",
});

/** Currency shown first when the platform has amounts in several currencies. */
export const PRIMARY_CURRENCY = "INR";
