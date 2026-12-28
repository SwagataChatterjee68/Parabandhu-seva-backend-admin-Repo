// Admin: service providers with their booking record (read-only). All numbers come from SQL.
//   cancelled   accepted, then cancelled by the provider
//   unanswered  requests closed because the provider did not answer in time
//   complaints  bookings a customer ever complained about, settled ones included
// Deleted accounts are left out. No phone or email: those are on the user page (users.view).
const { queryText } = require('../../config/database');
const { likePattern } = require('./adminUsers.service');

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'];
const SORTS = {
  newest: 'p.created_at DESC',
  rating: 'p.average_rating DESC, p.rating_count DESC',
  completed: 'completed DESC',
  complaints: 'complaints DESC',
  cancelled: 'cancelled DESC',
};

const FROM = 'FROM provider_profiles p JOIN users u ON u.id = p.user_id';

const list = async ({ q, status, sort = 'newest', page, pageSize, showMoney = false }, deps = {}) => {
  const run = deps.queryText || queryText;
  const where = ["u.status <> 'DELETED'"];
  const params = [];
  if (q) {
    where.push('(u.full_name LIKE ? OR p.display_name LIKE ?)');
    params.push(likePattern(q), likePattern(q));
  }
  const base = `WHERE ${where.join(' AND ')}`;
  const filtered = status ? `${base} AND p.verification_status = ?` : base;
  const filteredParams = status ? [...params, status] : params;

  const [rows, counts] = await Promise.all([
    run(
      `SELECT u.public_id, u.full_name, u.status AS account_status, p.display_name, p.verification_status,
              p.average_rating, p.rating_count, p.created_at, c.name AS category_name,
              COALESCE(b.total, 0) AS total, COALESCE(b.active, 0) AS active, COALESCE(b.completed, 0) AS completed,
              COALESCE(b.cancelled, 0) AS cancelled, COALESCE(b.rejected, 0) AS rejected, COALESCE(b.unanswered, 0) AS unanswered,
              COALESCE(d.complaints, 0) AS complaints, COALESCE(d.open_complaints, 0) AS open_complaints,
              CAST(COALESCE(m.collected, 0) AS DECIMAL(18,2)) AS collected,
              CAST(COALESCE(m.commission, 0) AS DECIMAL(18,2)) AS commission
         ${FROM}
         LEFT JOIN categories c ON c.id = p.service_category_id
         LEFT JOIN (SELECT provider_id, COUNT(*) AS total,
                           SUM(status IN ('ACCEPTED','IN_PROGRESS')) AS active,
                           SUM(status = 'COMPLETED') AS completed,
                           SUM(status = 'CANCELLED' AND cancelled_by = 'PROVIDER') AS cancelled,
                           SUM(status = 'REJECTED') AS rejected,
                           SUM(status = 'CANCELLED' AND cancelled_by = 'SYSTEM') AS unanswered
                      FROM service_bookings GROUP BY provider_id) b ON b.provider_id = p.id
         LEFT JOIN (SELECT sb.provider_id, COUNT(DISTINCT sb.id) AS complaints,
                           COUNT(DISTINCT CASE WHEN sb.status = 'DISPUTED' THEN sb.id END) AS open_complaints
                      FROM service_booking_events e JOIN service_bookings sb ON sb.id = e.booking_id
                     WHERE e.event_type = 'BOOKING_DISPUTED' GROUP BY sb.provider_id) d ON d.provider_id = p.id
         LEFT JOIN (SELECT sb.provider_id, SUM(pay.amount) AS collected, SUM(com.commission_amount) AS commission
                      FROM payments pay
                      JOIN service_bookings sb ON sb.id = pay.reference_id
                      LEFT JOIN commissions com ON com.payment_id = pay.id
                     WHERE pay.purpose = 'SERVICE_BOOKING' AND pay.status = 'SUCCESS'
                     GROUP BY sb.provider_id) m ON m.provider_id = p.id
        ${filtered}
        ORDER BY ${SORTS[sort]}, p.id DESC
        LIMIT ? OFFSET ?`,
      [...filteredParams, pageSize, (page - 1) * pageSize]
    ),
    run(`SELECT p.verification_status AS status, COUNT(*) AS n ${FROM} ${base} GROUP BY p.verification_status`, params),
  ]);

  const statusCounts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const c of counts) statusCounts[c.status] = Number(c.n);
  const total = status ? statusCounts[status] : Object.values(statusCounts).reduce((a, b) => a + b, 0);
  return {
    items: rows.map((r) => ({
      publicId: r.public_id,
      fullName: r.full_name,
      displayName: r.display_name,
      categoryName: r.category_name,
      accountStatus: r.account_status,
      verificationStatus: r.verification_status,
      rating: { average: Number(r.average_rating), count: Number(r.rating_count) },
      bookings: {
        total: Number(r.total),
        active: Number(r.active),
        completed: Number(r.completed),
        cancelled: Number(r.cancelled),
        rejected: Number(r.rejected),
        unanswered: Number(r.unanswered),
      },
      complaints: { total: Number(r.complaints), open: Number(r.open_complaints) },
      money: showMoney ? { currency: 'INR', collected: String(r.collected), commission: String(r.commission) } : null,
      createdAt: r.created_at,
    })),
    statusCounts,
    pagination: { page, pageSize, total },
  };
};

module.exports = { STATUSES, SORTS, list };
