// Admin dashboard (Phase 5 Stage D): which existing admin permissions unlock
// which statistic. An admin needs ANY ONE of the listed permissions; the
// Super Admin sees everything. No new permissions are introduced.
//
//   - Each module's own permission unlocks its numbers (decision P5); for the
//     profile-based roles, roles.review also unlocks them (decision P5).
//   - reports.view ("View reports and analytics") unlocks platform COUNTS,
//     but never money: every amount needs payments.view.
//   - Approval queues (pendingApprovals) need the permission that can act on them.
//   - Recent activity comes from the admin audit log: audit_logs.view.
//
// The admin panel mirrors this file in admin-panel/src/constants/dashboard.js;
// a frontend test keeps the two in sync.

const SUMMARY_ACCESS = {
  users: ['users.view', 'reports.view'],
  providers: ['providers.manage', 'roles.review', 'reports.view'],
  riders: ['riders.manage', 'roles.review', 'reports.view'],
  roleRequests: ['roles.review'],
  services: ['services.approve', 'reports.view'],
  serviceBookings: ['services.approve', 'reports.view'],
  products: ['products.approve', 'reports.view'],
  jobs: ['jobs.manage', 'reports.view'],
  restaurants: ['restaurants.manage', 'reports.view'],
  foodOrders: ['food_orders.view', 'reports.view'],
  shoppingOrders: ['reports.view'],
  payments: ['payments.view'],
  revenue: ['payments.view'],
  recentActivity: ['audit_logs.view'],
};

const PENDING_APPROVAL_ACCESS = {
  ROLE_REQUESTS: ['roles.review'],
  SERVICE_LISTINGS: ['services.approve'],
  PRODUCTS: ['products.approve'],
  JOBS: ['jobs.manage'],
  RESTAURANTS: ['restaurants.manage'],
  ADVERTISEMENTS: ['ads.approve'],
};

const TREND_ACCESS = {
  registrations: ['users.view', 'reports.view'],
  serviceBookings: ['services.approve', 'reports.view'],
  shoppingOrders: ['reports.view'],
  foodOrders: ['food_orders.view', 'reports.view'],
  payments: ['payments.view'],
  revenue: ['payments.view'],
};

const TREND_DAYS = [7, 30, 90];

// adminCtx comes from getAdminContext(): roles and permissions are loaded fresh
// from the database on every request, never taken from the token.
const canSee = (adminCtx, anyOf) =>
  Boolean(adminCtx) && (adminCtx.isSuperAdmin === true || anyOf.some((p) => adminCtx.permissions.includes(p)));

module.exports = { SUMMARY_ACCESS, PENDING_APPROVAL_ACCESS, TREND_ACCESS, TREND_DAYS, canSee };
