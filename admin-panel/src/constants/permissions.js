/**
 * Admin permission keys. This is an exact mirror of
 * backend/src/constants/adminPermissions.js: do not add keys here that the
 * backend does not define.
 *
 * The frontend uses these ONLY to decide what to show. The backend checks
 * every request again and is the final authority.
 */
export const PERMISSIONS = Object.freeze({
  USERS_VIEW: "users.view",
  USERS_MANAGE: "users.manage",
  ROLES_REVIEW: "roles.review",
  PROVIDERS_MANAGE: "providers.manage",
  SERVICES_APPROVE: "services.approve",
  DOCTORS_MANAGE: "doctors.manage",
  ADVOCATES_MANAGE: "advocates.manage",
  JOBS_MANAGE: "jobs.manage",
  SELLERS_MANAGE: "sellers.manage",
  PRODUCTS_APPROVE: "products.approve",
  RESTAURANTS_MANAGE: "restaurants.manage",
  FOOD_ORDERS_VIEW: "food_orders.view",
  RIDERS_MANAGE: "riders.manage",
  ADS_APPROVE: "ads.approve",
  PAYMENTS_VIEW: "payments.view",
  PAYMENTS_REFUND: "payments.refund",
  WALLETS_VIEW: "wallets.view",
  WALLETS_ADJUST: "wallets.adjust",
  COMMISSIONS_MANAGE: "commissions.manage",
  REPORTS_VIEW: "reports.view",
  ADMINS_MANAGE: "admins.manage",
  AUDIT_LOGS_VIEW: "audit_logs.view",
});

export const ALL_PERMISSION_KEYS = Object.freeze(Object.values(PERMISSIONS));

/** The backend's built-in admin role that passes every permission check. */
export const SUPER_ADMIN_ROLE = "SUPER_ADMIN";
