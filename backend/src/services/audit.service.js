// Admin audit log (existing table: admin_audit_logs).
// Never stores passwords, password hashes, tokens, OTPs or secrets: any
// metadata key that looks sensitive is removed before writing.
const { pool, queryText } = require('../config/database');
const { clientIp, userAgent } = require('../utils/requestContext');

const SENSITIVE_KEY = /pass|token|secret|otp|hash|authorization|cookie|credential/i;

const sanitize = (value, depth = 0) => {
  if (depth > 4 || value === null || value === undefined) return value === undefined ? null : value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitize(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (!SENSITIVE_KEY.test(k)) out[k] = sanitize(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string') return value.slice(0, 500);
  return value;
};

// conn: pass a transaction connection to write the audit row atomically with the change.
const writeAuditLog = async ({ conn = null, adminUserId = null, action, targetType = null, targetId = null, req = null, metadata = null }) => {
  const executor = conn || pool;
  await executor.execute(
    `INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, ip_address, user_agent, metadata)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [adminUserId, action, targetType, targetId, clientIp(req), userAgent(req), metadata ? JSON.stringify(sanitize(metadata)) : null]
  );
};

// Same as writeAuditLog, but a failure is logged instead of thrown
// (used where the main action must not fail because of auditing, e.g. failed logins).
const tryWriteAuditLog = async (entry) => {
  try {
    await writeAuditLog(entry);
  } catch (err) {
    console.error(`[audit] Could not write audit log for ${entry.action}: ${err.code || err.message}`);
  }
};

const listAuditLogs = async ({ action, page, pageSize }) => {
  const where = action ? 'WHERE l.action = ?' : '';
  const params = action ? [action] : [];
  const rows = await queryText(
    `SELECT l.id, l.action, l.target_type, l.target_id, l.ip_address, l.user_agent, l.metadata, l.created_at,
            u.public_id AS admin_public_id, u.full_name AS admin_name, u.email AS admin_email
       FROM admin_audit_logs l
       LEFT JOIN admin_users au ON au.id = l.admin_user_id
       LEFT JOIN users u ON u.id = au.user_id
       ${where}
      ORDER BY l.id DESC
      LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]
  );
  const [{ total }] = await queryText(`SELECT COUNT(*) AS total FROM admin_audit_logs l ${where}`, params);
  const parse = (m) => {
    if (!m) return null;
    try {
      return JSON.parse(m);
    } catch (e) {
      return null;
    }
  };
  return {
    items: rows.map((r) => ({
      id: r.id,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      metadata: parse(r.metadata),
      createdAt: r.created_at,
      admin: r.admin_public_id ? { id: r.admin_public_id, fullName: r.admin_name, email: r.admin_email } : null,
    })),
    pagination: { page, pageSize, total: Number(total) },
  };
};

module.exports = { writeAuditLog, tryWriteAuditLog, listAuditLogs, sanitize };
