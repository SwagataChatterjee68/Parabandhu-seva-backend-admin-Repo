// Admin authorization data, read from the existing admin tables:
//   admin_users -> admin_user_roles -> admin_roles -> admin_role_permissions -> admin_permissions
// Application roles (CUSTOMER, SELLER, ...) never grant admin access.
const { pool } = require('../../config/database');
const { SUPER_ADMIN_ROLE } = require('../../constants/adminPermissions');

// Returns null if the user is not an admin.
const getAdminContext = async (userId, executor = pool) => {
  const [adminRows] = await executor.execute('SELECT id, status FROM admin_users WHERE user_id = ?', [userId]);
  const admin = adminRows[0];
  if (!admin) return null;
  const [roleRows] = await executor.execute(
    `SELECT ar.role_name FROM admin_user_roles aur JOIN admin_roles ar ON ar.id = aur.role_id
      WHERE aur.admin_user_id = ? ORDER BY ar.role_name`,
    [admin.id]
  );
  const [permRows] = await executor.execute(
    `SELECT DISTINCT ap.permission_key
       FROM admin_user_roles aur
       JOIN admin_role_permissions arp ON arp.role_id = aur.role_id
       JOIN admin_permissions ap ON ap.id = arp.permission_id
      WHERE aur.admin_user_id = ?
      ORDER BY ap.permission_key`,
    [admin.id]
  );
  const roles = roleRows.map((r) => r.role_name);
  return {
    adminUserId: admin.id,
    status: admin.status,
    roles,
    permissions: permRows.map((p) => p.permission_key),
    isSuperAdmin: roles.includes(SUPER_ADMIN_ROLE),
  };
};

const hasPermissions = (adminCtx, required) =>
  Boolean(adminCtx) && (adminCtx.isSuperAdmin || required.every((p) => adminCtx.permissions.includes(p)));

module.exports = { getAdminContext, hasPermissions };
