// Approval check for the ADVOCATE role (design section 4.3). Called by the EXISTING role
// request decision, inside its mysql2 transaction, after the user and profile rows were
// locked. Onboarding changes lock the same profile row, so nothing can change in between.
const ApiError = require('../../utils/ApiError');
const { missingItems } = require('./onboarding.rules');
const { SETTING_KEY, readText } = require('./legalSettings.store');

const ADVOCATE = 'ADVOCATE';

const assertReadyForApproval = async (conn, advocateId, { barCouncilChecked }) => {
  const [[row]] = await conn.execute(
    `SELECT u.full_name, p.bar_registration_no, p.state_bar_council, p.enrolled_on, p.office_address, p.city, p.district, p.state,
            p.offers_in_person, p.offers_online, p.offers_phone,
            (SELECT COUNT(*) FROM advocate_practice_areas x JOIN legal_practice_areas a ON a.id = x.practice_area_id
              WHERE x.advocate_id = p.id AND a.is_active = 1) AS practice_area_count
       FROM advocate_profiles p JOIN users u ON u.id = p.user_id WHERE p.id = ?`,
    [advocateId]
  );
  const [documents] = await conn.execute('SELECT document_type AS documentType, status FROM advocate_documents WHERE advocate_id = ?', [advocateId]);
  const [stored] = await conn.execute('SELECT setting_value FROM platform_settings WHERE setting_key = ?', [SETTING_KEY]);
  const { documentRequirements: requirements } = readText(stored[0]?.setting_value).settings;
  const missing = missingItems(
    {
      profile: {
        fullName: row.full_name,
        barRegistrationNo: row.bar_registration_no,
        stateBarCouncil: row.state_bar_council,
        enrolledOn: row.enrolled_on,
        officeAddress: row.office_address,
        city: row.city,
        district: row.district,
        state: row.state,
        offersInPerson: row.offers_in_person,
        offersOnline: row.offers_online,
        offersPhone: row.offers_phone,
      },
      practiceAreaCount: Number(row.practice_area_count),
      documents,
      requirements,
    },
    { forApproval: true }
  );
  // The admin confirms the enrolment with the State Bar Council (design section 13).
  if (barCouncilChecked !== true) missing.push('BAR_COUNCIL_CHECK');
  if (missing.length) throw new ApiError(409, 'This advocate cannot be approved yet. Some requirements are missing.', { missing }, 'ADVOCATE_NOT_READY');
};

// Suspension (design section 4.5): open appointments that have not started are cancelled in the
// same transaction, and their slots become free. Returns who must be told.
const SUSPENDED_REASON = 'The advocate is no longer available';
const cancelOpenAppointments = async (conn, advocateId) => {
  const open = "advocate_id = ? AND status IN ('PENDING', 'CONFIRMED') AND appointment_at > CURRENT_TIMESTAMP(3)";
  const [rows] = await conn.execute(`SELECT id, client_id, appointment_code FROM advocate_appointments WHERE ${open} ORDER BY id FOR UPDATE`, [advocateId]);
  for (const { id } of rows) {
    await conn.execute(
      `INSERT INTO advocate_appointment_events (appointment_id, event_type, from_status, to_status, actor_user_id, actor_role, reason)
       SELECT id, 'CANCELLED', status, 'CANCELLED', NULL, 'ADMIN', ? FROM advocate_appointments WHERE id = ?`,
      [SUSPENDED_REASON, id]
    );
    await conn.execute(
      `UPDATE advocate_appointments SET status = 'CANCELLED', active_slot_at = NULL, cancelled_by = 'ADMIN', cancelled_at = CURRENT_TIMESTAMP(3), status_reason = ?
        WHERE id = ?`,
      [SUSPENDED_REASON, id]
    );
  }
  return rows.map((r) => ({ userId: r.client_id, appointmentCode: r.appointment_code, side: 'CLIENT' }));
};

const markVerified = (conn, advocateId) => conn.execute('UPDATE advocate_profiles SET verified_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [advocateId]);

module.exports = { ADVOCATE, assertReadyForApproval, markVerified, cancelOpenAppointments };
