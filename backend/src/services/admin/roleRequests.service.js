// Admin review of application role requests (roles that need approval).
// Every decision is written to admin_audit_logs in the SAME transaction.
const { pool, query, queryText, withTransaction } = require('../../config/database');
const ApiError = require('../../utils/ApiError');
const { PROFILE_ROLES } = require('../../constants/rolePolicy');
const { writeAuditLog } = require('../audit.service');
const providerApplication = require('../providerApplication.service');
const { getProviderCoverageSettings } = require('../providerCoverage/settingsStore');
const advocateApproval = require('../legal/advocateApproval.service');
const legalNotification = require('../legal/legalNotification.service');

const PROFILE_ROLE_KEYS = Object.keys(PROFILE_ROLES);

const assertApprovalRole = (roleKey) => {
  if (!PROFILE_ROLES[roleKey]) {
    throw new ApiError(400, `${roleKey} does not use admin approval`, undefined, 'ROLE_HAS_NO_APPROVAL');
  }
  return PROFILE_ROLES[roleKey];
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Escapes LIKE wildcards so a search for "50%" or "a_b" matches literally.
const likePattern = (text) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// status: one verification status, or 'ALL'. q: searches the applicant's name,
// email and phone (substring) and public id (exact).
const list = async ({ status, roleKey, q, page, pageSize }) => {
  const keys = roleKey ? [assertApprovalRole(roleKey) && roleKey] : PROFILE_ROLE_KEYS;

  const conditions = [];
  const branchParams = [];
  if (status && status !== 'ALL') {
    conditions.push((key) => `p.${PROFILE_ROLES[key].statusColumn} = ?`);
    branchParams.push(status);
  }
  if (q) {
    const like = likePattern(q);
    const isUuid = UUID_PATTERN.test(q);
    conditions.push(() => `(u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?${isUuid ? ' OR u.public_id = ?' : ''})`);
    branchParams.push(like, like, like, ...(isUuid ? [q.toLowerCase()] : []));
  }

  // COLLATE: the profile tables do not all have the same collation in every database.
  const union = keys
    .map((key) => {
      const where = conditions.length ? `WHERE ${conditions.map((c) => c(key)).join(' AND ')}` : '';
      return `SELECT '${key}' AS role_key, p.${PROFILE_ROLES[key].statusColumn} COLLATE utf8mb4_unicode_ci AS status, p.created_at AS requested_at,
                     u.public_id AS user_public_id, u.full_name, u.email, u.phone, u.status AS account_status
                FROM ${PROFILE_ROLES[key].table} p JOIN users u ON u.id = p.user_id
               ${where}`;
    })
    .join(' UNION ALL ');
  const params = keys.flatMap(() => branchParams);
  const rows = await queryText(
    `SELECT * FROM (${union}) t ORDER BY requested_at ASC, user_public_id ASC, role_key ASC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]
  );
  const [{ total }] = await queryText(`SELECT COUNT(*) AS total FROM (${union}) t`, params);
  return {
    items: rows.map((r) => ({
      roleKey: r.role_key,
      status: r.status,
      requestedAt: r.requested_at,
      user: { id: r.user_public_id, fullName: r.full_name, email: r.email, phone: r.phone, status: r.account_status },
    })),
    pagination: { page, pageSize, total: Number(total) },
  };
};

const loadRequest = async (executor, userPublicId, roleKey, lock = false) => {
  const role = assertApprovalRole(roleKey);
  // Fields with `column: null` (servicePublicIds) are stored in another table.
  const stored = Object.entries(role.fields).filter(([, f]) => f.column);
  const cols = stored.map(([, f]) => `p.${f.column}`);
  const sql = `SELECT u.id AS user_id, u.public_id, u.full_name, u.email, u.phone, u.status AS account_status,
                      u.avatar_url, u.created_at AS user_created_at,
                      p.id AS profile_id, p.${role.statusColumn} AS status, p.created_at, ${cols.join(', ')}
                 FROM users u JOIN ${role.table} p ON p.user_id = u.id
                WHERE u.public_id = ?${lock ? ' FOR UPDATE' : ''}`;
  const [rows] = executor ? await executor.execute(sql, [userPublicId]) : [await query(sql, [userPublicId])];
  const row = rows[0];
  if (!row) throw new ApiError(404, 'Role request not found', undefined, 'ROLE_REQUEST_NOT_FOUND');
  const profile = {};
  for (const [name, def] of stored) profile[name] = row[def.column];
  if (roleKey === providerApplication.SERVICE_PROVIDER) {
    // requestedServices[].coverageRadiusKm: radius chosen per service (null = Admin default).
    profile.requestedServices = await providerApplication.listRequestedServices(executor || pool, row.profile_id);
    for (const k of ['baseLatitude', 'baseLongitude']) profile[k] = profile[k] === null || profile[k] === undefined ? null : Number(profile[k]);
  }
  return { row, role, profile };
};

const DECISION_ACTIONS = { ROLE_REQUEST_APPROVED: 'APPROVE', ROLE_REQUEST_REJECTED: 'REJECT', ROLE_SUSPENDED: 'SUSPEND' };

// The latest decision on this request, read from the audit log (decisions and
// their notes are stored there, in the same transaction as the change).
// Only the deciding admin's name is returned - no IP address, user agent or email.
const latestDecision = async (userId, roleKey) => {
  const [row] = await queryText(
    `SELECT l.action, l.metadata, l.created_at, u.full_name AS admin_name
       FROM admin_audit_logs l
       LEFT JOIN admin_users au ON au.id = l.admin_user_id
       LEFT JOIN users u ON u.id = au.user_id
      WHERE l.target_type = 'user' AND l.target_id = ? AND l.action IN (?)
        AND JSON_UNQUOTE(JSON_EXTRACT(l.metadata, '$.roleKey')) = ?
      ORDER BY l.id DESC
      LIMIT 1`,
    [userId, Object.keys(DECISION_ACTIONS), roleKey]
  );
  if (!row) return null;
  let metadata = {};
  try {
    metadata = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata || {};
  } catch (e) {
    metadata = {};
  }
  return {
    decision: DECISION_ACTIONS[row.action],
    from: metadata.from ?? null,
    to: metadata.to ?? null,
    note: metadata.note ?? null,
    decidedAt: row.created_at,
    admin: row.admin_name ? { fullName: row.admin_name } : null,
  };
};

const getDetail = async (userPublicId, roleKey) => {
  const { row, profile } = await loadRequest(null, userPublicId, roleKey);
  return {
    roleKey,
    status: row.status,
    requestedAt: row.created_at,
    user: {
      id: row.public_id,
      fullName: row.full_name,
      email: row.email,
      phone: row.phone,
      status: row.account_status,
      avatarUrl: row.avatar_url,
      createdAt: row.user_created_at,
    },
    profile,
    // Decisions decide() would accept from the current status (it re-checks them).
    allowedDecisions: Object.keys(TRANSITIONS).filter((d) => TRANSITIONS[d].from.includes(row.status)),
    lastDecision: await latestDecision(row.user_id, roleKey),
  };
};

const TRANSITIONS = {
  APPROVE: { from: ['PENDING', 'REJECTED', 'SUSPENDED'], to: () => 'APPROVED', action: 'ROLE_REQUEST_APPROVED' },
  REJECT: { from: ['PENDING'], to: () => 'REJECTED', action: 'ROLE_REQUEST_REJECTED' },
  SUSPEND: { from: ['APPROVED'], to: (role) => role.suspendedValue, action: 'ROLE_SUSPENDED' },
};

// barCouncilChecked: needed to approve an ADVOCATE (the admin checked the State Bar Council).
const decide = async ({ admin, userPublicId, roleKey, decision, note, barCouncilChecked, req }, deps = {}) => {
  const rule = TRANSITIONS[decision];
  const isProviderApproval = decision === 'APPROVE' && roleKey === providerApplication.SERVICE_PROVIDER;
  const isAdvocateApproval = decision === 'APPROVE' && roleKey === advocateApproval.ADVOCATE;
  // Phase 6.9: approval uses the CURRENT Admin coverage limits (fresh, not cached), so a
  // just-lowered maximum applies. Read before the transaction (separate connection).
  const coverageSettings = isProviderApproval ? (await getProviderCoverageSettings({ ...deps, fresh: true })).settings : null;
  const isAdvocateSuspension = decision === 'SUSPEND' && roleKey === advocateApproval.ADVOCATE;
  let decidedUserId;
  let cancelled = [];
  const result = await (deps.withTransaction || withTransaction)(async (conn) => {
    const { row, role } = await loadRequest(conn, userPublicId, roleKey, true);
    if (!rule.from.includes(row.status)) {
      throw new ApiError(409, `Cannot ${decision.toLowerCase()} a request whose status is ${row.status}`, undefined, 'INVALID_STATUS_TRANSITION');
    }
    // A saved radius above the current maximum refuses (re-)approval before anything
    // changes; the radius is never reduced or overwritten here.
    if (isProviderApproval) await providerApplication.assertRadiiWithinMaximum(conn, row.profile_id, coverageSettings);
    if (isAdvocateApproval) await advocateApproval.assertReadyForApproval(conn, row.profile_id, { barCouncilChecked });

    const newStatus = rule.to(role);
    await conn.execute(`UPDATE ${role.table} SET ${role.statusColumn} = ? WHERE id = ?`, [newStatus, row.profile_id]);

    if (decision === 'APPROVE') {
      const [[dbRole]] = await conn.execute('SELECT id FROM roles WHERE role_key = ?', [roleKey]);
      if (!dbRole) throw new ApiError(404, 'Role not found', undefined, 'ROLE_NOT_FOUND');
      await conn.execute(
        'INSERT INTO user_roles (user_id, role_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE user_id = user_id',
        [row.user_id, dbRole.id]
      );
      if (isProviderApproval) {
        await providerApplication.syncApprovedProviderListings(conn, row.profile_id, { coverageSettings });
      }
      if (isAdvocateApproval) await advocateApproval.markVerified(conn, row.profile_id);
    }

    if (isAdvocateSuspension) cancelled = await advocateApproval.cancelOpenAppointments(conn, row.profile_id);

    await writeAuditLog({
      conn,
      adminUserId: admin.adminUserId,
      action: rule.action,
      targetType: 'user',
      targetId: row.user_id,
      req,
      metadata: { roleKey, from: row.status, to: newStatus, note: note || null, ...(isAdvocateApproval ? { barCouncilChecked: true } : {}), ...(isAdvocateSuspension ? { appointmentsCancelled: cancelled.length } : {}) },
    });
    decidedUserId = row.user_id;
    return { roleKey, user: { id: row.public_id }, previousStatus: row.status, status: newStatus };
  });
  if (roleKey === advocateApproval.ADVOCATE) await legalNotification.send('LEGAL_PROFILE_DECISION', { userId: decidedUserId }, deps);
  for (const appointment of cancelled) await legalNotification.send('LEGAL_APPOINTMENT_CANCELLED', appointment, deps);
  return result;
};

module.exports = { list, getDetail, decide };
