// Application roles: catalog, a user's role state, and role requests.
//
// A role is ACTIVE for a user only when:
//   1. user_roles has a row for (user, role), AND
//   2. if the role needs approval, its profile row has status APPROVED.
// Roles are always read from the database - never from the token or the client.
const { pool, query, withTransaction } = require('../config/database');
const ApiError = require('../utils/ApiError');
const { ROLE_POLICY, PROFILE_ROLES, getRolePolicy } = require('../constants/rolePolicy');
const { profileSchemas, describeFields } = require('../validators/roleProfile.validators');
const { formatIssues } = require('../middleware/validate');
const providerApplication = require('./providerApplication.service');
const { getProviderCoverageSettings } = require('./providerCoverage/settingsStore');

const PROFILE_ROLE_KEYS = Object.keys(PROFILE_ROLES);

// Profile fields stored in the profile table itself (a field with `column: null`,
// like servicePublicIds, is stored elsewhere).
const columnFields = (fields) => Object.entries(fields).filter(([, def]) => def.column);

// One UNION query returning the approval status of every profile-based role for a user.
// COLLATE: the profile tables do not all have the same collation in every database.
const PROFILE_STATUS_SQL = PROFILE_ROLE_KEYS.map(
  (key) => `SELECT '${key}' AS role_key, ${PROFILE_ROLES[key].statusColumn} COLLATE utf8mb4_unicode_ci AS status, created_at FROM ${PROFILE_ROLES[key].table} WHERE user_id = ?`
).join(' UNION ALL ');

const listRoleCatalog = async () => {
  const roles = await query('SELECT id, role_key, display_name FROM roles ORDER BY id');
  return roles.map((r) => {
    const policy = getRolePolicy(r.role_key);
    return {
      roleKey: r.role_key,
      displayName: r.display_name,
      autoAssigned: policy.autoAssigned,
      selfRequestable: policy.selfRequestable,
      approvalRequired: policy.approvalRequired,
      profileFields: describeFields(r.role_key),
      ...(policy.note ? { note: policy.note } : {}),
      ...(ROLE_POLICY[r.role_key] ? {} : { note: 'No policy defined yet - this role cannot be requested.' }),
    };
  });
};

const deriveStatus = (policy, assigned, profileStatus) => {
  if (policy.profile) {
    if (!profileStatus) return assigned ? 'PENDING' : null;
    if (profileStatus === 'APPROVED') return assigned ? 'ACTIVE' : 'PENDING';
    return profileStatus; // PENDING | REJECTED | SUSPENDED
  }
  return assigned ? 'ACTIVE' : null;
};

// Returns every role the user has any relationship with, plus the list of ACTIVE role keys.
const getUserRoleState = async (userId, executor = pool) => {
  const [assignedRows] = await executor.execute(
    `SELECT r.role_key, r.display_name, ur.assigned_at
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = ?`,
    [userId]
  );
  const [profileRows] = await executor.execute(PROFILE_STATUS_SQL, PROFILE_ROLE_KEYS.map(() => userId));
  const [catalog] = await executor.execute('SELECT role_key, display_name FROM roles ORDER BY id');

  const assigned = new Map(assignedRows.map((r) => [r.role_key, r]));
  const profiles = new Map(profileRows.map((r) => [r.role_key, r]));

  const roles = [];
  for (const role of catalog) {
    const policy = getRolePolicy(role.role_key);
    const a = assigned.get(role.role_key);
    const p = profiles.get(role.role_key);
    const status = deriveStatus(policy, Boolean(a), p ? p.status : null);
    if (!status) continue;
    roles.push({
      roleKey: role.role_key,
      displayName: role.display_name,
      status,
      approvalRequired: policy.approvalRequired,
      requestedAt: p ? p.created_at : a ? a.assigned_at : null,
    });
  }
  return { roles, activeRoles: roles.filter((r) => r.status === 'ACTIVE').map((r) => r.roleKey) };
};

const getActiveRoleKeys = async (userId) => (await getUserRoleState(userId)).activeRoles;

const validateProfile = (roleKey, profileInput) => {
  const policy = getRolePolicy(roleKey);
  if (!policy.profile) {
    if (profileInput && Object.keys(profileInput).length) {
      throw new ApiError(400, 'Validation failed', [{ field: 'profile', message: `${roleKey} does not take profile fields` }], 'VALIDATION_ERROR');
    }
    return null;
  }
  const result = profileSchemas[roleKey].safeParse(profileInput || {});
  if (!result.success) {
    throw new ApiError(
      400,
      'Validation failed',
      formatIssues(result.error.issues).map((i) => ({ ...i, field: `profile.${i.field}` })),
      'VALIDATION_ERROR'
    );
  }
  return result.data;
};

// Maps validated camelCase profile fields to the table's column names.
const toColumns = (roleKey, data) => {
  const fields = PROFILE_ROLES[roleKey].fields;
  return columnFields(fields)
    .filter(([name]) => data[name] !== undefined)
    .map(([name, def]) => [def.column, data[name] === '' ? null : data[name]]);
};

