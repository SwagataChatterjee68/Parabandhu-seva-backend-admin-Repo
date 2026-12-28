// Profile photo and provider documents (services/upload.service.js, config/storage.js).
// NO DATABASE and no real storage: in-memory Prisma and storage, stubbed logins.
const http = require('http');
const express = require('express');
const sharp = require('sharp');
const assert = require('node:assert/strict');
const { test, describe, before } = require('node:test');

const PUB = '11111111-1111-4111-8111-000000000001';
const makePrisma = () => {
  const db = {
    user: { id: 1n, publicId: PUB, avatarUrl: null },
    profiles: [{ id: 71n, userId: 1n, verificationStatus: 'PENDING' }],
    documents: [],
    notifications: [],
  };
  let nextId = 1n;
  const hit = (where) => (d) =>
    Object.entries(where).every(([k, c]) => (c && typeof c === 'object' ? ('in' in c ? c.in.includes(d[k]) : d[k] !== c.not) : d[k] === c));
  db.prisma = {
    user: {
      findUnique: async ({ where }) => (where.id === db.user.id || where.publicId === db.user.publicId ? { ...db.user, providerProfile: db.profiles.find((p) => p.userId === 1n) || null } : null),
      update: async ({ data }) => Object.assign(db.user, data),
    },
    providerProfile: { findUnique: async ({ where }) => db.profiles.find((p) => p.userId === where.userId) || null },
    providerDocument: {
      findMany: async ({ where }) => db.documents.filter(hit(where)),
      findUnique: async ({ where }) => {
        const d = db.documents.find(hit(where));
        return d ? { ...d, provider: { userId: 1n } } : null;
      },
      deleteMany: async ({ where }) => (db.documents = db.documents.filter((d) => !hit(where)(d))),
      create: async ({ data }) => {
        const row = { id: nextId++, createdAt: new Date(), reviewedAt: null, ...data };
        db.documents.push(row);
        return row;
      },
      updateMany: async ({ where, data }) => {
        const rows = db.documents.filter(hit(where));
        rows.forEach((d) => Object.assign(d, data));
        return { count: rows.length };
      },
    },
    notification: { create: async ({ data }) => db.notifications.push(data) },
    userDevice: { findMany: async () => [] },
    $queryRaw: async () => [],
    $transaction: async (fn) => fn(db.prisma),
  };
  return db;
};
const makeStorage = () => {
  const files = new Map();
  return {
    files,
    assertReady: () => {},
    put: async (f) => void files.set(f.key, f),
    remove: async (key) => void files.delete(key),
    signedUrl: async (key, s) => `https://signed.test/${key}?s=${s}`,
    publicUrl: (key) => `https://files.test/${key}`,
    keyOf: (url) => (String(url || '').startsWith('https://files.test/') ? url.slice(19) : null),
  };
};

let currentDb = makePrisma();
let currentStorage = makeStorage();
require('../src/config/prisma').getPrisma = () => currentDb.prisma;
const storageConfig = require('../src/config/storage');
const { createStorage } = storageConfig;
storageConfig.getStorage = () => currentStorage;
const auditModule = require('../src/services/audit.service');
const audits = [];
auditModule.writeAuditLog = async (e) => void audits.push(e);
auditModule.tryWriteAuditLog = async (e) => void audits.push(e);
const auth = require('../src/middleware/auth');
const realUser = auth.authenticateUser;
const realAdmin = auth.authenticateAdmin;
auth.authenticateUser = (req, res, next) => {
  if (!req.get('X-Test-User')) return realUser(req, res, next);
  req.auth = { userId: req.get('X-Test-User'), userPublicId: PUB };
  return next();
};
auth.authenticateAdmin = (req, res, next) => {
  if (!req.get('X-Test-Admin')) return realAdmin(req, res, next);
  req.auth = { userId: 9 };
  req.admin = { adminUserId: 3, isSuperAdmin: false, permissions: req.get('X-Test-Admin').split(',') };
  return next();
};
const uploads = require('../src/services/upload.service');

