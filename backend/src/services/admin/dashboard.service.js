// Admin dashboard statistics (Phase 5 Stage D).
//
// Rules:
//   * Read-only. Every count and every amount is calculated by MariaDB; this file
//     only runs the queries the admin is allowed to see and renames the columns.
//   * Only existing tables and columns from database/schema.sql are used. Table,
//     column and status names below are constants, never request input. Request
//     values (the period, the reporting offset) are always bound as parameters.
//   * A section the admin may not see is never queried and never returned, so
//     "missing" always means "not available to you", while 0 means "zero".
//   * Money stays a DECIMAL string ("1250.00") and is always grouped by currency.
const { queryText } = require('../../config/database');
const config = require('../../config/env');
const ApiError = require('../../utils/ApiError');
const { PROFILE_ROLES } = require('../../constants/rolePolicy');
const { SUMMARY_ACCESS, PENDING_APPROVAL_ACCESS, TREND_ACCESS, canSee } = require('../../constants/dashboardAccess');
const { listAuditLogs } = require('../audit.service');

const RECENT_ACTIVITY_LIMIT = 8;

// payments.status values that mean the money was actually captured (later refunds
// are reported separately from the refunds table).
const CAPTURED_PAYMENT_STATUSES = ['SUCCESS', 'PARTIALLY_REFUNDED', 'REFUNDED'];
const PAYMENT_STATUSES = ['CREATED', 'PENDING', 'SUCCESS', 'FAILED', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED'];

const toCount = (value) => (value === null || value === undefined ? 0 : Number(value));
const first = async (sql, params = []) => (await queryText(sql, params))[0] || {};

/* ------------------------------------------------------------------ */
/* Summary sections                                                    */
/* ------------------------------------------------------------------ */

// "Active" for a profile-based role follows role.service.js exactly: a user_roles
// row for the role AND an APPROVED profile. Deleted accounts are not counted.
// "Pending" matches GET /api/admin/role-requests (every PENDING profile row).
const roleHolders = async (roleKey) => {
  const role = PROFILE_ROLES[roleKey];
  const row = await first(
    `SELECT
       (SELECT COUNT(*)
          FROM ${role.table} p
          JOIN users u ON u.id = p.user_id
          JOIN user_roles ur ON ur.user_id = p.user_id
          JOIN roles r ON r.id = ur.role_id AND r.role_key = ?
         WHERE p.${role.statusColumn} = 'APPROVED' AND u.status <> 'DELETED') AS active,
       (SELECT COUNT(*) FROM ${role.table} WHERE ${role.statusColumn} = 'PENDING') AS pending`,
    [roleKey]
  );
  return { active: toCount(row.active), pendingApproval: toCount(row.pending) };
};

const computeServicesSection = async (firstFn = first) => {
  const [categoryRow, catalogRow, listingRow] = await Promise.all([
    firstFn("SELECT COUNT(*) AS active_categories FROM categories WHERE category_type = 'SERVICE' AND is_active = 1"),
    firstFn(
      `SELECT COUNT(*) AS active_services
         FROM service_catalog sc
         JOIN categories c ON c.id = sc.category_id
        WHERE sc.status = 'ACTIVE'
          AND sc.is_published = 1
          AND c.category_type = 'SERVICE'
          AND c.is_active = 1`
    ),
    firstFn(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(l.status = 'PENDING_APPROVAL'), 0) AS pending_approval,
              COALESCE(SUM(
                l.status = 'PUBLISHED'
                AND l.approved_at IS NOT NULL
                AND p.verification_status = 'APPROVED'
                AND u.status = 'ACTIVE'
                AND u.deleted_at IS NULL
                AND sc.status = 'ACTIVE'
                AND sc.is_published = 1
                AND c.category_type = 'SERVICE'
                AND c.is_active = 1
                AND EXISTS (
                  SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                   WHERE ur.user_id = u.id AND r.role_key = 'SERVICE_PROVIDER'
                )
              ), 0) AS active_provider_listings
         FROM service_listings l
         LEFT JOIN provider_profiles p ON p.id = l.provider_id
         LEFT JOIN users u ON u.id = p.user_id
         LEFT JOIN service_catalog sc ON sc.id = l.service_catalog_id
         LEFT JOIN categories c ON c.id = sc.category_id`
    ),
  ]);
  const activeServices = toCount(catalogRow.active_services);
  return {
    total: toCount(listingRow.total),
    active: activeServices,
    pendingApproval: toCount(listingRow.pending_approval),
    activeCategories: toCount(categoryRow.active_categories),
    activeServices,
    activeProviderListings: toCount(listingRow.active_provider_listings),
  };
};

const SECTION_QUERIES = {
  users: async () => {
    const row = await first(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(u.status = 'ACTIVE'), 0) AS active,
              COALESCE(SUM(u.status = 'PENDING'), 0) AS pending,
              COALESCE(SUM(u.status = 'SUSPENDED'), 0) AS suspended,
              (SELECT COUNT(DISTINCT ur.user_id)
                 FROM user_roles ur
                 JOIN roles r ON r.id = ur.role_id AND r.role_key = 'CUSTOMER'
                 JOIN users cu ON cu.id = ur.user_id
                WHERE cu.status <> 'DELETED') AS customers
         FROM users u
        WHERE u.status <> 'DELETED'`
    );
    return {
      total: toCount(row.total),
      byStatus: { ACTIVE: toCount(row.active), PENDING: toCount(row.pending), SUSPENDED: toCount(row.suspended) },
      customers: toCount(row.customers),
    };
  },

  providers: () => roleHolders('SERVICE_PROVIDER'),
  riders: () => roleHolders('RIDER'),

  roleRequests: async () => {
    const keys = Object.keys(PROFILE_ROLES);
    const rows = await queryText(
      keys
        .map((key) => `SELECT ? AS role_key, COUNT(*) AS n FROM ${PROFILE_ROLES[key].table} WHERE ${PROFILE_ROLES[key].statusColumn} = 'PENDING'`)
        .join(' UNION ALL '),
      keys
    );
    const total = await first(
      `SELECT ${keys.map((key) => `(SELECT COUNT(*) FROM ${PROFILE_ROLES[key].table} WHERE ${PROFILE_ROLES[key].statusColumn} = 'PENDING')`).join(' + ')} AS n`
    );
    const byRole = {};
    for (const r of rows) byRole[r.role_key] = toCount(r.n);
    return { pending: toCount(total.n), byRole };
  },

  services: () => computeServicesSection(),

  // "Today" is the calendar day in the reporting time zone.
  serviceBookings: async () => {
    const offset = config.reporting.utcOffset;
    const today = periodParams(await periodFor(1, offset), offset);
    const row = await first(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(status = 'REQUESTED'), 0) AS pending,
              COALESCE(SUM(status IN ('ACCEPTED','IN_PROGRESS')), 0) AS in_progress,
              COALESCE(SUM(status = 'COMPLETED'), 0) AS completed,
              COALESCE(SUM(status IN ('CANCELLED','REJECTED')), 0) AS cancelled,
              COALESCE(SUM(status = 'DISPUTED'), 0) AS open_complaints,
              COALESCE(SUM(${inPeriod('created_at')}), 0) AS created_today,
              COALESCE(SUM(${inPeriod('scheduled_at')} AND status NOT IN ('CANCELLED','REJECTED')), 0) AS scheduled_today
         FROM service_bookings`,
      [...today, ...today]
    );
    return {
      total: toCount(row.total),
      pending: toCount(row.pending),
      inProgress: toCount(row.in_progress),
      completed: toCount(row.completed),
      cancelledOrRejected: toCount(row.cancelled),
      openComplaints: toCount(row.open_complaints),
      createdToday: toCount(row.created_today),
      scheduledToday: toCount(row.scheduled_today),
    };
  },


  products: async () => {
    const row = await first(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(status = 'ACTIVE'), 0) AS active,
              COALESCE(SUM(status = 'PENDING_APPROVAL'), 0) AS pending
         FROM products`
    );
    return { total: toCount(row.total), active: toCount(row.active), pendingApproval: toCount(row.pending) };
  },

  jobs: async () => {
    const row = await first(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(status = 'PUBLISHED'), 0) AS active,
              COALESCE(SUM(status = 'PENDING_APPROVAL'), 0) AS pending
         FROM jobs`
    );
    return { total: toCount(row.total), active: toCount(row.active), pendingApproval: toCount(row.pending) };
  },

  restaurants: async () => {
    const row = await first(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(approval_status = 'APPROVED'), 0) AS approved,
              COALESCE(SUM(approval_status = 'APPROVED' AND is_open = TRUE), 0) AS open_now,
              COALESCE(SUM(approval_status = 'PENDING'), 0) AS pending
         FROM restaurants`
    );
    return {
      total: toCount(row.total),
      approved: toCount(row.approved),
      openNow: toCount(row.open_now),
      pendingApproval: toCount(row.pending),
    };
  },

  foodOrders: async () => {
    const row = await first(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(status = 'DELIVERED'), 0) AS delivered,
              COALESCE(SUM(status = 'CANCELLED'), 0) AS cancelled,
              COALESCE(SUM(status IN ('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP')), 0) AS in_progress
         FROM food_orders`
    );
    return {
      total: toCount(row.total),
      inProgress: toCount(row.in_progress),
      delivered: toCount(row.delivered),
      cancelled: toCount(row.cancelled),
    };
  },

  shoppingOrders: async () => {
    const row = await first(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(order_status = 'DELIVERED'), 0) AS delivered,
              COALESCE(SUM(order_status IN ('CANCELLED','RETURNED')), 0) AS cancelled,
              COALESCE(SUM(order_status IN ('PLACED','CONFIRMED','PACKING','SHIPPED')), 0) AS in_progress
         FROM orders`
    );
    return {
      total: toCount(row.total),
      inProgress: toCount(row.in_progress),
      delivered: toCount(row.delivered),
      cancelledOrReturned: toCount(row.cancelled),
    };
  },

  payments: async () => {
    const statusRow = await first(
      `SELECT COUNT(*) AS total, ${PAYMENT_STATUSES.map((s) => `COALESCE(SUM(status = '${s}'), 0) AS \`${s}\``).join(', ')}
         FROM payments`
    );
    // Captured amounts, successful refunds and the net, per currency - all in SQL.
    const amounts = await queryText(
      `SELECT c.currency,
              CAST(c.collected AS DECIMAL(18,2)) AS collected,
              CAST(COALESCE(r.refunded, 0) AS DECIMAL(18,2)) AS refunded,
              CAST(c.collected - COALESCE(r.refunded, 0) AS DECIMAL(18,2)) AS net
         FROM (SELECT currency, SUM(amount) AS collected
                 FROM payments WHERE status IN (?) GROUP BY currency) c
         LEFT JOIN (SELECT p.currency, SUM(rf.amount) AS refunded
                      FROM refunds rf JOIN payments p ON p.id = rf.payment_id
                     WHERE rf.status = 'SUCCESS'
                     GROUP BY p.currency) r ON r.currency = c.currency
        ORDER BY c.currency`,
      [CAPTURED_PAYMENT_STATUSES]
    );
    const byStatus = {};
    for (const s of PAYMENT_STATUSES) byStatus[s] = toCount(statusRow[s]);
    const captured = await first('SELECT COUNT(*) AS n FROM payments WHERE status IN (?)', [CAPTURED_PAYMENT_STATUSES]);
    return {
      total: toCount(statusRow.total),
      captured: toCount(captured.n),
      byStatus,
      amounts: amounts.map((a) => ({ currency: a.currency, collected: a.collected, refunded: a.refunded, net: a.net })),
    };
  },

  // Platform revenue = commission recorded in the commissions table, per payment currency.
  revenue: async () => {
    const rows = await queryText(
      `SELECT p.currency, CAST(SUM(c.commission_amount) AS DECIMAL(18,2)) AS commission, COUNT(*) AS n
         FROM commissions c JOIN payments p ON p.id = c.payment_id
        GROUP BY p.currency
        ORDER BY p.currency`
    );
    return {
      source: 'commissions',
      commission: rows.map((r) => ({ currency: r.currency, amount: r.commission, records: toCount(r.n) })),
    };
  },

  recentActivity: async () => {
    const { items } = await listAuditLogs({ page: 1, pageSize: RECENT_ACTIVITY_LIMIT });
    // Only what the activity feed needs: no IP addresses, user agents or emails.
    return items.map((i) => ({
      id: i.id,
      action: i.action,
      targetType: i.targetType,
      createdAt: i.createdAt,
      admin: i.admin ? { fullName: i.admin.fullName } : null,
    }));
  },
};

const PENDING_APPROVAL_QUERIES = {
  ROLE_REQUESTS: async () => (await SECTION_QUERIES.roleRequests()).pending,
  SERVICE_LISTINGS: async () => toCount((await first("SELECT COUNT(*) AS n FROM service_listings WHERE status = 'PENDING_APPROVAL'")).n),
  PRODUCTS: async () => toCount((await first("SELECT COUNT(*) AS n FROM products WHERE status = 'PENDING_APPROVAL'")).n),
  JOBS: async () => toCount((await first("SELECT COUNT(*) AS n FROM jobs WHERE status = 'PENDING_APPROVAL'")).n),
  RESTAURANTS: async () => toCount((await first("SELECT COUNT(*) AS n FROM restaurants WHERE approval_status = 'PENDING'")).n),
  ADVERTISEMENTS: async () => toCount((await first("SELECT COUNT(*) AS n FROM advertisements WHERE status = 'PENDING_APPROVAL'")).n),
};

const getSummary = async (adminCtx) => {
  const sections = {};
  for (const [key, anyOf] of Object.entries(SUMMARY_ACCESS)) {
    if (canSee(adminCtx, anyOf)) sections[key] = await SECTION_QUERIES[key]();
  }
  const pendingApprovals = [];
  for (const [key, anyOf] of Object.entries(PENDING_APPROVAL_ACCESS)) {
    if (canSee(adminCtx, anyOf)) pendingApprovals.push({ key, count: await PENDING_APPROVAL_QUERIES[key]() });
  }
  if (pendingApprovals.length) sections.pendingApprovals = pendingApprovals;
  return { generatedAt: new Date().toISOString(), sections };
};

/* ------------------------------------------------------------------ */
/* Trends                                                              */
/* ------------------------------------------------------------------ */

// The first and last calendar day of the period, in the reporting offset.
const periodFor = async (days, offset) => {
  const row = await first(
    `SELECT DATE_FORMAT(DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', ?)) - INTERVAL ? DAY, '%Y-%m-%d') AS from_date,
            DATE_FORMAT(DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', ?)), '%Y-%m-%d') AS to_date`,
    [offset, days - 1, offset]
  );
  if (!row.from_date || !row.to_date) {
    throw new ApiError(500, 'The reporting time zone offset is not valid', undefined, 'INTERNAL_ERROR');
  }
  return { from: row.from_date, to: row.to_date };
};

