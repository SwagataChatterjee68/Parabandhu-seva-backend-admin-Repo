// Admin permission catalog (approved decision D7).
// Stored in admin_permissions by the Super Admin setup script.
// SUPER_ADMIN is granted all of them.

const SUPER_ADMIN_ROLE = 'SUPER_ADMIN';

const ADMIN_PERMISSIONS = [
  ['users.view', 'View user accounts'],
  ['users.manage', 'Suspend, reactivate and edit user accounts'],
  ['roles.review', 'Review, approve, reject and suspend role requests'],
  ['providers.manage', 'Manage service providers and their documents'],
  ['services.approve', 'Approve or reject service listings'],
  ['doctors.manage', 'Manage doctor profiles'],
  ['advocates.manage', 'Manage advocate profiles'],
  ['jobs.manage', 'Moderate employers and job posts'],
  ['sellers.manage', 'Manage seller profiles'],
  ['products.approve', 'Approve or reject products'],
  ['restaurants.manage', 'Approve and manage restaurants'],
  ['food_orders.view', 'View food orders and deliveries'],
  ['riders.manage', 'Manage riders and their documents'],
  ['ads.approve', 'Approve or reject advertisements'],
  ['payments.view', 'View payments'],
  ['payments.refund', 'Issue refunds'],
  ['wallets.view', 'View wallets and transactions'],
  ['wallets.adjust', 'Make manual wallet adjustments'],
  ['commissions.manage', 'Manage commission rules'],
  ['reports.view', 'View reports and analytics'],
  ['admins.manage', 'Manage admin accounts, admin roles and permissions'],
  ['audit_logs.view', 'View the admin audit log'],
].map(([key, description]) => ({ key, description }));

const PERMISSION_KEYS = ADMIN_PERMISSIONS.map((p) => p.key);

module.exports = { SUPER_ADMIN_ROLE, ADMIN_PERMISSIONS, PERMISSION_KEYS };
