// Phase 5 Stage D - admin dashboard API:
//   GET /api/admin/dashboard/summary
//   GET /api/admin/dashboard/trends?days=7|30|90
// Permission filtering, validation, SQL correctness (via exact deltas, because
// other test files share this isolated test database) and time-zone bucketing.
// Every row inserted here lives only in the *_test database.
require('./helpers/setup');

const assert = require('node:assert/strict');
const crypto = require('crypto');
const { test, describe, before, after } = require('node:test');
const config = require('../src/config/env');
const { startApi } = require('./helpers/api');
const f = require('./helpers/factory');
const { SUMMARY_ACCESS, TREND_ACCESS, PENDING_APPROVAL_ACCESS } = require('../src/constants/dashboardAccess');

let api;
let superToken;
before(async () => {
  api = await startApi();
  await f.ensureSuperAdmin();
  const login = await f.adminLoginViaApi(api, f.SUPER_ADMIN.email, f.SUPER_ADMIN.password);
  assert.equal(login.res.status, 200, login.res.text);
  superToken = login.accessToken;
});
after(async () => {
  await api.close();
  await f.db.closePool();
});

const summary = async (token = superToken) => {
  const res = await api.get('/api/admin/dashboard/summary', { headers: f.bearer(token) });
  assert.equal(res.status, 200, res.text);
  return res.json.data;
};
const trends = async (days, token = superToken) => {
  const res = await api.get(`/api/admin/dashboard/trends${days ? `?days=${days}` : ''}`, { headers: f.bearer(token) });
  assert.equal(res.status, 200, res.text);
  return res.json.data;
};
const adminToken = async (permissions) => {
  const admin = await f.createAdmin({ permissions });
  const login = await f.adminLoginViaApi(api, admin.email);
  assert.equal(login.res.status, 200, login.res.text);
  return login.accessToken;
};

const cents = (amount) => Math.round(Number(amount) * 100);
const currencyRow = (list, currency) => list.find((a) => a.currency === currency) || null;
const pending = (s, key) => (s.sections.pendingApprovals || []).find((p) => p.key === key)?.count;

/* ---------------- test-only data builders (test database only) ---------------- */

const exec = (sql, params = []) => f.db.query(sql, params);
const insertId = async (sql, params) => (await f.db.pool.execute(sql, params))[0].insertId;

const createCategory = (type) =>
  insertId('INSERT INTO categories (category_type, name, slug) VALUES (?, ?, ?)', [type, `Test ${type}`, `test-${f.uniq()}`]);

const grantRole = (userId, roleKey) =>
  exec('INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE role_key = ?', [userId, roleKey]);

const createProvider = async (status, { withRole = status === 'APPROVED' } = {}) => {
  const u = await f.createUserDirect();
  const id = await insertId('INSERT INTO provider_profiles (user_id, verification_status) VALUES (?, ?)', [u.id, status]);
  if (withRole) await grantRole(u.id, 'SERVICE_PROVIDER');
  return { userId: u.id, providerId: id };
};

const createRider = async (status) => {
  const u = await f.createUserDirect();
  await exec("INSERT INTO rider_profiles (user_id, vehicle_type, verification_status) VALUES (?, 'BICYCLE', ?)", [u.id, status]);
  if (status === 'APPROVED') await grantRole(u.id, 'RIDER');
  return u;
};

const createService = async (providerId, categoryId, status) =>
  insertId(
    `INSERT INTO service_listings (provider_id, category_id, service_type, title, slug, description, status)
     VALUES (?, ?, 'LOCAL', 'Test service', ?, 'Test only', ?)`,
    [providerId, categoryId, `svc-${f.uniq()}`, status]
  );

const createSeller = async () => {
  const u = await f.createUserDirect();
  return insertId("INSERT INTO seller_profiles (user_id, business_name, verification_status) VALUES (?, 'Test Shop', 'APPROVED')", [u.id]);
};