let photo; // 1200 x 800 JPEG with GPS data
let png;
before(async () => {
  const image = () => sharp({ create: { width: 1200, height: 800, channels: 3, background: '#336699' } });
  photo = await image().withExif({ IFD0: { Make: 'SecretPhone' }, IFD3: { GPSLatitude: '22/1 34/1 0/1' } }).jpeg().toBuffer();
  png = await image().png().toBuffer();
});
const refuses = (promise, statusCode, errorCode) => assert.rejects(promise, (e) => e.statusCode === statusCode && e.errorCode === errorCode);
const deps = (db, storage, over = {}) => ({ prisma: db.prisma, storage, audit: async () => {}, pushToUser: () => {}, ...over });
const admin = { adminUserId: 3 };

describe('Photos', () => {
  test('are resized, saved as JPEG and lose hidden data', async () => {
    assert.ok((await sharp(photo).metadata()).exif);
    const square = await sharp(await uploads.toJpeg(photo, { size: 512, square: true })).metadata();
    assert.deepEqual([square.width, square.height, square.format, square.exif], [512, 512, 'jpeg', undefined]);
    const doc = await sharp(await uploads.toJpeg(png, { size: 2000 })).metadata();
    assert.deepEqual([doc.width, doc.height, doc.format], [1200, 800, 'jpeg'], 'never enlarged');
  });

  test('anything else is refused by its content', async () => {
    for (const bad of [undefined, {}, Buffer.alloc(3)]) await refuses(uploads.toJpeg(bad, { size: 512 }), 400, 'IMAGE_REQUIRED');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    for (const bad of [svg, Buffer.from('%PDF-1.7 not an image'), photo.subarray(0, 40)]) await refuses(uploads.toJpeg(bad, { size: 512 }), 400, 'INVALID_IMAGE');
  });
});

describe('Profile photo', () => {
  test('replaces the old file, but only a file of this user', async () => {
    const db = makePrisma();
    const storage = makeStorage();
    const first = await uploads.saveAvatar({ userId: 1, body: photo }, deps(db, storage));
    assert.equal(db.user.avatarUrl, first.avatarUrl);
    assert.ok(first.avatarUrl.startsWith(`https://files.test/avatars/${PUB}/`));
    assert.equal([...storage.files.values()][0].isPublic, true);
    await uploads.saveAvatar({ userId: 1, body: png }, deps(db, storage));
    assert.equal(storage.files.size, 1);

    for (const foreign of ['avatars/someone-else/a.jpg', 'provider-documents/x.jpg', `avatars/${PUB}/../someone-else/a.jpg`]) {
      storage.files.set(foreign, {});
      db.user.avatarUrl = `https://files.test/${foreign}`; // typed in by the user through PATCH /me
      await uploads.removeAvatar({ userId: 1 }, deps(db, storage));
      assert.ok(storage.files.has(foreign), foreign);
      assert.equal(db.user.avatarUrl, null);
    }
  });

  test('a storage or database failure leaves the old photo and no stray file', async () => {
    const db = makePrisma();
    db.user.avatarUrl = 'https://lh3.example/google.jpg';
    const down = { ...makeStorage(), put: async () => Promise.reject(new Error('down')) };
    await refuses(uploads.saveAvatar({ userId: 1, body: photo }, deps(db, down)), 502, 'STORAGE_FAILED');
    const storage = makeStorage();
    db.prisma.user.update = async () => Promise.reject(new Error('db'));
    await assert.rejects(uploads.saveAvatar({ userId: 1, body: photo }, deps(db, storage)), /db/);
    assert.equal(storage.files.size, 0);
    assert.equal(db.user.avatarUrl, 'https://lh3.example/google.jpg');
  });
});

