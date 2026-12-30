// Profile photo and provider documents (services/upload.service.js, config/storage.js).
// NO DATABASE and no real storage: in-memory Prisma and storage, stubbed logins.
const http = require('http');
const { Readable } = require('stream');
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
    open: async (key) => {
      if (!files.has(key)) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
      return { stream: Readable.from([files.get(key).body]), length: files.get(key).body.length };
    },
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
const { removeUnusedFile } = require('../src/services/fileStore.service');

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
    assert.ok([...storage.files.keys()].every((k) => k.startsWith('provider-documents/')), 'never in the folder that /api/files can read');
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
  test('private files without any public setting; links are signed; the secret never leaves', async () => {
    const seen = [];
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
        if (req.method === 'GET' && req.url.includes('missing')) return res.writeHead(404, { 'content-type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>');
        return res.end(req.method === 'GET' ? 'photo' : undefined);
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      // The dashboard also shows the endpoint with the bucket name behind it.
      const endpoint = `http://127.0.0.1:${server.address().port}/pbs`;
      const s = createStorage({ endpoint, bucket: 'pbs', key: 'KEYID', secret: 'TOPSECRET', publicApiUrl: 'https://api.test/api/' });
      s.assertReady({ withAddress: true });
      await s.put({ key: 'avatars/a.jpg', body: Buffer.from('abc'), contentType: 'image/jpeg' });
      await s.put({ key: 'provider-documents/b.jpg', body: Buffer.from('def'), contentType: 'image/jpeg' });
      await s.remove('avatars/a.jpg');
      assert.deepEqual(seen.map((r) => [r.method, r.url.split('?')[0], r.headers['x-amz-acl']]), [
        ['PUT', '/pbs/avatars/a.jpg', undefined],
        ['PUT', '/pbs/provider-documents/b.jpg', undefined],
        ['DELETE', '/pbs/avatars/a.jpg', undefined],
      ]);
      assert.equal(seen[0].body.toString(), 'abc');
      assert.match(seen[0].headers.authorization, /\/auto\/s3\//);
      const { stream, length } = await s.open('avatars/c.jpg');
      assert.equal(length, 5);
      assert.equal(Buffer.concat(await stream.toArray()).toString(), 'photo');
      await refuses(uploads.openAvatar({ userPublicId: PUB, fileId: 'missing' }, { storage: s }), 404, 'FILE_NOT_FOUND');
      const url = await s.signedUrl('provider-documents/b.jpg', 60);
      assert.match(url, /X-Amz-Expires=60/);
      assert.doesNotMatch(url + JSON.stringify(seen), /TOPSECRET/);
      assert.equal(s.publicUrl('avatars/a.jpg'), 'https://api.test/api/files/avatars/a.jpg');
      assert.equal(s.keyOf(s.publicUrl('avatars/a.jpg')), 'avatars/a.jpg');
      assert.equal(s.keyOf('https://api.test.evil/api/files/avatars/a.jpg'), null);
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });

  test('without configuration: 503, and nothing of an account is mistaken for our file', async () => {
    const off = (s, need) => assert.throws(() => s.assertReady(need), (e) => e.statusCode === 503 && e.errorCode === 'UPLOADS_NOT_CONFIGURED');
    const none = createStorage({ endpoint: '', bucket: '', key: '', secret: '' });
    off(none);
    assert.equal(none.keyOf('https://lh3.example/a.jpg'), null);
    const r2 = { endpoint: 'https://acc.r2.cloudflarestorage.com', bucket: 'pbs', key: 'k', secret: 's', requirePublicHttps: true };
    off(createStorage({ ...r2, endpoint: 'not an address' }));
    // Live server without a usable own address: documents work, profile photos wait.
    for (const publicApiUrl of ['', 'http://localhost:5000', 'https://localhost', 'http://api.test', 'api.test']) {
      const s = createStorage({ ...r2, publicApiUrl });
      s.assertReady();
      off(s, { withAddress: true });
    }
    createStorage({ ...r2, publicApiUrl: 'https://api.test' }).assertReady({ withAddress: true });
    createStorage({ ...r2, publicApiUrl: 'http://localhost:5000', requirePublicHttps: false }).assertReady({ withAddress: true });
  });
});