const createProduct = (sellerId, categoryId, status) =>
  insertId(
    "INSERT INTO products (seller_id, category_id, name, slug, price, status) VALUES (?, ?, 'Test product', ?, 10.00, ?)",
    [sellerId, categoryId, `prd-${f.uniq()}`, status]
  );

const createEmployer = async () => {
  const u = await f.createUserDirect();
  return insertId("INSERT INTO employer_profiles (user_id, company_name, verification_status) VALUES (?, 'Test Co', 'APPROVED')", [u.id]);
};

const createJob = (employerId, status) =>
  insertId("INSERT INTO jobs (employer_id, title, description, job_type, status) VALUES (?, 'Test job', 'Test only', 'FULL_TIME', ?)", [
    employerId,
    status,
  ]);

const createRestaurant = async (approvalStatus, isOpen = false) => {
  const u = await f.createUserDirect();
  return insertId(
    "INSERT INTO restaurants (owner_id, name, address, city, approval_status, is_open) VALUES (?, 'Test Kitchen', 'Test address', 'Test City', ?, ?)",
    [u.id, approvalStatus, isOpen]
  );
};

const createFoodOrder = (customerId, restaurantId, status) =>
  insertId(
    `INSERT INTO food_orders (order_code, customer_id, restaurant_id, delivery_address_snapshot, subtotal, total_amount, status)
     VALUES (?, ?, ?, '{}', 100.00, 100.00, ?)`,
    [`FO-${f.uniq()}`.slice(0, 32), customerId, restaurantId, status]
  );

const createShoppingOrder = (customerId, status) =>
  insertId(
    `INSERT INTO orders (order_code, customer_id, shipping_address_snapshot, subtotal, total_amount, order_status)
     VALUES (?, ?, '{}', 50.00, 50.00, ?)`,
    [`OR-${f.uniq()}`.slice(0, 32), customerId, status]
  );

const createAd = (ownerId, status) =>
  insertId("INSERT INTO advertisements (owner_user_id, title, image_url, placement, status) VALUES (?, 'Test ad', 'https://test.example.com/a.png', 'HOME', ?)", [
    ownerId,
    status,
  ]);

// paidAtSql: an SQL expression for paid_at (default: now).
const createPayment = (userId, { amount, status, currency = 'INR', paidAtSql = 'UTC_TIMESTAMP(3)' }) =>
  insertId(
    `INSERT INTO payments (payment_code, user_id, purpose, reference_id, gateway, amount, currency, status, idempotency_key, paid_at)
     VALUES (?, ?, 'SHOPPING_ORDER', 1, 'test', ?, ?, ?, ?, ${paidAtSql})`,
    [`PAY-${f.uniq()}`.slice(0, 40), userId, amount, currency, status, crypto.randomUUID()]
  );

const createRefund = (paymentId, amount, status) =>
  insertId('INSERT INTO refunds (payment_id, amount, status) VALUES (?, ?, ?)', [paymentId, amount, status]);

const createCommission = (paymentId, gross, commission) =>
  insertId(
    'INSERT INTO commissions (payment_id, gross_amount, commission_percent_snapshot, commission_amount, net_amount) VALUES (?, ?, 10.00, ?, ?)',
    [paymentId, gross, commission, (Number(gross) - Number(commission)).toFixed(2)]
  );

/* ------------------------------------------------------------------ */

