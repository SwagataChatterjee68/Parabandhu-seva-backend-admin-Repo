// Account deletion by the signed-in app user (/api/users/me/deletion-check, /delete-account).
//
// The `users` row is kept (bookings, jobs and applications point to it) but emptied:
// status DELETED, deleted_at set, and name, phone, email, password and photo removed.
// The phone number and email become free, so the person can register again later.
//
//   * The user confirms with their password, or with a Google ID token when the account
//     signs in with Google. The token must belong to the linked Google account.
//   * Refused while something still involves another person or money: a confirmed
//     booking that is not over yet, a booking in progress or disputed, or a wallet balance.
//   * Requests nobody has accepted yet are closed: own booking requests are cancelled,
//     requests received as a provider are rejected, open job posts are closed and open
//     job applications are withdrawn.
//   * Past bookings stay as business records, without the customer's contact details.
//   * Everything runs in ONE transaction, together with ending every session.
//
// Shop orders, food orders, rides and appointments have no APIs yet. When one is built,
// add its open items to BLOCKERS and its personal data to eraseAccount().
const { query, withTransaction } = require('../config/database');
const ApiError = require('../utils/ApiError');
const { verifyPassword } = require('../utils/password');
const { PROFILE_ROLES } = require('../constants/rolePolicy');
const { getProvider } = require('./auth/providers');
const { revokeAllSessions, accountStatusError } = require('./auth/session.service');
const { writeAuditLog } = require('./audit.service');
const { getStorage } = require('../config/storage');
const { removeFiles, ownAvatarKey } = require('./upload.service');

const DELETED_NAME = 'Deleted user';
const CLOSE_REASON = 'The account was deleted';

// A provider may never mark an accepted booking as started or completed, so it stops blocking one day after its time.
const OPEN_BOOKING = `(b.status IN ('IN_PROGRESS', 'DISPUTED')
        OR (b.status = 'ACCEPTED' AND b.scheduled_at > CURRENT_TIMESTAMP(3) - INTERVAL 1 DAY))`;

const BLOCKERS = [
  {
    code: 'ACTIVE_BOOKINGS',
    message: 'You have a confirmed service booking. Cancel it or wait until it is over.',
    sql: `SELECT COUNT(*) AS total FROM service_bookings b WHERE b.customer_id = ? AND ${OPEN_BOOKING}`,
  },
  {
    code: 'ACTIVE_PROVIDER_BOOKINGS',
    message: 'You have accepted a customer booking that is not over yet.',
    sql: `SELECT COUNT(*) AS total FROM service_bookings b JOIN provider_profiles p ON p.id = b.provider_id
           WHERE p.user_id = ? AND ${OPEN_BOOKING}`,
  },
  {
    code: 'WALLET_BALANCE',
    message: 'Your wallet still has a balance. Please contact support first.',
    sql: 'SELECT COUNT(*) AS total FROM wallets WHERE user_id = ? AND balance <> 0',
  },
];

// run(sql, params) -> rows
const findBlockers = async (run, userId) => {
  const found = [];
  for (const { code, message, sql } of BLOCKERS) {
    const [row] = await run(sql, [userId]);
    const count = Number(row.total);
    if (count) found.push({ code, message, count });
  }
  return found;
};

const loadAccount = async (run, userId) => {
  const [user] = await run(
    `SELECT u.password_hash, (SELECT COUNT(*) FROM admin_users a WHERE a.user_id = u.id) AS admin_rows
       FROM users u WHERE u.id = ?`,
    [userId]
  );
  if (!user) throw new ApiError(404, 'User not found', undefined, 'USER_NOT_FOUND');
  if (Number(user.admin_rows)) {
    throw new ApiError(403, 'This account has admin access and cannot be deleted from the app.', undefined, 'ADMIN_ACCOUNT');
  }
  const [google] = await run("SELECT provider_uid FROM user_auth_identities WHERE user_id = ? AND provider = 'google'", [userId]);
  return { passwordHash: user.password_hash, googleUid: google ? google.provider_uid : null };
};

// What the app shows before the confirmation screen. Changes nothing.
const check = async (userId, deps = {}) => {
  const run = deps.query || query;
  const account = await loadAccount(run, userId);
  const blockers = await findBlockers(run, userId);
  return {
    canDelete: blockers.length === 0,
    confirmWith: [account.passwordHash && 'password', account.googleUid && 'google'].filter(Boolean),
    blockers,
  };
};