// One row per calendar day of the period (a recursive CTE, supported by MariaDB 10.2.2+),
// so days without data come back as real zeros from SQL.
const DAYS_CTE = `WITH RECURSIVE days (d) AS (
    SELECT CAST(? AS DATE)
    UNION ALL
    SELECT d + INTERVAL 1 DAY FROM days WHERE d < CAST(? AS DATE)
  )`;

// Filter on the raw UTC column (index-friendly); bucket by the local calendar day.
const inPeriod = (dateExpr) =>
  `${dateExpr} >= CONVERT_TZ(CAST(? AS DATETIME), ?, '+00:00') AND ${dateExpr} < CONVERT_TZ(CAST(? AS DATE) + INTERVAL 1 DAY, ?, '+00:00')`;
const periodParams = ({ from, to }, offset) => [from, offset, to, offset];

/** Daily counts plus the period total, both from SQL. */
const countSeries = async ({ from, to }, offset, { source, dateExpr, where = '1 = 1', params = [] }) => {
  const rows = await queryText(
    `${DAYS_CTE}
     SELECT DATE_FORMAT(days.d, '%Y-%m-%d') AS date, COALESCE(t.n, 0) AS n
       FROM days
       LEFT JOIN (
         SELECT DATE(CONVERT_TZ(${dateExpr}, '+00:00', ?)) AS d, COUNT(*) AS n
           FROM ${source}
          WHERE ${where} AND ${inPeriod(dateExpr)}
          GROUP BY 1
       ) t ON t.d = days.d
      ORDER BY days.d`,
    [from, to, offset, ...params, ...periodParams({ from, to }, offset)]
  );
  const total = await first(`SELECT COUNT(*) AS n FROM ${source} WHERE ${where} AND ${inPeriod(dateExpr)}`, [
    ...params,
    ...periodParams({ from, to }, offset),
  ]);
  return { total: toCount(total.n), points: rows.map((r) => ({ date: r.date, count: toCount(r.n) })) };
};