describe('Profile photos (/api/files, the real app)', () => {
  test('shows a photo without a login; no address reaches a provider document', async () => {
    currentStorage = makeStorage();
    const file = 'aaaaaaaa-1111-4111-8111-111111111111';
    const body = Buffer.from('jpeg bytes');
    currentStorage.files.set(`avatars/${PUB}/${file}.jpg`, { body });
    currentStorage.files.set(`provider-documents/${file}.jpg`, { body: Buffer.from('ID CARD') });
    const opened = [];
    const { open } = currentStorage;
    currentStorage.open = (key) => (opened.push(key), open(key));
    const server = require('../src/app').listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    // http.request sends the path as it is (no "../" clean-up as in a browser).
    const get = (path) =>
      new Promise((resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port: server.address().port, path, agent: false }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
          })
          .on('error', reject);
      });
    try {
      const ok = await get(`/api/files/avatars/${PUB}/${file}.jpg`);
      assert.deepEqual([ok.status, ok.text, ok.headers['content-type'], ok.headers['content-length']], [200, 'jpeg bytes', 'image/jpeg', '10']);
      assert.equal(ok.headers['cache-control'], 'private, max-age=604800');
      assert.equal(ok.headers['cross-origin-resource-policy'], 'cross-origin', 'the admin panel is on another address');
      assert.equal(ok.headers['x-content-type-options'], 'nosniff');
      currentStorage.files.set(`notice-files/${file}.pdf`, { body: Buffer.from('%PDF-') });
      currentStorage.files.set(`service-images/${file}.jpg`, { body });
      const pdf = await get(`/api/files/notice-files/${file}.pdf`);
      assert.deepEqual([pdf.status, pdf.text, pdf.headers['content-type']], [200, '%PDF-', 'application/pdf']);
      assert.equal((await get(`/api/files/service-images/${file}.jpg`)).headers['content-type'], 'image/jpeg');
      const gone = await get(`/api/files/avatars/${PUB}/${PUB.replace(/^./, 'b')}.jpg`);
      assert.deepEqual([gone.status, JSON.parse(gone.text).code, gone.headers['cache-control']], [404, 'FILE_NOT_FOUND', 'no-store']);
      opened.length = 0;
      for (const path of [
        `provider-documents/${file}.jpg`,
        `avatars/../provider-documents/${file}.jpg`,
        `avatars/..%2Fprovider-documents/${file}.jpg`,
        `avatars/${PUB}/..%2F..%2Fprovider-documents%2F${file}.jpg`,
        `avatars/%2e%2e/provider-documents/${file}.jpg`,
        `avatars/provider-documents/${file}.jpg`,
        `avatars/${PUB}/${file}`,
        `avatars/${PUB}/`,
        `service-images/..%2Fprovider-documents%2F${file}.jpg`,
        `notice-files/..%2Fprovider-documents%2F${file}.jpg`,
        `service-images/${file}.pdf`,
        'avatars',
        '',
      ]) {
        const res = await get(`/api/files/${path}`);
        assert.ok([400, 404].includes(res.status), `${path}: ${res.status}`);
        assert.equal(res.text.includes('ID CARD'), false);
      }
      assert.deepEqual(opened, [], 'storage was never asked');
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

describe('Files uploaded in the admin panel', () => {
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n');
  const png = () => sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#2a7' } }).png().toBuffer();

  test('service picture becomes a smaller JPEG; a notice takes a PDF or a picture', async () => {
    const storage = makeStorage();
    const image = await uploads.saveServiceImage({ body: await png() }, { storage });
    assert.match(image.url, /\/service-images\/[0-9a-f-]{36}\.jpg$/);
    const meta = await sharp(storage.files.get(storage.keyOf(image.url)).body).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ['jpeg', 1200, 600]);
    const pdf = await uploads.saveNoticeFile({ body: PDF }, { storage });
    assert.match(pdf.url, /\/notice-files\/[0-9a-f-]{36}\.pdf$/);
    const saved = storage.files.get(storage.keyOf(pdf.url));
    assert.deepEqual([saved.contentType, saved.body.equals(PDF)], ['application/pdf', true]);
    assert.match((await uploads.saveNoticeFile({ body: await png() }, { storage })).url, /\.jpg$/);
    const count = storage.files.size;
    await refuses(uploads.saveServiceImage({ body: PDF }, { storage }), 400, 'INVALID_IMAGE');
    for (const body of [{}, Buffer.from('<html><script>alert(1)</script></html>'), Buffer.from('%PDF-1.4 cut off')]) {
      await refuses(uploads.saveNoticeFile({ body }, { storage }), 400, 'INVALID_FILE');
    }
    assert.equal(storage.files.size, count);
  });

  test('an old file is deleted only when it is ours, public and unused', async () => {
    const storage = makeStorage();
    const { url } = await uploads.saveNoticeFile({ body: PDF }, { storage });
    const id = 'aaaaaaaa-1111-4111-8111-111111111111';
    for (const key of [`provider-documents/${id}.jpg`, `avatars/${PUB}/${id}.jpg`]) {
      storage.files.set(key, { body: PDF });
      await removeUnusedFile(storage.publicUrl(key), async () => 0, { storage });
    }
    await removeUnusedFile('https://example.com/a.pdf', async () => 0, { storage });
    await removeUnusedFile(url, async () => 1, { storage });
    await removeUnusedFile(url, async () => Promise.reject(new Error('database')), { storage });
    assert.equal(storage.files.size, 3);
    await removeUnusedFile(url, async () => 0, { storage });
    assert.equal(storage.files.size, 2);
  });

  test('replacing or deleting a notice deletes its old file; keeping it does not', async () => {
    const notices = require('../src/services/govtNotices.service');
    const storage = makeStorage();
    const first = await uploads.saveNoticeFile({ body: PDF }, { storage });
    const second = await uploads.saveNoticeFile({ body: PDF }, { storage });
    let row = { id: 5n, publicId: PUB, title: 'T', organization: 'O', scope: 'CENTRAL', stateName: null, noticeType: 'OTHER', status: 'DRAFT', attachmentUrl: first.url, createdAt: new Date(), updatedAt: new Date() };
    const prisma = {
      govtJobNotice: {
        findUnique: async () => ({ ...row }),
        update: async ({ data }) => ({ ...(row = { ...row, ...data }) }),
        delete: async () => (row = { ...row, attachmentUrl: null }),
        count: async ({ where }) => Number(row.attachmentUrl === where.attachmentUrl),
      },
    };
    const deps = { prisma, storage, audit: async () => {} };
    await notices.update({ publicId: PUB, data: { title: 'New title' } }, deps);
    assert.equal(storage.files.size, 2);
    await notices.update({ publicId: PUB, data: { attachmentUrl: second.url } }, deps);
    assert.deepEqual([...storage.files.keys()], [storage.keyOf(second.url)]);
    await notices.remove({ publicId: PUB }, deps);
    assert.equal(storage.files.size, 0);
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
