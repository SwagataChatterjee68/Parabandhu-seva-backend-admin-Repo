// Popular services, Trust page and Help page of the app's Local Services section
// (/api/services/popular|trust|help, /api/admin/settings/local-services-app), and the
// category icon. NO DATABASE: in-memory Prisma, header-driven admin login stub.
//
//   node --test tests/localServicesApp.test.js      (part of `npm run test:safe`)
const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');

// Login stub BEFORE the routers are loaded (they capture the middleware).
const auth = require('../src/middleware/auth');
const realAdmin = auth.authenticateAdmin;
auth.authenticateAdmin = async (req, res, next) => {
  const who = req.get('X-Test-Admin');
  if (!who) return realAdmin(req, res, next);
  req.admin = { adminUserId: 3, isSuperAdmin: who === 'super', permissions: who === 'services' ? ['services.approve'] : [] };
  return next();
};
let currentPrisma = {};
require('../src/config/prisma').getPrisma = () => currentPrisma;
require('../src/services/audit.service').tryWriteAuditLog = async () => {};

const service = require('../src/services/localServicesApp.service');
const { localServicesAppBody, popularQuery } = require('../src/validators/localServicesApp.validators');
const { createCategoryBody, updateCategoryBody } = require('../src/validators/adminService.validators');
const errorHandler = require('../src/middleware/errorHandler');

const id = (n) => `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`;
const TRUST = { title: 'Why trust us', content: 'We check every provider.\n\n## Verified\nApproved by our team.' };
const HELP = { phone: '98765 43210', whatsapp: '+919876543210', email: 'help@example.com', hours: '9 AM - 8 PM', faqs: [{ question: 'How to cancel?', answer: 'Open My Bookings.' }] };
const body = (over = {}) => ({ popularServiceIds: [], trust: null, help: null, expectedVersion: 'default', ...over });

// Services 1-4 are visible (names D, C, B, A), 5 is unpublished. `booked`: ids by bookings.
const makePrisma = ({ booked = [] } = {}) => {
  const category = { id: 2n, name: 'Home', slug: 'home', icon: 'cleaning', isActive: true };
  const services = [1, 2, 3, 4, 5].map((n) => ({ publicId: id(n), name: 'DCBAX'[n - 1], slug: `s-${n}`, status: 'ACTIVE', isPublished: n !== 5, category }));
  const db = { row: null, saves: 0 };
  const prisma = {
    db,
    services,
    serviceCatalog: {
      findMany: async ({ where, orderBy, take = Infinity }) => {
        const rows = services.filter(
          (s) => (!where.publicId?.in || where.publicId.in.includes(s.publicId)) && !where.publicId?.notIn?.includes(s.publicId) && (where.isPublished === undefined || s.isPublished === where.isPublished)
        );
        return (orderBy ? [...rows].sort((a, b) => a.name.localeCompare(b.name)) : rows).slice(0, take);
      },
    },
    platformSetting: {
      findUnique: async () => db.row,
      create: async ({ data }) => (db.row = { ...data, updatedAt: new Date(Date.UTC(2026, 11, 29, 9, 0, ++db.saves)) }),
      update: async ({ data }) => (db.row = { ...db.row, ...data, updatedAt: new Date(Date.UTC(2026, 11, 29, 9, 0, ++db.saves)) }),
    },
    $queryRaw: async (sql, limit) => (sql.join('').includes('service_bookings') ? booked.slice(0, limit).map((n) => ({ publicId: id(n) })) : []),
    $transaction: (fn) => fn(prisma),
  };
  return prisma;
};
const admin = { adminUserId: 3, isSuperAdmin: true };
const rejectsWith = (promise, status, code) => assert.rejects(promise, (e) => (assert.deepEqual([e.statusCode, e.errorCode], [status, code]), true));

describe('Validators', () => {
  test('content: limits, duplicate services, empty help is "not published"', () => {
    const parsed = localServicesAppBody.parse(body({ popularServiceIds: [id(1)], trust: TRUST, help: { ...HELP, whatsapp: '+91 98765-43210' } }));
    assert.equal(parsed.help.whatsapp, '+919876543210');
    assert.equal(localServicesAppBody.parse(body({ help: { phone: ' ', whatsapp: '', email: null, hours: '', faqs: [] } })).help, null);
    assert.deepEqual(localServicesAppBody.parse(body({ help: { phone: '1800 123 456' } })).help, { phone: '1800 123 456', whatsapp: null, email: null, hours: null, faqs: [] });
    for (const over of [
      { popularServiceIds: [id(1), id(1)] },
      { popularServiceIds: ['x'] },
      { popularServiceIds: Array.from({ length: 21 }, (_, n) => id(n)) },
      { trust: { title: 'Hi there', content: 'short' } },
      { help: { phone: 'call me' } },
      { help: { whatsapp: '9876543210' } },
      { help: { email: 'nope' } },
      { help: { faqs: [{ question: 'Why?', answer: ' ' }] } },
      { expectedVersion: undefined },
      { extra: 1 },
    ]) assert.equal(localServicesAppBody.safeParse(body(over)).success, false, JSON.stringify(over));
    assert.equal(popularQuery.parse({}).limit, 8);
    assert.equal(popularQuery.safeParse({ limit: '21' }).success, false);
  });

  test('category icon: known keys only; "" clears it; optional', () => {
    assert.equal(createCategoryBody.parse({ name: 'Cleaning', icon: 'cleaning' }).icon, 'cleaning');
    assert.equal(updateCategoryBody.parse({ icon: '' }).icon, null);
    assert.equal('icon' in updateCategoryBody.parse({ name: 'Cleaning' }), false);
    assert.equal(createCategoryBody.safeParse({ name: 'Cleaning', icon: 'rocket' }).success, false);
  });
});