/** Daily amounts per currency plus period totals per currency, both from SQL. */
const amountSeries = async ({ from, to }, offset, { source, dateExpr, amountExpr, currencyExpr, where = '1 = 1', params = [] }) => {
  const rows = await queryText(
    `${DAYS_CTE}
     SELECT DATE_FORMAT(days.d, '%Y-%m-%d') AS date, t.currency, t.amount
       FROM days
       LEFT JOIN (
         SELECT DATE(CONVERT_TZ(${dateExpr}, '+00:00', ?)) AS d, ${currencyExpr} AS currency,
                CAST(SUM(${amountExpr}) AS DECIMAL(18,2)) AS amount
           FROM ${source}
          WHERE ${where} AND ${inPeriod(dateExpr)}
          GROUP BY 1, 2
       ) t ON t.d = days.d
      ORDER BY days.d, t.currency`,
    [from, to, offset, ...params, ...periodParams({ from, to }, offset)]
  );
  const totals = await queryText(
    `SELECT ${currencyExpr} AS currency, CAST(SUM(${amountExpr}) AS DECIMAL(18,2)) AS amount
       FROM ${source}
      WHERE ${where} AND ${inPeriod(dateExpr)}
      GROUP BY 1
      ORDER BY 1`,
    [...params, ...periodParams({ from, to }, offset)]
  );
  const currencies = totals.map((t) => t.currency);
  // Reshape only (no arithmetic): one point per day, "0.00" where SQL returned no row.
  const byDate = new Map();
  for (const r of rows) {
    if (!byDate.has(r.date)) byDate.set(r.date, {});
    if (r.currency) byDate.get(r.date)[r.currency] = r.amount;
  }
  const points = [...byDate.entries()].map(([date, found]) => ({
    date,
    amounts: Object.fromEntries(currencies.map((c) => [c, found[c] ?? '0.00'])),
  }));
  return { currencies, totals: totals.map((t) => ({ currency: t.currency, amount: t.amount })), points };
};