const confirmIdentity = async (account, { password, idToken }, deps) => {
  if (password !== undefined) {
    if (!account.passwordHash) {
      throw new ApiError(400, 'This account signs in with Google. Please confirm with Google.', undefined, 'PASSWORD_NOT_SET');
    }
    if (!(await verifyPassword(password, account.passwordHash))) {
      throw new ApiError(400, 'Password is incorrect', undefined, 'INVALID_CURRENT_PASSWORD');
    }
    return 'password';
  }
  if (!account.googleUid) {
    throw new ApiError(400, 'This account is not linked to Google. Please confirm with your password.', undefined, 'GOOGLE_NOT_LINKED');
  }
  const google = deps.googleProvider || getProvider('google');
  const identity = await google.verify(idToken);
  if (identity.uid !== account.googleUid) {
    throw new ApiError(400, 'Please confirm with the Google account you use for this app.', undefined, 'GOOGLE_ACCOUNT_MISMATCH');
  }
  return 'google';
};

// Closes the REQUESTED bookings matched by `where` (one parameter: the user id),
// with one history event each.
const closeRequestedBookings = async (run, userId, { where, status, cancelledBy, eventType, actorRole }) => {
  await run(
    `INSERT INTO service_booking_events (booking_id, event_type, from_status, to_status, actor_user_id, actor_role, reason)
     SELECT b.id, ?, 'REQUESTED', ?, ?, ?, ? FROM service_bookings b WHERE b.status = 'REQUESTED' AND ${where}`,
    [eventType, status, userId, actorRole, CLOSE_REASON, userId]
  );
  const closedAt = status === 'CANCELLED' ? 'b.cancelled_at' : 'b.responded_at';
  const result = await run(
    `UPDATE service_bookings b SET b.status = ?, b.cancelled_by = ?, b.status_reason = ?, ${closedAt} = CURRENT_TIMESTAMP(3)
      WHERE b.status = 'REQUESTED' AND ${where}`,
    [status, cancelledBy, CLOSE_REASON, userId]
  );
  return result.affectedRows;
};

// Personal columns of each role profile. The row itself stays: listings, bookings and
// jobs refer to it. Registration numbers are unique, so they are replaced to free them.
const PROFILE_ERASE = {
  SERVICE_PROVIDER: `headline = NULL, bio = NULL, display_name = NULL, contact_phone = NULL, address = NULL,
      service_area = NULL, available_timings = NULL, base_latitude = NULL, base_longitude = NULL, base_locality = NULL,
      base_city = NULL, base_district = NULL, base_state = NULL, base_postal_code = NULL, base_country_code = NULL`,
  SELLER: 'business_address = NULL',
  EMPLOYER: 'company_description = NULL, website_url = NULL',
  DOCTOR: "registration_no = CONCAT('deleted-', id), clinic_name = NULL",
  ADVOCATE: "bar_registration_no = CONCAT('deleted-', id), court_name = NULL",
  RIDER: 'vehicle_number = NULL',
};

// Rows that only matter to the user (all have a user_id column).
const PERSONAL_TABLES = [
  'user_addresses',
  'user_devices',
  'user_profiles',
  'user_verifications',
  'user_auth_identities',
  'user_role_profiles',
  'user_roles',
  'notifications',
  'saved_jobs',
  'job_alerts',
  'carts',
];

