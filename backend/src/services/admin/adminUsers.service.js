// Admin user management (Phase 5 Stage E):
//   list / details of application user accounts, and suspend / reactivate.
//
// Safety rules (enforced here, independently of the admin panel):
//   * only safe public fields are returned (never password_hash, tokens or session data)
//   * an admin can never change their OWN account status
//   * an admin account (any row in admin_users) can never be suspended from here
//   * suspending revokes every active session of the user in the same transaction
//   * every change is written to admin_audit_logs in the same transaction
const { pool, queryText, withTransaction } = require('../../config/database');
const config = require('../../config/env');
const ApiError = require('../../utils/ApiError');
const { PROFILE_ROLES } = require('../../constants/rolePolicy');
const { revokeAllSessions } = require('../auth/session.service');
const { getUserRoleState } = require('../role.service');
const providerApplication = require('../providerApplication.service');
const { toPublicUser, PUBLIC_USER_COLUMNS } = require('../user.service');
const { writeAuditLog } = require('../audit.service');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Escapes LIKE wildcards so a search for "50%" or "a_b" matches literally.
const likePattern = (text) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// SQL fragment: the user holds `roleKey` as an ACTIVE role (same rule as
// role.service: a user_roles row AND, for approval roles, an APPROVED profile).
const activeRoleCondition = (roleKey) => {
  const profile = PROFILE_ROLES[roleKey];
  const assigned = `EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                             WHERE ur.user_id = u.id AND r.role_key = ?)`;
  if (!profile) return { sql: assigned, params: [roleKey] };
  return {
    sql: `${assigned} AND EXISTS (SELECT 1 FROM ${profile.table} rp
                                   WHERE rp.user_id = u.id AND rp.${profile.statusColumn} = 'APPROVED')`,
    params: [roleKey],
  };
};

// Active role keys for a page of users, in two queries (no N+1).
const activeRolesFor = async (userIds) => {
  const result = new Map(userIds.map((id) => [id, []]));
  if (!userIds.length) return result;
  const assigned = await queryText(
    `SELECT ur.user_id, r.role_key FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id IN (?) ORDER BY r.id`,
    [userIds]
  );
  const keys = Object.keys(PROFILE_ROLES);
  const approvedRows = await queryText(
    keys
      .map(
        (key) => `SELECT '${key}' AS role_key, user_id FROM ${PROFILE_ROLES[key].table}
                   WHERE user_id IN (?) AND ${PROFILE_ROLES[key].statusColumn} = 'APPROVED'`
      )
      .join(' UNION ALL '),
    keys.map(() => userIds)
  );
  const approved = new Set(approvedRows.map((r) => `${r.user_id}:${r.role_key}`));
  for (const row of assigned) {
    if (PROFILE_ROLES[row.role_key] && !approved.has(`${row.user_id}:${row.role_key}`)) continue;
    result.get(row.user_id).push(row.role_key);
  }
  return result;
};