// A user asks for an additional role. Never grants approval-required roles directly.
const requestRole = async (userId, rawRoleKey, profileInput) => {
  const roleKey = rawRoleKey.toUpperCase();
  const [role] = await query('SELECT id, role_key FROM roles WHERE role_key = ?', [roleKey]);
  if (!role) throw new ApiError(404, 'Role not found', undefined, 'ROLE_NOT_FOUND');
  const policy = getRolePolicy(roleKey);
  if (!policy.selfRequestable) {
    throw new ApiError(403, 'This role cannot be requested', undefined, 'ROLE_NOT_REQUESTABLE');
  }
  const profile = validateProfile(roleKey, profileInput);
  const isProvider = roleKey === providerApplication.SERVICE_PROVIDER;
  // Provider coverage limits (Phase 6.9): the current Admin maximum radius applies to
  // the radius chosen for each service. Read before the transaction (separate connection).
  const coverageSettings = isProvider ? (await getProviderCoverageSettings()).settings : null;

  try {
    await withTransaction(async (conn) => {
      // Lock the user row so two simultaneous requests cannot race.
      await conn.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);

      if (!policy.profile) {
        const [existing] = await conn.execute('SELECT 1 FROM user_roles WHERE user_id = ? AND role_id = ?', [userId, role.id]);
        if (existing.length) throw new ApiError(409, 'You already have this role', undefined, 'ROLE_ALREADY_ACTIVE');
        await conn.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, role.id]);
        return;
      }

      const { table, statusColumn } = policy.profile;
      const [rows] = await conn.execute(`SELECT id, ${statusColumn} AS status FROM ${table} WHERE user_id = ? FOR UPDATE`, [userId]);
      const columns = toColumns(roleKey, profile);
      const current = rows[0];
      if (current && current.status === 'PENDING') throw new ApiError(409, 'Your request for this role is already pending review', undefined, 'ROLE_REQUEST_PENDING');
      if (current && current.status === 'APPROVED') throw new ApiError(409, 'You already have this role', undefined, 'ROLE_ALREADY_ACTIVE');
      if (current && current.status === 'SUSPENDED') throw new ApiError(403, 'This role is suspended. Please contact support.', undefined, 'ROLE_SUSPENDED');

      // Service category / catalog services: checked against the database before anything is written.
      const selection = isProvider ? await providerApplication.resolveServiceSelection(conn, profile) : null;
      // Base Location pair + radius per selected service (never above the current maximum).
      const coverage = isProvider ? providerApplication.resolveCoverageInput(profile, selection, coverageSettings) : null;
      if (coverage && coverage.baseLocationProvided) columns.push(['base_location_updated_at', new Date()]);

      let profileId;
      if (!current) {
        const names = ['user_id', ...columns.map(([c]) => c)];
        const [inserted] = await conn.execute(
          `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
          [userId, ...columns.map(([, v]) => v)]
        );
        profileId = inserted.insertId;
      } else {
        // REJECTED: allow resubmission with updated details.
        const sets = [...columns.map(([c]) => `${c} = ?`), `${statusColumn} = 'PENDING'`];
        await conn.execute(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`, [...columns.map(([, v]) => v), current.id]);
        profileId = current.id;
      }
      if (selection) {
        await providerApplication.replaceRequestedServices(conn, profileId, selection.catalogIds, coverage ? coverage.radiusByCatalogId : undefined);
      }
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      throw new ApiError(409, 'These professional registration details are already in use', undefined, 'PROFESSIONAL_ID_IN_USE');
    }
    throw err;
  }
  const state = await getUserRoleState(userId);
  return state.roles.find((r) => r.roleKey === roleKey);
};

// The user's own profile for an ACTIVE role (ownership: WHERE user_id = the caller).
const getOwnRoleProfile = async (userId, roleKey) => {
  const policy = getRolePolicy(roleKey);
  if (!policy.profile) return null;
  const { table, statusColumn, fields } = policy.profile;
  const stored = columnFields(fields);
  const cols = stored.map(([, f]) => f.column);
  const [row] = await query(`SELECT id, ${cols.join(', ')}, ${statusColumn} AS status, created_at FROM ${table} WHERE user_id = ?`, [userId]);
  if (!row) return null;
  const profile = {};
  for (const [name, def] of stored) profile[name] = row[def.column];
  if (roleKey === providerApplication.SERVICE_PROVIDER) {
    const requested = await providerApplication.listRequestedServices(pool, row.id);
    profile.servicePublicIds = requested.map((s) => s.publicId);
    profile.requestedServices = requested;
    profile.serviceCoverage = requested
      .filter((s) => s.coverageRadiusKm !== null)
      .map((s) => ({ servicePublicId: s.publicId, coverageRadiusKm: s.coverageRadiusKm }));
    for (const k of ['baseLatitude', 'baseLongitude']) profile[k] = profile[k] === null || profile[k] === undefined ? null : Number(profile[k]);
  }
  return { ...profile, verificationStatus: row.status, createdAt: row.created_at };
};

module.exports = {
  PROFILE_ROLE_KEYS,
  listRoleCatalog,
  getUserRoleState,
  getActiveRoleKeys,
  requestRole,
  getOwnRoleProfile,
};