describe('Provider documents', () => {
  test('private, one per type; replacing starts a new review and old decisions no longer apply', async () => {
    const db = makePrisma();
    const storage = makeStorage();
    const d = deps(db, storage);
    const one = (await uploads.saveDocument({ userId: 1, documentType: 'ID_FRONT', body: photo }, d)).document;
    await uploads.saveDocument({ userId: 1, documentType: 'SELFIE', body: photo }, d);
    assert.equal([...storage.files.values()].some((f) => f.isPublic), false);
    await uploads.decide({ documentId: one.id, decision: 'APPROVE', reviewerUserId: 9, admin }, d);
    const two = (await uploads.saveDocument({ userId: 1, documentType: 'ID_FRONT', body: png }, d)).document;
    assert.deepEqual([two.status, storage.files.size, db.documents.length], ['PENDING', 2, 2]);
    await refuses(uploads.decide({ documentId: one.id, decision: 'APPROVE', reviewerUserId: 9, admin }, d), 404, 'DOCUMENT_NOT_FOUND');
    const own = await uploads.listOwnDocuments({ userId: 1 }, d);
    assert.equal(own.items.length, 2);
    assert.doesNotMatch(JSON.stringify(own), /provider-documents|jpg/, 'the storage key is never returned');
    await refuses(uploads.saveDocument({ userId: 2, documentType: 'SELFIE', body: photo }, d), 403, 'PROVIDER_PROFILE_REQUIRED');
  });

  test('admin: audited one-minute link; decision notifies the provider once', async () => {
    const db = makePrisma();
    const log = [];
    const pushes = [];
    const d = deps(db, makeStorage(), { audit: async (e) => log.push(e), pushToUser: (m) => pushes.push(m) });
    const { document } = await uploads.saveDocument({ userId: 1, documentType: 'ID_BACK', body: photo }, d);
    const link = await uploads.linkForAdmin({ documentId: document.id, admin }, d);
    assert.match(link.url, /s=60$/);
    await assert.rejects(uploads.linkForAdmin({ documentId: document.id, admin }, { ...d, audit: async () => Promise.reject(new Error('audit down')) }), /audit down/);
    const reject = () => uploads.decide({ documentId: document.id, decision: 'REJECT', reviewerUserId: 9, note: 'Blurred', admin }, d);
    assert.equal((await reject()).document.status, 'REJECTED');
    await reject();
    assert.deepEqual(log.map((e) => e.action), ['PROVIDER_DOCUMENT_VIEWED', 'PROVIDER_DOCUMENT_REJECTED']);
    assert.equal(db.notifications.length, 1);
    assert.match(pushes[0].body, /not accepted.*Blurred/);
    assert.equal(db.documents[0].reviewedBy, 9n);
  });
});

describe('Storage client (local HTTP server)', () => {
  test('sends the file with the right access; links are signed; the secret never leaves', async () => {
    const seen = [];
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
        res.end();
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const endpoint = `http://127.0.0.1:${server.address().port}`;
      const s = createStorage({ endpoint, bucket: 'pbs', key: 'KEYID', secret: 'TOPSECRET', publicUrl: 'https://cdn.test/', forcePathStyle: true });
      await s.put({ key: 'avatars/a.jpg', body: Buffer.from('abc'), contentType: 'image/jpeg', isPublic: true });
      await s.put({ key: 'provider-documents/b.jpg', body: Buffer.from('def'), contentType: 'image/jpeg' });
      await s.remove('avatars/a.jpg');
      assert.deepEqual(seen.map((r) => [r.method, r.url.split('?')[0], r.headers['x-amz-acl']]), [
        ['PUT', '/pbs/avatars/a.jpg', 'public-read'],
        ['PUT', '/pbs/provider-documents/b.jpg', 'private'],
        ['DELETE', '/pbs/avatars/a.jpg', undefined],
      ]);
      assert.equal(seen[0].body.toString(), 'abc');
      const url = await s.signedUrl('provider-documents/b.jpg', 60);
      assert.match(url, /X-Amz-Expires=60/);
      assert.doesNotMatch(url + JSON.stringify(seen), /TOPSECRET/);
      assert.equal(s.keyOf(s.publicUrl('avatars/a.jpg')), 'avatars/a.jpg');
      assert.equal(s.keyOf('https://cdn.test.evil/avatars/a.jpg'), null);
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });

  test('without configuration: 503, and nothing of an account is mistaken for our file', async () => {
    const s = createStorage({ endpoint: '', bucket: '', key: '', secret: '', publicUrl: '' });
    assert.throws(() => s.assertReady(), (e) => e.statusCode === 503 && e.errorCode === 'UPLOADS_NOT_CONFIGURED');
    assert.equal(s.keyOf('https://lh3.example/a.jpg'), null);
    assert.equal(createStorage({ endpoint: 'https://blr1.digitaloceanspaces.com', bucket: 'pbs', key: 'k', secret: 's' }).publicUrl('a'), 'https://pbs.blr1.digitaloceanspaces.com/a');
  });
});