const list = async ({ q, status, roleKey, registeredFrom, registeredTo, sort = 'newest', page, pageSize }) => {
  const where = [];
  const params = [];
  if (q) {
    const like = likePattern(q);
    const parts = ['u.full_name LIKE ?', 'u.email LIKE ?', 'u.phone LIKE ?'];
    params.push(like, like, like);
    if (UUID_PATTERN.test(q)) {
      parts.push('u.public_id = ?');
      params.push(q.toLowerCase());
    }
    where.push(`(${parts.join(' OR ')})`);
  }
  if (status) {
    where.push('u.status = ?');
    params.push(status);
  }
  if (roleKey) {
    const cond = activeRoleCondition(roleKey);
    where.push(`(${cond.sql})`);
    params.push(...cond.params);
  }
  // Registration dates are calendar days in the reporting time zone (REPORTING_UTC_OFFSET);
  // created_at is stored in UTC.
  const offset = config.reporting.utcOffset;
  if (registeredFrom) {
    where.push("u.created_at >= CONVERT_TZ(CAST(? AS DATETIME), ?, '+00:00')");
    params.push(registeredFrom, offset);
  }
  if (registeredTo) {
    where.push("u.created_at < CONVERT_TZ(CAST(? AS DATE) + INTERVAL 1 DAY, ?, '+00:00')");
    params.push(registeredTo, offset);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const rows = await queryText(
    `SELECT u.id, u.public_id, u.full_name, u.email, u.phone, u.avatar_url, u.status,
            u.last_login_at, u.created_at, (au.id IS NOT NULL) AS is_admin
       FROM users u LEFT JOIN admin_users au ON au.user_id = u.id
       ${whereSql}
      ORDER BY ${sort === 'oldest' ? 'u.created_at ASC, u.id ASC' : 'u.created_at DESC, u.id DESC'}
      LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]
  );
  const [{ total }] = await queryText(`SELECT COUNT(*) AS total FROM users u ${whereSql}`, params);
  const roles = await activeRolesFor(rows.map((r) => r.id));

  return {
    items: rows.map((r) => ({
      id: r.public_id,
      fullName: r.full_name,
      email: r.email,
      phone: r.phone,
      avatarUrl: r.avatar_url,
      status: r.status,
      lastLoginAt: r.last_login_at,
      createdAt: r.created_at,
      activeRoles: roles.get(r.id),
      isAdmin: Boolean(Number(r.is_admin)),
    })),
    pagination: { page, pageSize, total: Number(total) },
  };
};

// Which status changes this admin may make on this account right now.
// The panel uses it to show/hide buttons; setStatus() re-checks everything.
const allowedStatusActions = ({ status, isAdmin, isSelf }) => {
  if (isSelf || isAdmin) return [];
  if (status === 'ACTIVE') return ['SUSPEND'];
  if (status === 'SUSPENDED') return ['REACTIVATE'];
  return [];
};

const getDetail = async (publicId, { actorUserId }) => {
  const [user] = await queryText(`SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE public_id = ?`, [publicId]);
  if (!user) throw new ApiError(404, 'User not found', undefined, 'USER_NOT_FOUND');

  const [[profile]] = await pool.execute(
    'SELECT date_of_birth, gender, bio, preferred_language FROM user_profiles WHERE user_id = ?',
    [user.id]
  );
  const [[adminRow]] = await pool.execute('SELECT 1 AS yes FROM admin_users WHERE user_id = ?', [user.id]);
  const [[sessions]] = await pool.execute(
    `SELECT COALESCE(SUM(session_type = 'APP'), 0) AS app, COALESCE(SUM(session_type = 'ADMIN'), 0) AS admin
       FROM auth_sessions
      WHERE user_id = ? AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP(3)`,
    [user.id]
  );
  const state = await getUserRoleState(user.id);
  const { activeRoles } = state;

  // Role-specific profile details (the application the user submitted) for each
  // approval role they have a profile row for. Columns come from rolePolicy.js.
  const roles = await Promise.all(
    state.roles.map(async (role) => {
      const policy = PROFILE_ROLES[role.roleKey];
      if (!policy) return { ...role, profile: null };
      // Fields with `column: null` (servicePublicIds) are stored in another table.
      const stored = Object.entries(policy.fields).filter(([, field]) => field.column);
      const cols = stored.map(([, field]) => field.column);
      const [[row]] = await pool.execute(`SELECT id, ${cols.join(', ')} FROM ${policy.table} WHERE user_id = ?`, [user.id]);
      if (!row) return { ...role, profile: null };
      const profile = {};
      for (const [name, field] of stored) profile[name] = row[field.column];
      if (role.roleKey === providerApplication.SERVICE_PROVIDER) {
        profile.requestedServices = await providerApplication.listRequestedServices(pool, row.id);
      }
      return { ...role, profile };
    })
  );

  const isAdmin = Boolean(adminRow);
  const isSelf = Number(user.id) === Number(actorUserId);
  return {
    user: toPublicUser(user),
    profile: {
      dateOfBirth: profile ? profile.date_of_birth : null,
      gender: profile ? profile.gender : null,
      bio: profile ? profile.bio : null,
      preferredLanguage: profile ? profile.preferred_language : null,
    },
    roles,
    activeRoles,
    account: {
      isAdmin,
      isSelf,
      activeSessions: { app: Number(sessions.app), admin: Number(sessions.admin) },
      allowedActions: allowedStatusActions({ status: user.status, isAdmin, isSelf }),
    },
  };
};

const TRANSITIONS = {
  SUSPENDED: { from: ['ACTIVE'], action: 'USER_SUSPENDED', verb: 'suspend' },
  ACTIVE: { from: ['SUSPENDED'], action: 'USER_REACTIVATED', verb: 'reactivate' },
};

const setStatus = async ({ admin, actorUserId, publicId, status, reason, req }) => {
  const rule = TRANSITIONS[status];
  return withTransaction(async (conn) => {
    // Lock the user row so two admins cannot change it at the same time.
    const [[user]] = await conn.execute('SELECT id, public_id, status FROM users WHERE public_id = ? FOR UPDATE', [publicId]);
    if (!user) throw new ApiError(404, 'User not found', undefined, 'USER_NOT_FOUND');

    if (Number(user.id) === Number(actorUserId)) {
      throw new ApiError(403, 'You cannot change the status of your own account', undefined, 'CANNOT_CHANGE_OWN_STATUS');
    }
    const [[adminRow]] = await conn.execute('SELECT id FROM admin_users WHERE user_id = ?', [user.id]);
    if (adminRow) {
      throw new ApiError(403, 'Admin accounts cannot be suspended or reactivated here', undefined, 'CANNOT_CHANGE_ADMIN_STATUS');
    }
    if (!rule.from.includes(user.status)) {
      throw new ApiError(
        409,
        `Cannot ${rule.verb} an account whose status is ${user.status}`,
        undefined,
        'INVALID_STATUS_TRANSITION'
      );
    }

    await conn.execute('UPDATE users SET status = ? WHERE id = ?', [status, user.id]);

    // Suspension ends every session (app and admin) immediately. Requests that are
    // already in flight are also refused, because every authenticated request
    // re-checks users.status (middleware/auth.js).
    const sessionsRevoked =
      status === 'SUSPENDED' ? await revokeAllSessions({ userId: user.id, reason: 'ACCOUNT_SUSPENDED', executor: conn }) : 0;

    await writeAuditLog({
      conn,
      adminUserId: admin.adminUserId,
      action: rule.action,
      targetType: 'user',
      targetId: user.id,
      req,
      metadata: { userPublicId: user.public_id, from: user.status, to: status, reason: reason || null, sessionsRevoked },
    });

    return { user: { id: user.public_id }, previousStatus: user.status, status, sessionsRevoked };
  });
};

module.exports = { list, getDetail, setStatus, allowedStatusActions, likePattern };
