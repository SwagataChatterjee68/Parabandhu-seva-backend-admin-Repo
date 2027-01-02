// Admin panel endpoints (/api/admin/*).
const adminAuthService = require('../services/admin/adminAuth.service');
const roleRequestsService = require('../services/admin/roleRequests.service');
const dashboardService = require('../services/admin/dashboard.service');
const adminUsersService = require('../services/admin/adminUsers.service');
const auditService = require('../services/audit.service');
const { query } = require('../config/database');
const ApiError = require('../utils/ApiError');
const { getBearerToken } = require('../utils/tokens');
const { assertTrustedBrowserRequest } = require('../middleware/csrf');
const {
  readAdminRefreshCookie,
  setAdminRefreshCookie,
  clearAdminRefreshCookie,
  withoutRefreshToken,
} = require('../utils/adminCookie');

// Login: the refresh token is set as an HttpOnly cookie and left OUT of the JSON body.
const login = async (req, res) => {
  const { tokens, ...data } = await adminAuthService.login(req.validated.body, req);
  setAdminRefreshCookie(res, tokens.refreshToken, tokens.refreshTokenExpiresAt);
  res.json({ success: true, message: 'Admin login successful', data: { ...data, tokens: withoutRefreshToken(tokens) } });
};

// Error codes meaning "this refresh session can never be used again". Only these clear
// the cookie: the decision is made on the backend error code, never on HTTP status alone.
// (CSRF_CHECK_FAILED is raised by middleware before this controller runs, so a blocked
// cross-site request can never clear a legitimate admin's cookie.)
const SESSION_ENDING_REFRESH_CODES = new Set([
  'INVALID_REFRESH_TOKEN',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
  'REFRESH_TOKEN_REUSED',
  'ACCOUNT_INACTIVE',
  'ACCOUNT_SUSPENDED',
  'ACCOUNT_PENDING',
  'ADMIN_ACCESS_DENIED',
  'ADMIN_DISABLED',
  'ADMIN_NO_ROLES',
]);

// Refresh: reads ONLY the cookie (CSRF-checked by the route), rotates it, and
// returns a new access token. A session-ending failure clears the cookie.
const refresh = async (req, res) => {
  const cookie = readAdminRefreshCookie(req);
  if (!cookie.present) {
    throw new ApiError(401, 'No admin session. Please log in.', undefined, 'REFRESH_TOKEN_MISSING');
  }
  try {
    if (!cookie.token) throw new ApiError(401, 'Invalid refresh token', undefined, 'INVALID_REFRESH_TOKEN');
    const { tokens } = await adminAuthService.refresh(cookie.token, req);
    setAdminRefreshCookie(res, tokens.refreshToken, tokens.refreshTokenExpiresAt);
    res.json({ success: true, message: 'Token refreshed', data: { tokens: withoutRefreshToken(tokens) } });
  } catch (err) {
    if (err instanceof ApiError && SESSION_ENDING_REFRESH_CODES.has(err.errorCode)) clearAdminRefreshCookie(res);
    throw err;
  }
};

// Logout: ends the session named by the bearer token and/or the refresh cookie.
// The cookie is only honoured on a CSRF-checked request; it is always cleared.
const logout = async (req, res) => {
  const accessToken = getBearerToken(req);
  const cookie = readAdminRefreshCookie(req);
  if (cookie.present) assertTrustedBrowserRequest(req);
  if (!accessToken && !cookie.token) {
    if (cookie.present) {
      clearAdminRefreshCookie(res);
      return res.json({ success: true, message: 'Logged out' });
    }
    throw new ApiError(401, 'Authentication required', undefined, 'AUTH_REQUIRED');
  }
  try {
    await adminAuthService.logout({ accessToken, refreshToken: cookie.token }, req);
  } finally {
    if (cookie.present) clearAdminRefreshCookie(res);
  }
  return res.json({ success: true, message: 'Logged out' });
};

const me = async (req, res) => {
  res.json({ success: true, message: 'Current admin', data: await adminAuthService.me(req.auth, req.admin) });
};

const listRoleRequests = async (req, res) => {
  res.json({ success: true, message: 'Role requests', data: await roleRequestsService.list(req.validated.query) });
};

const getRoleRequest = async (req, res) => {
  const { userPublicId, roleKey } = req.validated.params;
  res.json({ success: true, message: 'Role request', data: await roleRequestsService.getDetail(userPublicId, roleKey) });
};

const decideRoleRequest = async (req, res) => {
  const { userPublicId, roleKey } = req.validated.params;
  const { decision, note, barCouncilChecked } = req.validated.body;
  const data = await roleRequestsService.decide({ admin: req.admin, userPublicId, roleKey, decision, note, barCouncilChecked, req });
  res.json({ success: true, message: `Role request ${data.status.toLowerCase()}`, data });
};

const listAuditLogs = async (req, res) => {
  res.json({ success: true, message: 'Audit logs', data: await auditService.listAuditLogs(req.validated.query) });
};

// Super Admin only: the full admin RBAC catalog.
const getRbacCatalog = async (req, res) => {
  const roles = await query(
    `SELECT ar.role_name, ar.description, COUNT(arp.permission_id) AS permission_count
       FROM admin_roles ar LEFT JOIN admin_role_permissions arp ON arp.role_id = ar.id
      GROUP BY ar.id ORDER BY ar.role_name`
  );
  const permissions = await query('SELECT permission_key, description FROM admin_permissions ORDER BY permission_key');
  res.json({
    success: true,
    message: 'Admin roles and permissions',
    data: {
      roles: roles.map((r) => ({ roleName: r.role_name, description: r.description, permissionCount: Number(r.permission_count) })),
      permissions: permissions.map((p) => ({ key: p.permission_key, description: p.description })),
    },
  });
};

// Dashboard (read-only, so nothing is written to the audit log). Each section is
// filtered by the admin's permissions inside the service.
const dashboardSummary = async (req, res) => {
  res.json({ success: true, message: 'Dashboard summary', data: await dashboardService.getSummary(req.admin) });
};

const dashboardTrends = async (req, res) => {
  res.json({ success: true, message: 'Dashboard trends', data: await dashboardService.getTrends(req.admin, req.validated.query) });
};

// User management (Stage E). The acting admin's own user id comes from the
// verified session, never from the request.
const listUsers = async (req, res) => {
  res.json({ success: true, message: 'Users', data: await adminUsersService.list(req.validated.query) });
};

const getUser = async (req, res) => {
  const data = await adminUsersService.getDetail(req.validated.params.publicId, { actorUserId: req.auth.userId });
  res.json({ success: true, message: 'User', data });
};

const setUserStatus = async (req, res) => {
  const { status, reason } = req.validated.body;
  const data = await adminUsersService.setStatus({
    admin: req.admin,
    actorUserId: req.auth.userId,
    publicId: req.validated.params.publicId,
    status,
    reason,
    req,
  });
  res.json({ success: true, message: status === 'SUSPENDED' ? 'User suspended' : 'User reactivated', data });
};

module.exports = {
  login,
  refresh,
  logout,
  me,
  listRoleRequests,
  getRoleRequest,
  decideRoleRequest,
  listAuditLogs,
  getRbacCatalog,
  dashboardSummary,
  dashboardTrends,
  listUsers,
  getUser,
  setUserStatus,
};
