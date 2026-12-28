// Push notifications to one user's devices, and /api/users/me/devices.
// NO DATABASE and no Firebase: in-memory Prisma, injected sender, stubbed login.
const http = require('http');
const express = require('express');
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');

const makePrisma = ({ devices = [], sessions = [] } = {}) => {
  let nextId = 100n;
  const db = { devices: [...devices], sessions };
  const mine = (where) => (d) =>
    (where.userId === undefined || d.userId === where.userId) &&
    (where.id === undefined || (where.id.in ? where.id.in.includes(d.id) : d.id === where.id));
  db.prisma = {
    userDevice: {
      upsert: async ({ where, create, update }) => {
        const found = db.devices.find((d) => d.deviceToken === where.deviceToken);
        if (found) return Object.assign(found, update);
        const row = { id: nextId++, ...create };
        db.devices.push(row);
        return row;
      },
      findMany: async ({ where, skip = 0 }) =>
        db.devices
          .filter(mine(where))
          .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0) || Number(b.id - a.id))
          .slice(skip),
      deleteMany: async ({ where }) => {
        const gone = db.devices.filter(mine(where));
        db.devices = db.devices.filter((d) => !gone.includes(d));
        return { count: gone.length };
      },
    },
    authSession: {
      findFirst: async ({ where }) =>
        db.sessions.find((s) => s.userId === where.userId && s.sessionType === where.sessionType && !s.revokedAt && s.expiresAt > where.expiresAt.gt) || null,
    },
  };
  return db;
};

let current = makePrisma();
require('../src/config/prisma').getPrisma = () => current.prisma;
const auth = require('../src/middleware/auth');
const realAuth = auth.authenticateUser;
auth.authenticateUser = (req, res, next) => {
  if (!req.get('X-Test-User')) return realAuth(req, res, next);
  req.auth = { userId: req.get('X-Test-User') };
  return next();
};
const push = require('../src/services/push.service');
const errorHandler = require('../src/middleware/errorHandler');

const HOUR = 60 * 60 * 1000;
const live = (over = {}) => ({ userId: 1n, sessionType: 'APP', revokedAt: null, expiresAt: new Date(Date.now() + HOUR), ...over });
const token = (n) => `device-token-number-${String(n).padStart(4, '0')}`;
const message = { userId: 1n, title: 'T', body: 'B', data: { bookingId: 5, type: 'X' }, channelId: 'bookings' };

describe('sendToUser', () => {
  test("sends to all of the user's devices, with string data", async () => {
    const db = makePrisma({ devices: [1n, 1n, 2n].map((userId, i) => ({ id: BigInt(i + 1), userId, deviceToken: token(i + 1) })), sessions: [live()] });
    const sent = [];
    assert.equal(await push.sendToUser(message, { prisma: db.prisma, send: async (m) => sent.push(m) }), 2);
    assert.deepEqual(sent.map((m) => m.token).sort(), [token(1), token(2)]);
    assert.deepEqual(sent[0].data, { bookingId: '5', type: 'X' });
    assert.equal(sent[0].android.notification.channelId, 'bookings');
  });

  test('nothing is sent without a live app session', async () => {
    for (const sessions of [[], [live({ revokedAt: new Date() })], [live({ expiresAt: new Date(Date.now() - HOUR) })], [live({ sessionType: 'ADMIN' })]]) {
      const db = makePrisma({ devices: [{ id: 1n, userId: 1n, deviceToken: token(1) }], sessions });
      assert.equal(await push.sendToUser(message, { prisma: db.prisma, send: async () => assert.fail('sent') }), 0);
    }
  });

  test('a token Firebase no longer knows is deleted; other failures keep it; never throws', async () => {
    const db = makePrisma({ devices: [1, 2, 3].map((n) => ({ id: BigInt(n), userId: 1n, deviceToken: token(n) })), sessions: [live()] });
    const send = async (m) => {
      if (m.token === token(1)) throw Object.assign(new Error('gone'), { code: 'messaging/registration-token-not-registered' });
      if (m.token === token(2)) throw Object.assign(new Error('busy'), { code: 'messaging/server-unavailable' });
    };
    assert.equal(await push.sendToUser(message, { prisma: db.prisma, send }), 1);
    assert.deepEqual(db.devices.map((d) => d.id), [2n, 3n]);
    assert.equal(await push.sendToUser(message, { prisma: {}, send }), 0);
  });
});

describe('/api/users/me/devices', () => {
  const withServer = async (fn) => {
    const app = express();
    app.use(express.json());
    app.use('/api/users', require('../src/routes/user.routes'));
    app.use(errorHandler);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const call = (method, path, body, user) =>
      new Promise((resolve, reject) => {
        const payload = body ? JSON.stringify(body) : '';
        const headers = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...(user ? { 'X-Test-User': user } : {}) };
        const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path: `/api/users/me/devices${path}`, headers, agent: false }, (res) => {
          let text = '';
          res.on('data', (c) => (text += c));
          res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
        });
        req.on('error', reject);
        req.end(payload);
      });
    try {
      await fn(call);
    } finally {
      await new Promise((r) => server.close(r));
    }
  };

  test('register, refresh, change of account, remove', async () => {
    current = makePrisma();
    await withServer(async (call) => {
      const body = { deviceToken: token(1), deviceType: 'ANDROID' };
      const first = await call('POST', '', body, '1');
      assert.equal(first.status, 200, JSON.stringify(first.json));
      assert.equal(JSON.stringify(first.json).includes(token(1)), false, 'the token is not returned');
      const { id } = first.json.data.device;
      assert.equal((await call('POST', '', body, '1')).json.data.device.id, id);
      assert.equal((await call('POST', '', body, '2')).json.data.device.id, id);
      assert.deepEqual(current.devices.map((d) => d.userId), [2n], 'the token belongs to the last account only');
      const notMine = await call('DELETE', `/${id}`, undefined, '1');
      assert.deepEqual([notMine.status, notMine.json.code], [404, 'DEVICE_NOT_FOUND']);
      assert.equal((await call('DELETE', `/${id}`, undefined, '2')).status, 200);
      assert.equal(current.devices.length, 0);
    });
  });

  test('login required; invalid input is 400', async () => {
    current = makePrisma();
    await withServer(async (call) => {
      assert.equal((await call('POST', '', { deviceToken: token(1), deviceType: 'ANDROID' })).status, 401);
      for (const bad of [{}, { deviceToken: token(1) }, { deviceToken: 'short', deviceType: 'IOS' }, { deviceToken: token(1), deviceType: 'TV' }, { deviceToken: token(1), deviceType: 'IOS', userId: 9 }]) {
        assert.equal((await call('POST', '', bad, '1')).status, 400, JSON.stringify(bad));
      }
      assert.equal((await call('DELETE', '/abc', undefined, '1')).status, 400);
    });
    assert.equal(current.devices.length, 0);
  });

  test('only the most recent devices are kept', async () => {
    const db = makePrisma();
    for (let i = 0; i < push.MAX_DEVICES + 2; i += 1) await push.registerDevice({ userId: 1, deviceToken: token(i), deviceType: 'ANDROID' }, { prisma: db.prisma });
    assert.equal(db.devices.length, push.MAX_DEVICES);
    assert.equal(db.devices.some((d) => d.deviceToken === token(0)), false);
  });
});