const CAPTURED_WHERE = 'p.status IN (?)';

const TREND_QUERIES = {
  registrations: (period, offset) => countSeries(period, offset, { source: 'users', dateExpr: 'created_at' }),
  serviceBookings: (period, offset) => countSeries(period, offset, { source: 'service_bookings', dateExpr: 'created_at' }),
  shoppingOrders: (period, offset) => countSeries(period, offset, { source: 'orders', dateExpr: 'created_at' }),
  foodOrders: (period, offset) => countSeries(period, offset, { source: 'food_orders', dateExpr: 'created_at' }),
  // Captured payments, dated by when they were paid (or created, if paid_at is missing).
  payments: async (period, offset) => {
    const spec = {
      source: 'payments p',
      dateExpr: 'COALESCE(p.paid_at, p.created_at)',
      where: CAPTURED_WHERE,
      params: [CAPTURED_PAYMENT_STATUSES],
    };
    const counts = await countSeries(period, offset, spec);
    const money = await amountSeries(period, offset, { ...spec, amountExpr: 'p.amount', currencyExpr: 'p.currency' });
    const amountsByDate = new Map(money.points.map((p) => [p.date, p.amounts]));
    return {
      total: counts.total,
      currencies: money.currencies,
      totals: money.totals,
      points: counts.points.map((p) => ({ date: p.date, count: p.count, amounts: amountsByDate.get(p.date) ?? {} })),
    };
  },
  revenue: (period, offset) =>
    amountSeries(period, offset, {
      source: 'commissions c JOIN payments p ON p.id = c.payment_id',
      dateExpr: 'c.created_at',
      amountExpr: 'c.commission_amount',
      currencyExpr: 'p.currency',
    }),
};

const getTrends = async (adminCtx, { days }) => {
  const offset = config.reporting.utcOffset;
  const period = await periodFor(days, offset);
  const series = {};
  for (const [key, anyOf] of Object.entries(TREND_ACCESS)) {
    if (canSee(adminCtx, anyOf)) series[key] = await TREND_QUERIES[key](period, offset);
  }
  return { days, utcOffset: offset, from: period.from, to: period.to, series };
};

module.exports = { getSummary, getTrends, computeServicesSection, CAPTURED_PAYMENT_STATUSES };