describe('Dashboard API: authentication and validation', () => {
  test('requires an admin access token (no token, or a mobile-app token -> 401)', async () => {
    assert.equal((await api.get('/api/admin/dashboard/summary')).status, 401);
    const u = await f.registerViaApi(api);
    const res = await api.get('/api/admin/dashboard/trends', { headers: f.bearer(u.accessToken) });
    assert.equal(res.status, 401);
  });

  test('a disabled admin is refused', async () => {
    const admin = await f.createAdmin({ permissions: ['users.view'] });
    const { accessToken } = await f.adminLoginViaApi(api, admin.email);
    await f.db.query("UPDATE admin_users SET status = 'DISABLED' WHERE id = ?", [admin.adminUserId]);
    const res = await api.get('/api/admin/dashboard/summary', { headers: f.bearer(accessToken) });
    assert.equal(res.status, 403);
  });

  test('summary accepts no query parameters', async () => {
    const res = await api.get('/api/admin/dashboard/summary?section=payments', { headers: f.bearer(superToken) });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'VALIDATION_ERROR');
  });

  test('trends accept only days=7, 30 or 90 (default 30)', async () => {
    for (const bad of ['14', '0', '-7', 'abc', '30.5', '9999', "30' OR 1=1"]) {
      const res = await api.get(`/api/admin/dashboard/trends?days=${encodeURIComponent(bad)}`, { headers: f.bearer(superToken) });
      assert.equal(res.status, 400, bad);
      assert.equal(res.json.code, 'VALIDATION_ERROR');
    }
    const unknown = await api.get('/api/admin/dashboard/trends?days=7&table=users', { headers: f.bearer(superToken) });
    assert.equal(unknown.status, 400);
    assert.equal((await trends()).days, 30);
    for (const days of [7, 30, 90]) assert.equal((await trends(days)).days, days);
  });
});

describe('Dashboard API: permission filtering (enforced by the backend)', () => {
  test('the Super Admin receives every section, approval queue and trend', async () => {
    const s = await summary();
    for (const key of Object.keys(SUMMARY_ACCESS)) assert.ok(key in s.sections, `section ${key}`);
    assert.deepEqual(
      s.sections.pendingApprovals.map((p) => p.key),
      Object.keys(PENDING_APPROVAL_ACCESS)
    );
    const t = await trends(7);
    assert.deepEqual(Object.keys(t.series).sort(), Object.keys(TREND_ACCESS).sort());
  });

  test('users.view only: user numbers, no money, no other modules', async () => {
    const token = await adminToken(['users.view']);
    const s = await summary(token);
    assert.deepEqual(Object.keys(s.sections), ['users']);
    const t = await trends(30, token);
    assert.deepEqual(Object.keys(t.series), ['registrations']);
    const raw = JSON.stringify({ s, t });
    for (const word of ['collected', 'commission', 'amounts', 'currency']) assert.ok(!raw.includes(word), word);
  });

  test('payments.view only: payments and revenue, nothing else', async () => {
    const token = await adminToken(['payments.view']);
    assert.deepEqual(Object.keys((await summary(token)).sections).sort(), ['payments', 'revenue']);
    assert.deepEqual(Object.keys((await trends(7, token)).series).sort(), ['payments', 'revenue']);
  });

  test('reports.view: platform counts, but never money, audit data or approval queues', async () => {
    const token = await adminToken(['reports.view']);
    const s = await summary(token);
    assert.deepEqual(
      Object.keys(s.sections).sort(),
      ['foodOrders', 'jobs', 'products', 'providers', 'restaurants', 'riders', 'services', 'shoppingOrders', 'users'].sort()
    );
    assert.deepEqual(Object.keys((await trends(7, token)).series).sort(), ['foodOrders', 'registrations', 'shoppingOrders']);
  });

  test('roles.review: role requests, providers, riders and the role-request queue only', async () => {
    const token = await adminToken(['roles.review']);
    const s = await summary(token);
    assert.deepEqual(Object.keys(s.sections).sort(), ['pendingApprovals', 'providers', 'riders', 'roleRequests']);
    assert.deepEqual(s.sections.pendingApprovals.map((p) => p.key), ['ROLE_REQUESTS']);
    assert.deepEqual((await trends(7, token)).series, {});
  });

  test('each module permission unlocks its own section and queue', async () => {
    const cases = [
      ['services.approve', ['services'], ['SERVICE_LISTINGS']],
      ['products.approve', ['products'], ['PRODUCTS']],
      ['jobs.manage', ['jobs'], ['JOBS']],
      ['restaurants.manage', ['restaurants'], ['RESTAURANTS']],
      ['ads.approve', [], ['ADVERTISEMENTS']],
      ['food_orders.view', ['foodOrders'], []],
      ['providers.manage', ['providers'], []],
      ['riders.manage', ['riders'], []],
      ['audit_logs.view', ['recentActivity'], []],
    ];
    for (const [permission, sections, queues] of cases) {
      const s = await summary(await adminToken([permission]));
      const expected = [...sections, ...(queues.length ? ['pendingApprovals'] : [])].sort();
      assert.deepEqual(Object.keys(s.sections).sort(), expected, permission);
      assert.deepEqual((s.sections.pendingApprovals || []).map((p) => p.key), queues, permission);
    }
  });

  test('an admin with no dashboard-related permission gets empty sections (not zeros)', async () => {
    const token = await adminToken(['wallets.adjust']);
    assert.deepEqual((await summary(token)).sections, {});
    assert.deepEqual((await trends(7, token)).series, {});
  });

  test('recent activity exposes no IP addresses, user agents or emails', async () => {
    const s = await summary();
    assert.ok(Array.isArray(s.sections.recentActivity));
    assert.ok(s.sections.recentActivity.length >= 1 && s.sections.recentActivity.length <= 8);
    for (const item of s.sections.recentActivity) {
      assert.deepEqual(Object.keys(item).sort(), ['action', 'admin', 'createdAt', 'id', 'targetType']);
      if (item.admin) assert.deepEqual(Object.keys(item.admin), ['fullName']);
    }
    assert.ok(s.sections.recentActivity.some((a) => a.action === 'ADMIN_LOGIN_SUCCESS'));
    // Newest first, like the audit log itself.
    const ids = s.sections.recentActivity.map((a) => a.id);
    assert.deepEqual(ids, [...ids].sort((a, b) => b - a));
  });

  test('reading the dashboard writes nothing to the audit log', async () => {
    const [{ n: before }] = await f.db.query('SELECT COUNT(*) AS n FROM admin_audit_logs');
    await summary();
    await trends(90);
    const [{ n: afterCount }] = await f.db.query('SELECT COUNT(*) AS n FROM admin_audit_logs');
    assert.equal(Number(afterCount), Number(before));
  });
});

