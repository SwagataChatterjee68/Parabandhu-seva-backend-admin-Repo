// Authentication & authorization middleware (RBAC).
//
//   authenticateUser          - mobile-app users (token audience "pbs-app", APP session)
//   authenticateAdmin         - admin panel (audience "pbs-admin", ADMIN session, active admin_users row)
//   requireRole(...roleKeys)  - user must currently hold one of these APPLICATION roles
//   requirePermission(...keys)- admin must hold ALL of these admin permissions
//   requireSuperAdmin         - admin must hold the SUPER_ADMIN admin role
//
// Every protected request re-checks the database: the session must still be valid,
// the account must be ACTIVE, and roles/permissions are loaded fresh. Nothing about
// authorization is trusted from the token or the client.
const ApiError = require('../utils/ApiError');
const { getBearerToken, verifyAccessToken } = require('../utils/tokens');
const { SESSION_TYPE, audienceFor, findActiveSession, accountStatusError } = require('../services/auth/session.service');
const { getActiveRoleKeys } = require('../services/role.service');
const { getAdminContext, hasPermissions } = require('../services/admin/adminAccess.service');

const authenticateRequest = async (req, type) => {
  const token = getBearerToken(req);
  if (!token) throw new ApiError(401, 'Authentication required', undefined, 'AUTH_REQUIRED');
  const payload = verifyAccessToken(token, audienceFor(type));

  const session = await findActiveSession(payload.sid);
  if (!session || session.user_public_id !== payload.sub || session.session_type !== type) {
    throw new ApiError(401, 'Session has ended. Please log in again.', undefined, 'SESSION_REVOKED');
  }
  if (session.user_status !== 'ACTIVE') throw accountStatusError(session.user_status);

  req.auth = {
    userId: session.user_id,
    userPublicId: session.user_public_id,
    sessionId: session.session_id,
    sessionPublicId: session.session_public_id,
    sessionType: type,
  };
};

// Cached per request so several checks cost one query.
const loadActiveRoles = async (req) => {
  if (!req.activeRoles) req.activeRoles = await getActiveRoleKeys(req.auth.userId);
  return req.activeRoles;
};

// Optional "X-Active-Role" header: the role the app is currently acting as.
// It can only SELECT one of the user's existing active roles - never add one.
const readActiveRoleHeader = (req) => {
  const value = req.get('X-Active-Role');
  return value ? String(value).trim().toUpperCase() : null;
};

const authenticateUser = async (req, res, next) => {
  await authenticateRequest(req, SESSION_TYPE.APP);
  const selected = readActiveRoleHeader(req);
  if (selected) {
    const active = await loadActiveRoles(req);
    if (!active.includes(selected)) {
      throw new ApiError(403, 'You do not have the selected role', undefined, 'ROLE_NOT_GRANTED');
    }
    req.selectedRole = selected;
  }
  next();
};

const authenticateAdmin = async (req, res, next) => {
  await authenticateRequest(req, SESSION_TYPE.ADMIN);
  const ctx = await getAdminContext(req.auth.userId);
  if (!ctx || ctx.status !== 'ACTIVE' || !ctx.roles.length) {
    throw new ApiError(403, 'Admin access denied', undefined, 'ADMIN_ACCESS_DENIED');
  }
  req.admin = ctx;
  next();
};

// roles: array of role keys, or a function (req) => array (e.g. from a route param).
const requireRole = (...roles) => async (req, res, next) => {
  if (!req.auth || req.auth.sessionType !== SESSION_TYPE.APP) {
    throw new ApiError(401, 'Authentication required', undefined, 'AUTH_REQUIRED');
  }
  const required = (typeof roles[0] === 'function' ? roles[0](req) : roles).map((r) => String(r).toUpperCase());
  const active = await loadActiveRoles(req);
  if (req.selectedRole && !required.includes(req.selectedRole)) {
    throw new ApiError(403, `The selected role (${req.selectedRole}) cannot perform this action`, undefined, 'ACTIVE_ROLE_MISMATCH');
  }
  if (!required.some((r) => active.includes(r))) {
    throw new ApiError(403, `This action requires one of these roles: ${required.join(', ')}`, undefined, 'ROLE_REQUIRED');
  }
  next();
};

const requirePermission = (...permissions) => (req, res, next) => {
  if (!req.admin) throw new ApiError(403, 'Admin access denied', undefined, 'ADMIN_ACCESS_DENIED');
  if (!hasPermissions(req.admin, permissions)) {
    throw new ApiError(403, 'You do not have permission to perform this action', { required: permissions }, 'PERMISSION_DENIED');
  }
  next();
};

// The admin must hold at least ONE of these permissions.
const requireAnyPermission = (...permissions) => (req, res, next) => {
  if (!req.admin) throw new ApiError(403, 'Admin access denied', undefined, 'ADMIN_ACCESS_DENIED');
  if (!permissions.some((p) => hasPermissions(req.admin, [p]))) {
    throw new ApiError(403, 'You do not have permission to perform this action', { requiredAnyOf: permissions }, 'PERMISSION_DENIED');
  }
  next();
};

const requireSuperAdmin = (req, res, next) => {
  if (!req.admin || !req.admin.isSuperAdmin) {
    throw new ApiError(403, 'Super Admin access required', undefined, 'SUPER_ADMIN_REQUIRED');
  }
  next();
};

module.exports = { authenticateUser, authenticateAdmin, requireRole, requirePermission, requireAnyPermission, requireSuperAdmin };