describe('Popular services', () => {
  const names = async (prisma, query) => {
    const out = await service.getPopular(query, { prisma });
    return [out.source, out.items.map((s) => s.name).join('')];
  };
  const choose = (prisma, ...n) => service.update({ admin, data: body({ popularServiceIds: n.map(id) }) }, { prisma, audit: async () => {} });

  test('nothing chosen: most booked first, then by name', async () => {
    assert.deepEqual(await names(makePrisma({ booked: [2, 1] })), ['AUTOMATIC', 'CDAB']);
    assert.deepEqual(await names(makePrisma({ booked: [2, 1] }), { limit: 1 }), ['AUTOMATIC', 'C']);
    assert.deepEqual(await names(makePrisma()), ['AUTOMATIC', 'ABCD']);
  });

  test("chosen: the admin's order, hidden services left out, automatic when none is visible", async () => {
    const prisma = makePrisma();
    await choose(prisma, 3, 5, 1);
    assert.deepEqual(await names(prisma), ['SELECTED', 'BD']);
    assert.deepEqual((await service.getAdminView({ admin }, { prisma })).popularServices.map((s) => [s.name, s.visible]), [['B', true], ['X', false], ['D', true]]);
    const hidden = makePrisma();
    await choose(hidden, 5);
    assert.equal((await names(hidden))[0], 'AUTOMATIC');
    await rejectsWith(choose(makePrisma(), 99), 400, 'SERVICE_NOT_FOUND');
  });
});

describe('Saving', () => {
  test('stale save refused, unchanged save not audited, no text in the audit log', async () => {
    const prisma = makePrisma();
    const audits = [];
    const deps = { prisma, audit: async (e) => audits.push(e) };
    const save = (over) => service.update({ admin, data: localServicesAppBody.parse(body(over)) }, deps);
    const first = await save({ trust: TRUST, help: HELP });
    assert.deepEqual(first.changed, ['trust', 'help']);
    await rejectsWith(save({ trust: null }), 409, 'SETTINGS_CHANGED');
    assert.deepEqual((await save({ trust: TRUST, help: HELP, expectedVersion: first.version })).changed, []);
    assert.equal(audits.length, 1);
    assert.equal(JSON.stringify(audits).includes('98765'), false);
    assert.deepEqual((await save({ trust: null, help: HELP, expectedVersion: first.version })).changed, ['trust']);
    await rejectsWith(service.getTrust({ prisma }), 404, 'TRUST_NOT_PUBLISHED');
  });
});

describe('HTTP', () => {
  let server;
  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api', require('../src/routes'));
    app.use(errorHandler);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  });
  after(() => new Promise((resolve) => server.close(resolve)));
  const call = (method, path, { headers = {}, json } = {}) =>
    new Promise((resolve, reject) => {
      const payload = json ? JSON.stringify(json) : '';
      const options = { host: '127.0.0.1', port: server.address().port, method, path: `/api${path}`, agent: false };
      options.headers = { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
      const req = http.request(options, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
      });
      req.on('error', reject);
      req.end(payload);
    });

  test('the app reads what the Super Admin saved, without a login', async () => {
    currentPrisma = makePrisma();
    const path = '/admin/settings/local-services-app';
    for (const [page, code] of [['trust', 'TRUST_NOT_PUBLISHED'], ['help', 'HELP_NOT_PUBLISHED']]) {
      const res = await call('GET', `/services/${page}`);
      assert.deepEqual([res.status, res.body.code], [404, code]);
    }
    assert.equal((await call('GET', path)).status, 401);
    assert.equal((await call('GET', path, { headers: { 'X-Test-Admin': 'none' } })).status, 403);
    const view = await call('GET', path, { headers: { 'X-Test-Admin': 'services' } });
    assert.deepEqual([view.status, view.body.data.canEdit, view.body.data.version], [200, false, 'default']);
    const json = body({ popularServiceIds: [id(2)], trust: TRUST, help: HELP });
    assert.equal((await call('PUT', path, { headers: { 'X-Test-Admin': 'services' }, json })).body.code, 'SUPER_ADMIN_REQUIRED');
    const saved = await call('PUT', path, { headers: { 'X-Test-Admin': 'super' }, json });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));

    const popular = await call('GET', '/services/popular?limit=4');
    assert.deepEqual([popular.body.data.source, popular.body.data.items[0].name, popular.body.data.items[0].category.icon], ['SELECTED', 'C', 'cleaning']);
    const trust = await call('GET', '/services/trust');
    assert.deepEqual(trust.body.data.sections.map((s) => s.heading), [null, 'Verified']);
    const help = await call('GET', '/services/help');
    assert.deepEqual([help.body.data.phone, help.body.data.whatsappUrl, help.body.data.faqs.length], ['98765 43210', 'https://wa.me/919876543210', 1]);
    assert.equal('updatedBy' in help.body.data, false, 'no admin data in the app');
    assert.equal((await call('GET', '/services/popular?limit=0')).status, 400);
  });
});