describe('Dashboard API: summary numbers are exact (SQL)', () => {
  test('users, customers, providers, riders and role requests', async () => {
    const base = (await summary()).sections;

    await f.createUserDirect(); // active customer
    await f.createUserDirect({ status: 'PENDING' }); // pending customer
    await f.createUserDirect({ status: 'SUSPENDED', withCustomerRole: false });
    await f.createUserDirect({ status: 'DELETED' }); // never counted
    await createProvider('APPROVED'); // active provider
    await createProvider('APPROVED', { withRole: false }); // approved profile but no role -> not active
    await createProvider('PENDING'); // role request
    await createRider('APPROVED');
    await createRider('PENDING');

    const s = (await summary()).sections;
    // 8 non-deleted users were created (3 + 3 providers + 2 riders); each provider/rider is a customer too.
    assert.equal(s.users.total - base.users.total, 8);
    assert.equal(s.users.byStatus.ACTIVE - base.users.byStatus.ACTIVE, 6);
    assert.equal(s.users.byStatus.PENDING - base.users.byStatus.PENDING, 1);
    assert.equal(s.users.byStatus.SUSPENDED - base.users.byStatus.SUSPENDED, 1);
    assert.equal(s.users.customers - base.users.customers, 7);
    assert.equal(s.providers.active - base.providers.active, 1);
    assert.equal(s.providers.pendingApproval - base.providers.pendingApproval, 1);
    assert.equal(s.riders.active - base.riders.active, 1);
    assert.equal(s.riders.pendingApproval - base.riders.pendingApproval, 1);
    assert.equal(s.roleRequests.pending - base.roleRequests.pending, 2);
    assert.equal(s.roleRequests.byRole.SERVICE_PROVIDER - base.roleRequests.byRole.SERVICE_PROVIDER, 1);
    assert.equal(s.roleRequests.byRole.RIDER - base.roleRequests.byRole.RIDER, 1);
    // The total matches the role-request list endpoint exactly.
    const list = await api.get('/api/admin/role-requests?pageSize=1', { headers: f.bearer(superToken) });
    assert.equal(s.roleRequests.pending, list.json.data.pagination.total);
    assert.equal(
      s.roleRequests.pending,
      Object.values(s.roleRequests.byRole).reduce((a, b) => a + b, 0)
    );
  });

  test('services, products, jobs, restaurants, orders and approval queues', async () => {
    const base = await summary();
    const { providerId } = await createProvider('APPROVED');
    const serviceCat = await createCategory('SERVICE');
    const productCat = await createCategory('PRODUCT');
    await createService(providerId, serviceCat, 'PUBLISHED');
    await createService(providerId, serviceCat, 'PENDING_APPROVAL');
    await createService(providerId, serviceCat, 'DRAFT');
    const sellerId = await createSeller();
    await createProduct(sellerId, productCat, 'ACTIVE');
    await createProduct(sellerId, productCat, 'PENDING_APPROVAL');
    await createProduct(sellerId, productCat, 'PENDING_APPROVAL');
    const employerId = await createEmployer();
    await createJob(employerId, 'PUBLISHED');
    await createJob(employerId, 'CLOSED');
    await createJob(employerId, 'PENDING_APPROVAL');
    const open = await createRestaurant('APPROVED', true);
    await createRestaurant('APPROVED', false);
    await createRestaurant('PENDING');
    const customer = await f.createUserDirect();
    await createFoodOrder(customer.id, open, 'DELIVERED');
    await createFoodOrder(customer.id, open, 'PREPARING');
    await createFoodOrder(customer.id, open, 'CANCELLED');
    await createShoppingOrder(customer.id, 'DELIVERED');
    await createShoppingOrder(customer.id, 'SHIPPED');
    await createShoppingOrder(customer.id, 'RETURNED');
    await createAd(customer.id, 'PENDING_APPROVAL');
    await createAd(customer.id, 'APPROVED');

    const s = await summary();
    const d = (key, field) => s.sections[key][field] - base.sections[key][field];
    assert.deepEqual([d('services', 'total'), d('services', 'active'), d('services', 'pendingApproval')], [3, 1, 1]);
    assert.deepEqual([d('products', 'total'), d('products', 'active'), d('products', 'pendingApproval')], [3, 1, 2]);
    assert.deepEqual([d('jobs', 'total'), d('jobs', 'active'), d('jobs', 'pendingApproval')], [3, 1, 1]);
    assert.deepEqual(
      [d('restaurants', 'total'), d('restaurants', 'approved'), d('restaurants', 'openNow'), d('restaurants', 'pendingApproval')],
      [3, 2, 1, 1]
    );
    assert.deepEqual(
      [d('foodOrders', 'total'), d('foodOrders', 'delivered'), d('foodOrders', 'inProgress'), d('foodOrders', 'cancelled')],
      [3, 1, 1, 1]
    );
    assert.deepEqual(
      [d('shoppingOrders', 'total'), d('shoppingOrders', 'delivered'), d('shoppingOrders', 'inProgress'), d('shoppingOrders', 'cancelledOrReturned')],
      [3, 1, 1, 1]
    );
    assert.equal(pending(s, 'SERVICE_LISTINGS') - pending(base, 'SERVICE_LISTINGS'), 1);
    assert.equal(pending(s, 'PRODUCTS') - pending(base, 'PRODUCTS'), 2);
    assert.equal(pending(s, 'JOBS') - pending(base, 'JOBS'), 1);
    assert.equal(pending(s, 'RESTAURANTS') - pending(base, 'RESTAURANTS'), 1);
    assert.equal(pending(s, 'ADVERTISEMENTS') - pending(base, 'ADVERTISEMENTS'), 1);
    assert.equal(pending(s, 'ROLE_REQUESTS'), s.sections.roleRequests.pending);
  });

  test('payments, refunds and commission revenue are summed per currency in SQL', async () => {
    const base = (await summary()).sections;
    const u = await f.createUserDirect();
    const paid = await createPayment(u.id, { amount: '100.00', status: 'SUCCESS' });
    const refunded = await createPayment(u.id, { amount: '50.25', status: 'REFUNDED' });
    await createPayment(u.id, { amount: '30.00', status: 'FAILED' }); // never captured
    await createPayment(u.id, { amount: '20.00', status: 'PENDING', paidAtSql: 'NULL' });
    const usd = await createPayment(u.id, { amount: '10.10', status: 'SUCCESS', currency: 'USD' });
    await createRefund(refunded, '50.25', 'SUCCESS');
    await createRefund(paid, '5.00', 'REQUESTED'); // not completed -> not subtracted
    await createCommission(paid, '100.00', '12.50');
    await createCommission(usd, '10.10', '1.01');

    const s = (await summary()).sections;
    assert.equal(s.payments.total - base.payments.total, 5);
    assert.equal(s.payments.captured - base.payments.captured, 3);
    assert.equal(s.payments.byStatus.FAILED - base.payments.byStatus.FAILED, 1);
    assert.equal(s.payments.byStatus.PENDING - base.payments.byStatus.PENDING, 1);

    const inr = currencyRow(s.payments.amounts, 'INR');
    const inrBase = currencyRow(base.payments.amounts, 'INR') || { collected: '0', refunded: '0', net: '0' };
    assert.equal(cents(inr.collected) - cents(inrBase.collected), 15025);
    assert.equal(cents(inr.refunded) - cents(inrBase.refunded), 5025);
    assert.equal(cents(inr.net) - cents(inrBase.net), 10000);
    assert.match(inr.collected, /^\d+\.\d{2}$/, 'money is a 2-decimal string');
    const usdRow = currencyRow(s.payments.amounts, 'USD');
    const usdBase = currencyRow(base.payments.amounts, 'USD') || { collected: '0' };
    assert.equal(cents(usdRow.collected) - cents(usdBase.collected), 1010);

    const rev = currencyRow(s.revenue.commission, 'INR');
    const revBase = currencyRow(base.revenue.commission, 'INR') || { amount: '0', records: 0 };
    assert.equal(cents(rev.amount) - cents(revBase.amount), 1250);
    assert.equal(rev.records - revBase.records, 1);
    assert.equal(cents(currencyRow(s.revenue.commission, 'USD').amount) - cents((currencyRow(base.revenue.commission, 'USD') || { amount: '0' }).amount), 101);
    assert.equal(s.revenue.source, 'commissions');
  });
});