describe('HTTP routes', () => {
  const call = (server, method, path, { body, headers = {} } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path, agent: false, headers: { ...headers, ...(body ? { 'content-length': body.length } : {}) } }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
      });
      req.on('error', reject);
      req.end(body);
    });

  test('login, permission, upload, size limit and review', async () => {
    currentDb = makePrisma();
    currentStorage = makeStorage();
    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api', require('../src/routes'));
    app.use(require('../src/middleware/errorHandler'));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
      const user = { 'X-Test-User': '1' };
      const jpeg = { ...user, 'content-type': 'image/jpeg' };
      const reviewer = { 'X-Test-Admin': 'roles.review' };
      const docs = '/api/users/me/provider-documents';
      for (const [m, p] of [['PUT', '/api/users/me/avatar'], ['DELETE', '/api/users/me/avatar'], ['GET', docs], ['PUT', `${docs}/SELFIE`], ['GET', `/api/admin/users/${PUB}/provider-documents`], ['POST', '/api/admin/provider-documents/1/link'], ['POST', '/api/admin/provider-documents/1/decision']]) {
        assert.equal((await call(server, m, p)).status, 401, `${m} ${p}`);
      }
      assert.equal((await call(server, 'PUT', '/api/users/me/avatar', { headers: jpeg, body: photo })).status, 200);
      assert.equal((await call(server, 'PUT', '/api/users/me/avatar', { headers: user })).json.code, 'IMAGE_REQUIRED');
      const big = await call(server, 'PUT', '/api/users/me/avatar', { headers: jpeg, body: Buffer.alloc(5 * 1024 * 1024 + 1) });
      assert.deepEqual([big.status, big.json.code], [413, 'PAYLOAD_TOO_LARGE']);
      assert.equal((await call(server, 'PUT', `${docs}/PASSPORT`, { headers: jpeg, body: photo })).status, 400);
      const { id } = (await call(server, 'PUT', `${docs}/ID_FRONT`, { headers: jpeg, body: photo })).json.data.document;

      const link = `/api/admin/provider-documents/${id}/link`;
      assert.equal((await call(server, 'POST', link, { headers: { 'X-Test-Admin': 'users.view' } })).status, 403);
      assert.equal((await call(server, 'POST', link, { headers: reviewer })).status, 200);
      assert.equal(audits.at(-1).action, 'PROVIDER_DOCUMENT_VIEWED');
      const body = Buffer.from('{"decision":"APPROVE"}');
      const done = await call(server, 'POST', `/api/admin/provider-documents/${id}/decision`, { headers: { ...reviewer, 'content-type': 'application/json' }, body });
      assert.equal(done.json.data.document.status, 'APPROVED', JSON.stringify(done.json));
      assert.equal(currentDb.documents[0].reviewedBy, 9n);
      const list = await call(server, 'GET', `/api/admin/users/${PUB}/provider-documents`, { headers: reviewer });
      assert.deepEqual(list.json.data.items.map((d) => d.status), ['APPROVED']);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