const eraseAccount = async (run, userId) => {
  const bookingsCancelled = await closeRequestedBookings(run, userId, {
    where: 'b.customer_id = ?',
    status: 'CANCELLED',
    cancelledBy: 'CUSTOMER',
    eventType: 'BOOKING_CANCELLED',
    actorRole: 'CUSTOMER',
  });
  const bookingRequestsRejected = await closeRequestedBookings(run, userId, {
    where: 'b.provider_id IN (SELECT p.id FROM provider_profiles p WHERE p.user_id = ?)',
    status: 'REJECTED',
    cancelledBy: null,
    eventType: 'BOOKING_REJECTED',
    actorRole: 'SERVICE_PROVIDER',
  });
  // City, district, state and postal code stay for the booking history.
  await run(
    `UPDATE service_bookings SET customer_note = NULL,
            address_snapshot = JSON_REPLACE(address_snapshot, '$.contactName', ?, '$.contactPhone', NULL,
              '$.recipientName', NULL, '$.phone', NULL, '$.addressLine1', NULL, '$.addressLine2', NULL,
              '$.landmark', NULL, '$.latitude', NULL, '$.longitude', NULL, '$.formattedAddress', NULL)
      WHERE customer_id = ?`,
    [DELETED_NAME, userId]
  );

  // Ratings stay in the provider's average; the written text goes.
  await run('UPDATE reviews SET comment = NULL WHERE reviewer_user_id = ?', [userId]);

  // Chat messages stay as empty entries, so the other side's chat still makes sense.
  await run('UPDATE messages SET body = NULL, deleted_at = CURRENT_TIMESTAMP(3) WHERE sender_id = ? AND deleted_at IS NULL', [userId]);

  const ownJobs = '(posted_by_user_id = ? OR employer_id IN (SELECT e.id FROM employer_profiles e WHERE e.user_id = ?))';
  const jobs = await run(
    `UPDATE jobs SET status = 'CLOSED' WHERE status IN ('DRAFT', 'PENDING_APPROVAL', 'PUBLISHED') AND ${ownJobs}`,
    [userId, userId]
  );
  await run(`UPDATE jobs SET contact_name = NULL, contact_phone = NULL, contact_email = NULL WHERE ${ownJobs}`, [userId, userId]);
  const applications = await run(
    "UPDATE job_applications SET status = 'WITHDRAWN' WHERE applicant_id = ? AND status IN ('APPLIED', 'SHORTLISTED', 'INTERVIEW')",
    [userId]
  );
  await run('UPDATE job_applications SET resume_url = NULL, cover_letter = NULL WHERE applicant_id = ?', [userId]);

  const ownProvider = 'provider_id IN (SELECT p.id FROM provider_profiles p WHERE p.user_id = ?)';
  await run(`UPDATE service_listings SET status = 'ARCHIVED', latitude = NULL, longitude = NULL WHERE ${ownProvider}`, [userId]);
  await run(`UPDATE provider_availability SET is_online = 0 WHERE ${ownProvider}`, [userId]);
  await run(`DELETE FROM service_areas WHERE ${ownProvider}`, [userId]);
  await run(`DELETE FROM provider_documents WHERE ${ownProvider}`, [userId]);
  await run(`DELETE FROM provider_working_hours WHERE ${ownProvider}`, [userId]);
  await run(`DELETE FROM service_booking_locations WHERE booking_id IN (SELECT b.id FROM service_bookings b WHERE b.${ownProvider})`, [userId]);
  for (const [roleKey, erase] of Object.entries(PROFILE_ERASE)) {
    const { table, statusColumn, suspendedValue } = PROFILE_ROLES[roleKey];
    await run(`UPDATE ${table} SET ${statusColumn} = ?, ${erase} WHERE user_id = ?`, [suspendedValue, userId]);
  }

  for (const table of PERSONAL_TABLES) await run(`DELETE FROM ${table} WHERE user_id = ?`, [userId]);
  await run(
    `UPDATE users SET full_name = ?, phone = NULL, email = NULL, password_hash = NULL, avatar_url = NULL,
            phone_verified_at = NULL, email_verified_at = NULL, status = 'DELETED', deleted_at = CURRENT_TIMESTAMP(3)
      WHERE id = ?`,
    [DELETED_NAME, userId]
  );

  return {
    bookingsCancelled,
    bookingRequestsRejected,
    jobsClosed: jobs.affectedRows,
    applicationsWithdrawn: applications.affectedRows,
  };
};

// Uploaded photos of the account; deleted from storage once the account is gone.
const storedFiles = async (run, userId, storage) => {
  const [user] = await run('SELECT public_id, avatar_url FROM users WHERE id = ?', [userId]);
  const documents = await run(
    'SELECT d.document_url FROM provider_documents d JOIN provider_profiles p ON p.id = d.provider_id WHERE p.user_id = ?',
    [userId]
  );
  return [ownAvatarKey(storage, { publicId: user.public_id, avatarUrl: user.avatar_url }), ...documents.map((d) => d.document_url)].filter(Boolean);
};

const deleteAccount = async ({ userId, confirmation, req }, deps = {}) => {
  const inTransaction = deps.withTransaction || withTransaction;
  const account = await loadAccount(deps.query || query, userId);
  const confirmedWith = await confirmIdentity(account, confirmation, deps); // slow step, outside the transaction

  const storage = deps.storage || getStorage();
  let files = [];
  await inTransaction(async (conn) => {
    const run = async (sql, params) => (await conn.execute(sql, params))[0];
    // The same row lock a new customer booking takes, so none can be added while this runs.
    const [user] = await run('SELECT public_id, status FROM users WHERE id = ? FOR UPDATE', [userId]);
    if (!user || user.status !== 'ACTIVE') throw accountStatusError(user && user.status);

    const blockers = await findBlockers(run, userId);
    if (blockers.length) {
      throw new ApiError(409, 'Your account cannot be deleted yet. Please finish the open items first.', blockers, 'ACCOUNT_DELETION_BLOCKED');
    }
    files = await storedFiles(run, userId, storage);
    const closed = await eraseAccount(run, userId);
    const sessionsRevoked = await revokeAllSessions({ userId, reason: 'ACCOUNT_DELETED', executor: conn });
    // For the admin audit log: counts only, no personal data.
    await writeAuditLog({
      conn,
      action: 'USER_ACCOUNT_DELETED',
      targetType: 'user',
      targetId: userId,
      req,
      metadata: { userPublicId: user.public_id, byUser: true, confirmedWith, sessionsRevoked, ...closed },
    });
  });
  await removeFiles(files, { storage });
  return { deleted: true };
};

module.exports = { BLOCKERS, check, deleteAccount };