describe('Dashboard API: trends', () => {
  const isConsecutive = (points) =>
    points.every((p, i) => i === 0 || Date.parse(`${p.date}T00:00:00Z`) - Date.parse(`${points[i - 1].date}T00:00:00Z`) === 86400000);

  test('one point per calendar day, oldest first, ending today in the reporting offset', async () => {
    for (const days of [7, 30, 90]) {
      const t = await trends(days);
      assert.equal(t.utcOffset, config.reporting.utcOffset);
      for (const key of ['registrations', 'shoppingOrders', 'foodOrders', 'payments']) {
        const points = t.series[key].points;
        assert.equal(points.length, days, `${key} ${days}`);
        assert.equal(points[0].date, t.from);
        assert.equal(points.at(-1).date, t.to);
        assert.ok(isConsecutive(points), key);
        assert.ok(points.every((p) => Number.isInteger(p.count) && p.count >= 0));
        assert.equal(t.series[key].total, points.reduce((a, p) => a + p.count, 0), `${key} total = sum of days`);
      }
      assert.equal(t.series.revenue.points.length, days);
    }
  });

  test('new registrations, orders, payments and commission land on today', async () => {
    const base = (await trends(7)).series;
    const u = await f.createUserDirect();
    const restaurant = await createRestaurant('APPROVED', true);
    await createFoodOrder(u.id, restaurant, 'PLACED');
    await createShoppingOrder(u.id, 'PLACED');
    const p = await createPayment(u.id, { amount: '200.00', status: 'SUCCESS' });
    await createPayment(u.id, { amount: '999.00', status: 'FAILED' }); // not captured -> not in the trend
    await createCommission(p, '200.00', '20.00');

    const t = (await trends(7)).series;
    const today = (s) => s.points.at(-1);
    assert.equal(today(t.registrations).count - today(base.registrations).count, 2); // customer + restaurant owner
    assert.equal(today(t.foodOrders).count - today(base.foodOrders).count, 1);
    assert.equal(today(t.shoppingOrders).count - today(base.shoppingOrders).count, 1);
    assert.equal(today(t.payments).count - today(base.payments).count, 1);
    assert.equal(cents(today(t.payments).amounts.INR) - cents(today(base.payments).amounts.INR || '0'), 20000);
    assert.equal(cents(today(t.revenue).amounts.INR) - cents(today(base.revenue).amounts.INR || '0'), 2000);
    assert.ok(t.payments.currencies.includes('INR'));
    const total = currencyRow(t.revenue.totals, 'INR');
    assert.equal(cents(total.amount) - cents((currencyRow(base.revenue.totals, 'INR') || { amount: '0' }).amount), 2000);
  });

  test('days are counted in the reporting offset (+05:30), not in UTC', async () => {
    const t = await trends(7);
    const before = t.series.registrations;
    // 00:10 local time on the first day of the period = the previous evening in UTC.
    // 23:59 local time on the day BEFORE the period must not be counted at all.
    const offset = config.reporting.utcOffset;
    const insertAt = async (localDateTimeSql, params) => {
      const u = await f.createUserDirect();
      await f.db.query(`UPDATE users SET created_at = CONVERT_TZ(${localDateTimeSql}, ?, '+00:00') WHERE id = ?`, [...params, offset, u.id]);
    };
    await insertAt('CAST(? AS DATETIME) + INTERVAL 10 MINUTE', [t.from]);
    await insertAt('CAST(? AS DATETIME) - INTERVAL 1 MINUTE', [t.from]);

    const after = (await trends(7)).series.registrations;
    assert.equal(after.points[0].count - before.points[0].count, 1, 'first local day gained exactly one');
    assert.equal(after.total - before.total, 1, 'the user before the period is excluded');
  });

  test('older payments appear in the 90-day view but not in the 30-day view', async () => {
    const base30 = (await trends(30)).series.payments;
    const base90 = (await trends(90)).series.payments;
    const u = await f.createUserDirect();
    await createPayment(u.id, { amount: '75.00', status: 'SUCCESS', paidAtSql: 'UTC_TIMESTAMP(3) - INTERVAL 45 DAY' });
    const t30 = (await trends(30)).series.payments;
    const t90 = (await trends(90)).series.payments;
    assert.equal(t30.total - base30.total, 0);
    assert.equal(t90.total - base90.total, 1);
    const inr = (s) => cents((currencyRow(s.totals, 'INR') || { amount: '0' }).amount);
    assert.equal(inr(t90) - inr(base90), 7500);
    assert.equal(inr(t30) - inr(base30), 0);
  });
});

describe('Configuration safety', () => {
  test('an invalid REPORTING_UTC_OFFSET stops the API from starting', () => {
    const saved = config.reporting.utcOffset;
    try {
      for (const bad of ['IST', '05:30', '+5:30', "+05:30'; DROP TABLE users;--"]) {
        config.reporting.utcOffset = bad;
        assert.throws(() => config.assertRuntimeConfig(), /REPORTING_UTC_OFFSET/, bad);
      }
      config.reporting.utcOffset = '-04:00';
      assert.doesNotThrow(() => config.assertRuntimeConfig());
    } finally {
      config.reporting.utcOffset = saved;
    }
  });
});
