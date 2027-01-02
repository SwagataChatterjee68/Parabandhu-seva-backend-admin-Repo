// Legal Services Phase 4: settings and locks, file encryption, malware scan, practice areas,
// advocate onboarding, admin review and the approval check.
// NO DATABASE, no real storage, no real scanner: in-memory Prisma and storage, a fake clamd
// on this computer, recorded mysql2 statements, and header-driven login stubs.
process.env.LEGAL_PUBLIC_ACCESS_ALLOWED = '';
require('./helpers/setup');
const { PUB, makeDb, makeStorage } = require('./helpers/legalDb');
const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const assert = require('node:assert/strict');
const { test, describe, before, after, beforeEach } = require('node:test');

const cleanScanner = () => ({ configured: true, scan: async () => ({ engine: 'ClamAV 1.4.1/27500', scannedAt: new Date() }), selfTest: async () => {} });

// ---- Login stubs, before the routers are loaded --------------------------------------------
let current = makeDb();
let currentStorage = makeStorage();
let currentScanner = cleanScanner();
require('../src/config/prisma').getPrisma = () => current.prisma;
require('../src/config/storage').getStorage = () => currentStorage;
require('../src/services/legal/malwareScan').getScanner = () => currentScanner;
const auth = require('../src/middleware/auth');
const realUser = auth.authenticateUser;
const realAdmin = auth.authenticateAdmin;
auth.authenticateUser = (req, res, next) => {
  if (!req.get('X-Test-User')) return realUser(req, res, next);
  req.auth = { userId: Number(req.get('X-Test-User')), userPublicId: PUB };
  return next();
};
auth.authenticateAdmin = (req, res, next) => {
  const who = req.get('X-Test-Admin');
  if (!who) return realAdmin(req, res, next);
  req.auth = { userId: 9 };
  req.admin = { adminUserId: 3, isSuperAdmin: who === 'super', permissions: who.split(',') };
  return next();
};

const config = require('../src/config/env');
const legalCrypto = require('../src/services/legal/legalCrypto');
const { createScanner, isPrivateAddress, testSignature } = require('../src/services/legal/malwareScan');
const settings = require('../src/services/legal/legalSettings.store');
const practiceAreas = require('../src/services/legal/practiceArea.service');
const profiles = require('../src/services/legal/advocateProfile.service');
const documents = require('../src/services/legal/advocateDocument.service');
const { missingItems } = require('../src/services/legal/onboarding.rules');
const roleRequests = require('../src/services/admin/roleRequests.service');

const KEY1 = `1:${Buffer.alloc(32, 7).toString('base64')}`;
const KEY2 = `2:${Buffer.alloc(32, 8).toString('base64')}`;
const PRINT1 = { version: 1, fingerprint: legalCrypto.fingerprintOf(Buffer.alloc(32, 7)) };
const PRINT2 = { version: 2, fingerprint: legalCrypto.fingerprintOf(Buffer.alloc(32, 8)) };
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\nCONFIDENTIAL TEXT\n%%EOF\n');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const ALL_CONFIRMED = { keyBackupsChecked: true, fileBackupWorking: true, retentionAndNoticeApproved: true };
const OPINION = {
  lawyerName: 'C. Example', lawyerEnrolmentNo: 'WB/9/2001', opinionDate: '2027-01-02', documentReference: 'OP-1', outcome: 'ALLOWED',
  features: ['DIRECTORY', 'BOOKING'], topics: ['C1', 'C2', 'C3', 'C5'], conditions: 'None', approvedBy: 'Owner',
};
const admin = { adminUserId: 3, isSuperAdmin: true };
const refuses = (promise, statusCode, errorCode, missing) =>
  assert.rejects(promise, (e) => {
    assert.deepEqual([e.statusCode, e.errorCode], [statusCode, errorCode], e.stack);
    if (missing) assert.deepEqual(e.details.missing, missing);
    return true;
  });
const store = (db, over) => void (db.setting = { settingValue: JSON.stringify({ ...settings.DEFAULTS, ...over }), updatedAt: new Date(), updatedByAdminId: 3n });
const openUploads = (db) => store(db, { uploadsEnabled: true, documentKeyFingerprints: [PRINT1], uploadConfirmations: ALL_CONFIRMED });
const setup = (over = {}) => {
  const db = makeDb();
  openUploads(db);
  const storage = makeStorage();
  return { db, storage, deps: { prisma: db.prisma, storage, scanner: cleanScanner(), documentKeys: KEY1, pushToUser: () => {}, ...over } };
};

// -------------------------------------------------------------------------------------------
describe('Encryption', () => {
  const deps = { documentKeys: `${KEY1},${KEY2}` };

  test('the newest key encrypts; each file opens only with its own key, iv and tag', () => {
    const one = legalCrypto.encrypt(PDF, [PRINT1, PRINT2], deps);
    const two = legalCrypto.encrypt(PDF, [PRINT1, PRINT2], deps);
    assert.equal(one.keyVersion, 2);
    assert.deepEqual([one.iv.length, one.authTag.length, one.body.length], [12, 16, PDF.length]);
    assert.notDeepEqual(one.iv, two.iv, 'a new iv every time');
    assert.equal(one.body.includes('CONFIDENTIAL'), false);
    assert.deepEqual(legalCrypto.decrypt(one, [PRINT1, PRINT2], deps), PDF);
    const old = legalCrypto.encrypt(PDF, [PRINT1], { documentKeys: KEY1 });
    assert.deepEqual(legalCrypto.decrypt(old, [PRINT1, PRINT2], deps), PDF, 'after a key rotation');
    const changed = Buffer.from(one.body);
    changed[3] ^= 1;
    for (const bad of [{ ...one, body: changed }, { ...one, authTag: two.authTag }, { ...one, keyVersion: 1 }, { ...one, authTag: one.authTag.subarray(0, 4) }]) {
      assert.throws(() => legalCrypto.decrypt(bad, [PRINT1, PRINT2], deps));
    }
  });

  test('no key, an invalid setting, or a fingerprint that is missing or different: 503, never unencrypted', () => {
    const off = (recorded, documentKeys) => assert.throws(() => legalCrypto.encrypt(PDF, recorded, { documentKeys }), (e) => e.statusCode === 503 && e.errorCode === 'UPLOADS_NOT_CONFIGURED');
    off([PRINT1], '');
    off([], KEY1);
    off([{ version: 1, fingerprint: PRINT2.fingerprint }], KEY1);
    off([PRINT1], `${KEY1},${KEY2}`); // the new key was not recorded yet
    for (const bad of [`${KEY1},2:short`, `${KEY1},${KEY1}`, '0:' + KEY1.slice(2), '70000:' + KEY1.slice(2), KEY1.slice(2)]) assert.equal(legalCrypto.parseKeys(bad).size, 0, bad);
    assert.deepEqual(legalCrypto.describeKeys({ documentKeys: KEY1 }), [PRINT1]);
    assert.equal(JSON.stringify(legalCrypto.describeKeys({ documentKeys: KEY1 })).includes(KEY1.slice(2, 12)), false);
  });
});

describe('Malware scan (fake clamd on this computer)', () => {
  const NOW = Date.parse('2027-01-04T12:00:00Z');
  const servers = [];
  after(() => servers.forEach((s) => s.close()));
  // Parses the real INSTREAM format and answers like clamd.
  const fakeClamd = async ({ version = 'ClamAV 1.4.1/27500/Mon Jan  4 09:20:00 2027', reply } = {}) => {
    const received = [];
    const server = net.createServer((socket) => {
      let data = Buffer.alloc(0);
      socket.on('error', () => {});
      socket.on('data', (chunk) => {
        data = Buffer.concat([data, chunk]);
        if (data.toString('latin1', 0, 9) === 'zVERSION\0') return void socket.end(`${version}\0`);
        if (data.toString('latin1', 0, 10) !== 'zINSTREAM\0') return undefined;
        const parts = [];
        for (let at = 10; at + 4 <= data.length; ) {
          const size = data.readUInt32BE(at);
          if (size === 0) {
            const file = Buffer.concat(parts);
            received.push(file);
            if (reply === null) return undefined; // never answers
            return void socket.end(`${reply || (file.equals(testSignature()) ? 'stream: Eicar-Test-Signature FOUND' : 'stream: OK')}\0`);
          }
          if (at + 4 + size > data.length) return undefined;
          parts.push(data.subarray(at + 4, at + 4 + size));
          at += 4 + size;
        }
        return undefined;
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    return { received, options: { host: '127.0.0.1', port: server.address().port, timeoutMs: 400, now: () => NOW } };
  };
  const unavailable = (promise) => refuses(promise, 503, 'SCAN_UNAVAILABLE');

  test('sends the whole file and accepts only a clean answer', async () => {
    const clamd = await fakeClamd();
    const scanner = createScanner(clamd.options);
    const big = crypto.randomBytes(200 * 1024);
    const result = await scanner.scan(big);
    assert.deepEqual([result.engine, result.scannedAt.getTime()], ['ClamAV 1.4.1/27500', NOW]);
    assert.ok(clamd.received[0].equals(big));
    await refuses(scanner.scan(testSignature()), 422, 'FILE_REJECTED');
    await scanner.selfTest();
  });

  test('old definitions, odd answers, no answer, no server, no setting: always refused', async () => {
    for (const version of ['ClamAV 1.4.1/27490/Fri Jan  1 09:20:00 2027', 'ClamAV 1.4.1', 'ClamAV 1.4.1/27500/Mon Jan 11 09:20:00 2027', 'hello']) {
      const clamd = await fakeClamd({ version });
      await unavailable(createScanner(clamd.options).scan(PDF));
      assert.equal(clamd.received.length, 0, 'the file is not sent');
    }
    for (const reply of ['INSTREAM size limit exceeded. ERROR', 'OK', null]) await unavailable(createScanner((await fakeClamd({ reply })).options).scan(PDF));
    await unavailable(createScanner((await fakeClamd({ reply: 'stream: OK' })).options).selfTest());
    await unavailable(createScanner({ host: '127.0.0.1', port: 1, timeoutMs: 400 }).scan(PDF));
    const none = createScanner({ host: '', port: 3310 });
    assert.equal(none.configured, false);
    await unavailable(none.scan(PDF));
    assert.equal(config.legal.scanner.host, '', 'tests never have a real scanner');
  });

  test('limits parallel scans; a file is sent only to a private address', async () => {
    const clamd = await fakeClamd({ reply: null });
    const scanner = createScanner({ ...clamd.options, maxParallel: 1 });
    const first = scanner.scan(PDF);
    await unavailable(scanner.scan(PDF));
    await unavailable(first);
    const other = await fakeClamd();
    const asked = [];
    await unavailable(createScanner({ ...other.options, isAllowed: (a) => asked.push(a) && false }).scan(PDF));
    assert.deepEqual([asked, other.received.length], [['127.0.0.1'], 0], 'the connected address is checked and nothing is sent');
    for (const ok of ['127.0.0.1', '::1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '::ffff:10.0.0.1', 'fd00::1']) assert.equal(isPrivateAddress(ok), true, ok);
    for (const no of ['8.8.8.8', '172.32.0.1', '::ffff:8.8.8.8', '2001:db8::1', '', undefined, 'localhost']) assert.equal(isPrivateAddress(no), false, String(no));
  });

  test('the source files do not contain the test signature itself', () => {
    for (const f of ['../src/services/legal/malwareScan.js', './legalOnboarding.test.js']) assert.equal(fs.readFileSync(path.join(__dirname, f)).includes(testSignature()), false);
  });
});

describe('Settings and locks', () => {
  const body = (over = {}) => ({ ...settings.DEFAULTS, expectedVersion: 'default', ...over });
  const save = (db, over, deps = {}) => settings.update({ admin, data: body(over) }, { prisma: db.prisma, storage: makeStorage(), scanner: cleanScanner(), documentKeys: '', ...deps });

  test('everything is off without a row, and with any stored value that is not valid', async () => {
    const db = makeDb();
    const deps = { prisma: db.prisma, storage: makeStorage(), scanner: cleanScanner(), documentKeys: KEY1, publicAccessAllowed: true };
    const allOff = async () => {
      const c = await settings.publicConfig(deps);
      assert.deepEqual([c.directoryEnabled, c.bookingEnabled, c.uploadsEnabled], [false, false, false]);
      for (const f of ['directory', 'booking']) await refuses(settings.assertFeatureOpen(f, deps), 404, 'LEGAL_SERVICES_DISABLED');
      await refuses(settings.assertUploadsOpen(deps), 503, 'UPLOADS_DISABLED');
    };
    await allOff();
    for (const bad of ['{', '[]', 'null', '{"directoryEnabled":"true"}', '{"bookingEnabled":true,"minLeadMinutes":0}', '{"uploadsEnabled":true,"other":1}']) {
      db.setting = { settingValue: bad, updatedAt: new Date(), updatedByAdminId: null };
      await allOff();
    }
  });

  test('directory and booking: a stored "true" opens nothing unless BOTH locks are open', async () => {
    const db = makeDb();
    const state = async (over, publicAccessAllowed = true) => {
      store(db, { directoryEnabled: true, bookingEnabled: true, legalOpinion: OPINION, consentVersion: '2027-01', ...over });
      const { gates } = await settings.load({ prisma: db.prisma, publicAccessAllowed, now: () => new Date('2027-02-01T00:00:00Z') });
      return [gates.directory, gates.booking].map((g) => (g.open ? 'open' : g.missing.join()));
    };
    assert.deepEqual(await state({}), ['open', 'open'], 'complete');
    assert.deepEqual(await state({}, false), ['SERVER_LOCK', 'SERVER_LOCK']);
    assert.deepEqual(await state({}, 'true'), ['SERVER_LOCK', 'SERVER_LOCK'], 'only the boolean true');
    assert.deepEqual(await state({}, null), ['SERVER_LOCK', 'SERVER_LOCK'], 'the server default is closed');
    assert.deepEqual(await state({ legalOpinion: null }), ['LEGAL_OPINION', 'LEGAL_OPINION']);
    assert.deepEqual(await state({ legalOpinion: { ...OPINION, features: ['DIRECTORY'] } }), ['open', 'OPINION_FEATURE']);
    for (const outcome of ['NOT_ALLOWED', 'UNCLEAR']) assert.deepEqual(await state({ legalOpinion: { ...OPINION, outcome } }), ['OPINION_OUTCOME', 'OPINION_OUTCOME']);
    for (const t of ['C1', 'C2', 'C3', 'C5']) assert.deepEqual(await state({ legalOpinion: { ...OPINION, topics: OPINION.topics.filter((x) => x !== t) } }), ['OPINION_TOPICS', 'OPINION_TOPICS']);
    assert.deepEqual(await state({ legalOpinion: { ...OPINION, opinionDate: '2027-02-02' } }), ['OPINION_DATE', 'OPINION_DATE']);
    assert.deepEqual(await state({ consentVersion: 'draft' }), ['APPROVED_TERMS', 'APPROVED_TERMS']);
  });

  test('the server lock accepts only the word "true"', () => {
    const script = "process.stdout.write(String(require('./src/config/env').legal.publicAccessAllowed))";
    const values = ['true', ' TRUE ', '', '1', 'yes', 'on', 'false', 'treu'];
    const run = (value) => spawnSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: { ...process.env, LEGAL_PUBLIC_ACCESS_ALLOWED: value } }).stdout;
    assert.deepEqual(values.map(run), ['true', 'true', ...Array(6).fill('false')]);
  });

  test('saving refuses a switch whose conditions are missing and changes nothing', async () => {
    const db = makeDb();
    await refuses(save(db, { directoryEnabled: true }), 409, 'LEGAL_OPINION_REQUIRED', ['SERVER_LOCK', 'LEGAL_OPINION', 'APPROVED_TERMS']);
    await refuses(save(db, { bookingEnabled: true, legalOpinion: OPINION, consentVersion: '2027-01' }), 409, 'LEGAL_OPINION_REQUIRED', ['SERVER_LOCK']);
    const uploads = { uploadsEnabled: true, documentKeyFingerprints: [PRINT1], uploadConfirmations: ALL_CONFIRMED };
    await refuses(save(db, uploads), 409, 'UPLOAD_REQUIREMENTS_NOT_MET', ['ENCRYPTION_KEY']);
    await refuses(save(db, { ...uploads, documentKeyFingerprints: [] }, { documentKeys: KEY1 }), 409, 'UPLOAD_REQUIREMENTS_NOT_MET', ['KEY_FINGERPRINT']);
    await refuses(save(db, { ...uploads, uploadConfirmations: settings.DEFAULTS.uploadConfirmations }, { documentKeys: KEY1 }), 409, 'UPLOAD_REQUIREMENTS_NOT_MET', ['KEY_BACKUPS_CHECKED', 'FILE_BACKUP_WORKING', 'RETENTION_AND_NOTICE_APPROVED']);
    await refuses(save(db, uploads, { documentKeys: KEY1, scanner: { configured: false } }), 409, 'UPLOAD_REQUIREMENTS_NOT_MET', ['SCANNER']);
    await refuses(save(db, uploads, { documentKeys: KEY1, scanner: { configured: true, selfTest: async () => Promise.reject(new Error('down')) } }), 409, 'UPLOAD_REQUIREMENTS_NOT_MET', ['SCANNER_TEST']);
    await refuses(save(db, uploads, { documentKeys: KEY1, storage: { assertReady: () => { throw new Error('no'); } } }), 409, 'UPLOAD_REQUIREMENTS_NOT_MET', ['FILE_STORAGE']);
    assert.deepEqual([db.setting, db.audits], [null, []]);
    const view = await save(db, uploads, { documentKeys: KEY1 });
    assert.equal(view.gates.uploads.open, true);
  });

  test('saves with an audit entry; old versions and a failing audit log are refused', async () => {
    const db = makeDb();
    const view = await save(db, { minLeadMinutes: 60 });
    assert.deepEqual([view.changed, view.settings.minLeadMinutes, view.source], [['minLeadMinutes'], 60, 'stored']);
    assert.equal(db.audits[0].action, 'LEGAL_SETTINGS_UPDATED');
    assert.deepEqual(JSON.parse(db.audits[0].metadata), { changed: ['minLeadMinutes'], before: { minLeadMinutes: 120 }, after: { minLeadMinutes: 60 } });
    assert.ok(db.queries.some((q) => /platform_settings.*FOR UPDATE/.test(q)));
    await refuses(save(db, { minLeadMinutes: 90 }), 409, 'SETTINGS_CHANGED');
    assert.deepEqual((await save(db, { minLeadMinutes: 60, expectedVersion: view.version })).changed, []);
    db.auditDown = true;
    await assert.rejects(save(db, { minLeadMinutes: 90, expectedVersion: view.version }), /audit down/);
    assert.equal(JSON.parse(db.setting.settingValue).minLeadMinutes, 60, 'not saved without its audit entry');
  });
});

describe('Onboarding', () => {
  const COMPLETE = {
    stateBarCouncil: 'Bar Council of West Bengal', enrolledOn: '2015-08-20', languages: ['bn', 'en'], city: 'Bankura', district: 'Bankura',
    state: 'West Bengal', offersOnline: true,
  };

  const requirements = settings.DEFAULTS.documentRequirements;
  test('rules: every required item, and documents for the applicant and for approval', () => {
    const profile = { fullName: 'A', barRegistrationNo: '1', stateBarCouncil: 'B', enrolledOn: new Date(), city: 'C', district: 'D', state: 'S', offersPhone: true };
    const docs = (a, b) => [{ documentType: 'BAR_COUNCIL_ID', status: a }, { documentType: 'ID_PROOF', status: b }];
    const check = (p, documentsList, n = 1, o) => missingItems({ profile: { ...profile, ...p }, practiceAreaCount: n, documents: documentsList, requirements }, o);
    assert.deepEqual(check({}, docs('APPROVED', 'APPROVED'), 1, { forApproval: true }), []);
    assert.deepEqual(check({}, docs('PENDING', 'REJECTED')), ['ID_PROOF']);
    assert.deepEqual(check({}, docs('PENDING', 'REJECTED'), 5, { forApproval: true }), ['BAR_COUNCIL_ID', 'ID_PROOF']);
    assert.deepEqual(check({ offersPhone: false }, docs('PENDING', 'PENDING'), 6), ['PRACTICE_AREAS', 'CONSULTATION_TYPE']);
    assert.deepEqual(check({ offersInPerson: true, officeAddress: '  ' }, docs('PENDING', 'PENDING')), ['OFFICE_ADDRESS']);
    assert.deepEqual(missingItems({ profile: {}, practiceAreaCount: 0, documents: [], requirements }), [
      'FULL_NAME', 'BAR_REGISTRATION_NO', 'STATE_BAR_COUNCIL', 'ENROLLED_ON', 'PRACTICE_AREAS', 'CITY', 'DISTRICT', 'STATE', 'CONSULTATION_TYPE', 'BAR_COUNCIL_ID', 'ID_PROOF',
    ]);
  });

  test('the documents are configurable; the Bar Council document always stays required', async () => {
    const { db, deps } = setup();
    const need = (over) => store(db, { uploadsEnabled: true, documentKeyFingerprints: [PRINT1], uploadConfirmations: ALL_CONFIRMED, documentRequirements: over });
    const state = async () => {
      const view = await profiles.getOnboarding({ userId: 1 }, deps);
      return [view.missing.filter((m) => /^(BAR_COUNCIL_ID|ID_|CERT)/.test(m)), view.documentTypes.map((d) => `${d.documentType}${d.required ? '!' : ''}`)];
    };
    assert.deepEqual(await state(), [['BAR_COUNCIL_ID', 'ID_PROOF'], ['BAR_COUNCIL_ID!', 'ID_PROOF!', 'CERTIFICATE_OF_PRACTICE']]);
    need({ ...requirements, CERTIFICATE_OF_PRACTICE: 'REQUIRED' });
    assert.deepEqual((await state())[0], ['BAR_COUNCIL_ID', 'ID_PROOF', 'CERTIFICATE_OF_PRACTICE']);
    assert.ok((await profiles.getForReview({ userPublicId: PUB }, deps)).missingForApproval.includes('CERTIFICATE_OF_PRACTICE'));
    need({ ...requirements, ID_PROOF: 'OFF' });
    assert.deepEqual((await state())[1], ['BAR_COUNCIL_ID!', 'CERTIFICATE_OF_PRACTICE']);
    await refuses(documents.save({ userId: 1, documentType: 'ID_PROOF', body: PDF }, deps), 409, 'DOCUMENT_NOT_ACCEPTED');
    await documents.save({ userId: 1, documentType: 'CERTIFICATE_OF_PRACTICE', body: PDF }, deps);
    need({ BAR_COUNCIL_ID: 'REQUIRED' }); // saved before a new type was added: it gets its default
    assert.equal((await state())[1].length, 3);
    for (const bad of [{ ...requirements, BAR_COUNCIL_ID: 'OPTIONAL' }, { ...requirements, OTHER: 'REQUIRED' }, { ...requirements, ID_PROOF: true }]) {
      assert.equal(settings.settingsBody.safeParse({ ...settings.DEFAULTS, expectedVersion: 'default', documentRequirements: bad }).success, false);
    }
  });

  test('details and areas are saved under the profile lock; the older text column follows', async () => {
    const { db, deps } = setup();
    let view = await profiles.saveProfile({ userId: 1, data: COMPLETE }, deps);
    assert.deepEqual(view.missing, ['PRACTICE_AREAS', 'BAR_COUNCIL_ID', 'ID_PROOF']);
    assert.deepEqual([view.profile.enrolledOn, view.profile.languages, view.profile.consultationFee], ['2015-08-20', ['bn', 'en'], '500.00']);
    view = await profiles.savePracticeAreas({ userId: 1, practiceAreaIds: [5, 3] }, deps);
    assert.deepEqual(view.practiceAreas.map((a) => a.id), [5, 3]);
    assert.equal(db.profiles[0].practiceArea, 'Family, Civil');
    assert.equal(db.queries.filter((q) => /advocate_profiles.*FOR UPDATE/.test(q)).length, 2);
    await refuses(profiles.savePracticeAreas({ userId: 1, practiceAreaIds: [3, 9] }, deps), 400, 'PRACTICE_AREA_UNAVAILABLE');
    assert.equal(db.links.length, 2, 'the old choice stays');
    db.areas[0].isActive = false;
    db.areas[1].isActive = false;
    assert.ok((await profiles.getOnboarding({ userId: 1 }, deps)).missing.includes('PRACTICE_AREAS'), 'areas switched off later do not count');
    await refuses(profiles.getOnboarding({ userId: 2 }, deps), 404, 'ADVOCATE_APPLICATION_NOT_FOUND');
  });

  test('suspended: read only. Approved: registration locked, nothing required can be removed', async () => {
    const { db, deps } = setup();
    await profiles.saveProfile({ userId: 1, data: COMPLETE }, deps);
    db.profiles[0].verificationStatus = 'APPROVED';
    await refuses(profiles.saveProfile({ userId: 1, data: { enrolledOn: '2016-01-01' } }, deps), 409, 'REGISTRATION_LOCKED');
    await profiles.saveProfile({ userId: 1, data: { enrolledOn: '2015-08-20', city: 'Kolkata' } }, deps);
    await refuses(profiles.saveProfile({ userId: 1, data: { city: null } }, deps), 409, 'PROFILE_INCOMPLETE', ['CITY']);
    await refuses(profiles.saveProfile({ userId: 1, data: { offersInPerson: true } }, deps), 409, 'PROFILE_INCOMPLETE', ['OFFICE_ADDRESS']);
    assert.deepEqual([db.profiles[0].city, db.profiles[0].offersInPerson], ['Kolkata', false]);
    db.profiles[0].verificationStatus = 'SUSPENDED';
    for (const change of [profiles.saveProfile({ userId: 1, data: { city: 'X' } }, deps), profiles.savePracticeAreas({ userId: 1, practiceAreaIds: [3] }, deps), documents.save({ userId: 1, documentType: 'ID_PROOF', body: PDF }, deps)]) {
      await refuses(change, 403, 'ROLE_SUSPENDED');
    }
  });

  test('changed registration details send an approved Bar Council ID back for review', async () => {
    const { db, deps } = setup();
    await documents.save({ userId: 1, documentType: 'BAR_COUNCIL_ID', body: PDF }, deps);
    await documents.save({ userId: 1, documentType: 'ID_PROOF', body: PDF }, deps);
    db.documents.forEach((d) => (d.status = 'APPROVED'));
    await profiles.saveProfile({ userId: 1, data: { city: 'Bankura' } }, deps);
    assert.deepEqual(db.documents.map((d) => d.status), ['APPROVED', 'APPROVED']);
    await profiles.saveProfile({ userId: 1, data: { stateBarCouncil: 'Another Council' } }, deps);
    assert.deepEqual(db.documents.map((d) => d.status), ['PENDING', 'APPROVED']);
  });
});

describe('Verification documents', () => {
  const save = (deps, body = PDF, documentType = 'ID_PROOF') => documents.save({ userId: 1, documentType, body }, deps);

  test('stored encrypted under a random name; replacing removes the old file and its id', async () => {
    const { db, storage, deps } = setup();
    const view = await save(deps);
    const [first] = db.documents;
    const [[key, file]] = [...storage.files];
    assert.match(key, /^legal\/advocates\/[0-9a-f-]{36}$/);
    assert.equal(file.body.includes('CONFIDENTIAL'), false);
    assert.equal(file.contentType, 'application/octet-stream');
    assert.deepEqual([first.mimeType, first.sizeBytes, first.sha256, first.keyVersion, first.scanEngine], ['application/pdf', PDF.length, legalCrypto.sha256(PDF), 1, 'ClamAV 1.4.1/27500']);
    assert.doesNotMatch(JSON.stringify(view), /legal\/advocates|sha256|authTag|storageKey/);
    await save(deps, PNG);
    assert.deepEqual([storage.files.size, db.documents.length, storage.files.has(key)], [1, 1, false]);
    assert.notEqual(db.documents[0].publicId, first.publicId);
    await refuses(documents.decide({ publicId: first.publicId, decision: 'APPROVE', admin }, deps), 404, 'DOCUMENT_NOT_FOUND');
    db.documents[0].status = 'APPROVED';
    await refuses(save(deps), 409, 'DOCUMENT_ALREADY_APPROVED');
  });

  test('the type is checked by content, and the size', async () => {
    assert.deepEqual([PDF, JPEG, PNG].map(documents.detectType), ['application/pdf', 'image/jpeg', 'image/png']);
    const { db, storage, deps } = setup();
    for (const bad of [null, {}, Buffer.alloc(0), Buffer.from('<html>%PDF-1.7 %%EOF</html>'), Buffer.from('%PDF-1.7 cut off'), Buffer.from('MZ program file here')]) await refuses(save(deps, bad), 400, 'INVALID_FILE');
    await refuses(save(deps, Buffer.concat([JPEG, Buffer.alloc(documents.MAX_BYTES)])), 413, 'PAYLOAD_TOO_LARGE');
    assert.deepEqual([db.documents.length, storage.files.size], [0, 0]);
  });

  test('uploads off, scanner down, infected, no key: nothing is stored', async () => {
    const cases = [
      [(x) => store(x.db, {}), {}, 503, 'UPLOADS_DISABLED'],
      [(x) => store(x.db, { uploadsEnabled: true, documentKeyFingerprints: [PRINT1] }), {}, 503, 'UPLOADS_DISABLED'],
      [null, { documentKeys: '' }, 503, 'UPLOADS_NOT_CONFIGURED'],
      [null, { documentKeys: `1:${Buffer.alloc(32, 9).toString('base64')}` }, 503, 'UPLOADS_NOT_CONFIGURED'],
      [null, { scanner: { configured: false } }, 503, 'SCAN_UNAVAILABLE'],
      [null, { scanner: createScanner({ host: '127.0.0.1', port: 1, timeoutMs: 300 }) }, 503, 'SCAN_UNAVAILABLE'],
      [null, { scanner: { configured: true, scan: async () => { throw Object.assign(new Error('x'), { statusCode: 422, errorCode: 'FILE_REJECTED' }); } } }, 422, 'FILE_REJECTED'],
    ];
    for (const [change, over, status, code] of cases) {
      const x = setup(over);
      if (change) change(x);
      await refuses(save(x.deps), status, code);
      assert.deepEqual([x.db.documents.length, x.storage.files.size], [0, 0], code);
    }
  });

  test('a change during the scan, or a database failure, leaves no stored file and keeps the old one', async () => {
    const { db, storage, deps } = setup();
    await save(deps);
    const [oldKey] = storage.files.keys();
    db.beforeTransaction = () => void (db.profiles[0].verificationStatus = 'SUSPENDED');
    await refuses(save(deps, PNG), 403, 'ROLE_SUSPENDED');
    db.profiles[0].verificationStatus = 'PENDING';
    db.beforeTransaction = () => void (db.documents[0].status = 'APPROVED');
    await refuses(save(deps, PNG), 409, 'DOCUMENT_ALREADY_APPROVED');
    db.documents[0].status = 'PENDING';
    db.beforeTransaction = null;
    db.prisma.advocateDocument.create = async () => Promise.reject(new Error('db down'));
    await assert.rejects(save(deps, PNG), /db down/);
    assert.deepEqual([[...storage.files.keys()], db.documents.length], [[oldKey], 1]);
  });

  test('an admin opens the original file, with an audit entry first; a changed file is never sent', async (t) => {
    t.mock.method(console, 'error', () => {});
    const { db, storage, deps } = setup();
    await save(deps);
    const { publicId, storageKey } = db.documents[0];
    const opened = await documents.open({ publicId, admin }, deps);
    assert.deepEqual([opened.body.equals(PDF), opened.mimeType, opened.fileName], [true, 'application/pdf', 'id-proof.pdf']);
    assert.deepEqual([db.audits[0].action, db.audits[0].targetId, db.audits[0].adminUserId], ['ADVOCATE_DOCUMENT_VIEWED', 1n, 3n]);
    store(db, { documentKeyFingerprints: [PRINT1] }); // uploads switched off: existing files still open
    await documents.open({ publicId, admin }, deps);
    db.auditDown = true;
    await assert.rejects(documents.open({ publicId, admin }, deps), /audit down/);
    db.auditDown = false;
    await refuses(documents.open({ publicId, admin }, { ...deps, documentKeys: '' }), 503, 'UPLOADS_NOT_CONFIGURED');
    const file = storage.files.get(storageKey);
    for (const body of [Buffer.concat([file.body, Buffer.from('x')]), Buffer.concat([file.body, Buffer.alloc(9999)]), file.body.subarray(1), Buffer.alloc(file.body.length)]) {
      storage.files.set(storageKey, { ...file, body });
      await refuses(documents.open({ publicId, admin }, deps), 502, 'DOCUMENT_UNREADABLE');
    }
    assert.equal(db.audits.length, 2);
  });

  test('a decision is audited, notifies once without private details, and respects the approval', async () => {
    const pushes = [];
    const { db, deps } = setup({ pushToUser: (m) => pushes.push(m) });
    await save(deps);
    const { publicId } = db.documents[0];
    const reject = () => documents.decide({ publicId, decision: 'REJECT', note: 'Blurred photo', admin }, deps);
    assert.deepEqual([(await reject()).document.status, (await reject()).document.reviewNote], ['REJECTED', 'Blurred photo']);
    assert.deepEqual([db.audits.length, db.notifications.length, pushes.length], [1, 1, 1]);
    assert.doesNotMatch(JSON.stringify(pushes.map(({ userId, ...m }) => m)) + db.notifications[0].body + db.notifications[0].title, /Blurred|ID_PROOF|REJECT|Example/);
    assert.deepEqual(pushes[0].data, { type: 'LEGAL_DOCUMENT_REVIEWED' });
    const approved = (await documents.decide({ publicId, decision: 'APPROVE', admin }, deps)).document;
    assert.deepEqual([approved.status, approved.reviewNote], ['APPROVED', null]);
    db.profiles[0].verificationStatus = 'APPROVED';
    await refuses(reject(), 409, 'INVALID_TRANSITION');
  });
});

describe('Admin: registration and practice areas', () => {
  test('a correction is audited with old and new values; a used number is refused', async () => {
    const { db, deps } = setup();
    const fix = (data) => profiles.correctRegistration({ userPublicId: PUB, admin, data: { reason: 'New proof', ...data } }, deps);
    const view = await fix({ barRegistrationNo: 'WB/2/2015', enrolledOn: '2015-08-21' });
    assert.deepEqual([view.profile.barRegistrationNo, view.profile.enrolledOn], ['WB/2/2015', '2015-08-21']);
    assert.match(db.queries.at(-1), /advocate_profiles.*FOR UPDATE/);
    assert.deepEqual(JSON.parse(db.audits[0].metadata), {
      before: { barRegistrationNo: 'WB/1/2015', enrolledOn: null }, after: { barRegistrationNo: 'WB/2/2015', enrolledOn: '2015-08-21' }, reason: 'New proof',
    });
    await fix({ barRegistrationNo: 'WB/2/2015' });
    assert.deepEqual([db.audits.length, db.notifications.length], [1, 1], 'nothing changed: no entry');
    await refuses(fix({ barRegistrationNo: 'TAKEN' }), 409, 'PROFESSIONAL_ID_IN_USE');
    await refuses(profiles.getForReview({ userPublicId: crypto.randomUUID() }, deps), 404, 'ADVOCATE_NOT_FOUND');
  });

  test('areas: add, rename, switch off; no duplicate key; inactive ones are hidden from the app', async () => {
    const { db, deps } = setup();
    const { practiceArea } = await practiceAreas.create({ admin, data: { key: 'TAX', name: 'Tax' } }, deps);
    await refuses(practiceAreas.create({ admin, data: { key: 'TAX', name: 'Tax 2' } }, deps), 409, 'PRACTICE_AREA_EXISTS');
    const off = await practiceAreas.update({ admin, id: practiceArea.id, data: { isActive: false } }, deps);
    assert.equal(off.practiceArea.isActive, false);
    await practiceAreas.update({ admin, id: practiceArea.id, data: { isActive: false } }, deps);
    assert.deepEqual(db.audits.map((a) => a.action), ['LEGAL_PRACTICE_AREA_CREATED', 'LEGAL_PRACTICE_AREA_UPDATED']);
    assert.deepEqual((await practiceAreas.listActive(deps)).items.map((a) => a.key), ['FAMILY', 'CIVIL']);
    assert.equal((await practiceAreas.listForAdmin(deps)).items.length, 4);
    await refuses(practiceAreas.update({ admin, id: 999, data: { name: 'X' } }, deps), 404, 'PRACTICE_AREA_NOT_FOUND');
  });
});

describe('Approval through the existing role request decision (recorded mysql2)', () => {
  const READY = {
    full_name: 'A. Example', bar_registration_no: 'WB/1', state_bar_council: 'WB', enrolled_on: new Date(), office_address: null, city: 'B', district: 'B', state: 'WB',
    offers_in_person: 0, offers_online: 1, offers_phone: 0, practice_area_count: 1,
  };
  const DOCS = ['BAR_COUNCIL_ID', 'ID_PROOF'].map((documentType) => ({ documentType, status: 'APPROVED' }));
  const decide = async ({ details = READY, docs = DOCS, roleKey = 'ADVOCATE', status = 'PENDING', stored, ...input }) => {
    const log = [];
    const notified = [];
    const db = makeDb();
    db.prisma.notification.create = async ({ data }) => void notified.push(data.notificationType);
    const conn = {
      execute: async (sql, params) => {
        log.push({ sql, params });
        if (/FOR UPDATE/.test(sql)) return [[{ user_id: 1, public_id: PUB, profile_id: 71, status }]];
        if (/FROM platform_settings/.test(sql)) return [stored ? [{ setting_value: JSON.stringify(stored) }] : []];
        if (/practice_area_count/.test(sql)) return [[details]];
        if (/FROM advocate_documents/.test(sql)) return [docs];
        if (/SELECT id FROM roles/.test(sql)) return [[{ id: 6 }]];
        return [{ affectedRows: 1 }];
      },
    };
    const run = () => roleRequests.decide({ admin, userPublicId: PUB, roleKey, decision: 'APPROVE', ...input }, { prisma: db.prisma, pushToUser: () => {}, withTransaction: (fn) => fn(conn) });
    return { run, log, notified, writes: () => log.filter((e) => !/^\s*SELECT/.test(e.sql)) };
  };

  test('complete and checked: approved, verified_at set, role granted, audited, advocate told', async () => {
    const x = await decide({ barCouncilChecked: true });
    assert.equal((await x.run()).status, 'APPROVED');
    assert.match(x.log[0].sql, /FOR UPDATE/, 'the rows are locked before the check');
    assert.deepEqual(x.writes().map((e) => e.sql.trim().split(/\s+/).slice(0, 3).join(' ')), ['UPDATE advocate_profiles SET', 'INSERT INTO user_roles', 'UPDATE advocate_profiles SET', 'INSERT INTO admin_audit_logs']);
    assert.match(x.writes()[2].sql, /verified_at = CURRENT_TIMESTAMP/);
    assert.match(JSON.stringify(x.writes()[3].params), /barCouncilChecked/);
    assert.deepEqual(x.notified, ['LEGAL_PROFILE_DECISION']);
  });

  test('anything missing: 409 with the list, and nothing is written', async () => {
    for (const [input, missing] of [
      [{}, ['BAR_COUNCIL_CHECK']],
      [{ barCouncilChecked: true, docs: [] }, ['BAR_COUNCIL_ID', 'ID_PROOF']],
      [{ barCouncilChecked: true, docs: [DOCS[0], { documentType: 'ID_PROOF', status: 'PENDING' }] }, ['ID_PROOF']],
      [{ barCouncilChecked: true, details: { ...READY, practice_area_count: 0, city: null } }, ['PRACTICE_AREAS', 'CITY']],
      [{ barCouncilChecked: true, status: 'SUSPENDED', docs: [DOCS[0]] }, ['ID_PROOF']],
      [{ barCouncilChecked: true, stored: { documentRequirements: { CERTIFICATE_OF_PRACTICE: 'REQUIRED' } } }, ['CERTIFICATE_OF_PRACTICE']],
    ]) {
      const x = await decide(input);
      await refuses(x.run(), 409, 'ADVOCATE_NOT_READY', missing);
      assert.deepEqual([x.writes(), x.notified], [[], []]);
    }
  });

  test('reject and suspend need no checklist; other roles are not affected', async () => {
    for (const [decision, status] of [['REJECT', 'PENDING'], ['SUSPEND', 'APPROVED']]) {
      const x = await decide({ decision, status, docs: [], details: {} });
      await x.run();
      assert.equal(x.log.some((e) => /advocate_documents/.test(e.sql)), false);
      assert.deepEqual(x.notified, ['LEGAL_PROFILE_DECISION']);
    }
    const doctor = await decide({ roleKey: 'DOCTOR' });
    assert.equal((await doctor.run()).status, 'APPROVED');
    assert.equal(doctor.log.some((e) => /advocate_|legal_/.test(e.sql)), false);
    assert.deepEqual(doctor.notified, []);
  });
});

describe('Routes (the real app, stubbed logins)', () => {
  let base;
  let server;
  before(async () => {
    server = require('../src/app').listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api`;
  });
  after(() => new Promise((r) => server.close(r)));
  beforeEach(() => {
    current = makeDb();
    currentStorage = makeStorage();
    currentScanner = cleanScanner();
    config.legal.documentKeys = '';
  });
  const call = async (method, url, { headers = {}, body, raw, type = 'application/pdf' } = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : raw ? { 'content-type': type } : {}), ...headers, connection: 'close' },
      body: body ? JSON.stringify(body) : raw,
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    let json = null;
    try {
      json = JSON.parse(bytes.toString());
    } catch {
      // a file
    }
    return { status: res.status, code: json?.code, json, bytes, headers: res.headers };
  };
  const user = { 'x-test-user': '1' };
  const as = (who) => ({ 'x-test-admin': who });
  const ID = '0b9a7a52-43e3-4f0e-bb0c-5b7b0a4f3e21';
  const ADMIN_ROUTES = [
    ['GET', `/admin/legal/advocates/${PUB}`, 'roles.review'],
    ['PATCH', `/admin/legal/advocates/${PUB}/registration`, 'roles.review'],
    ['GET', `/admin/legal/advocate-documents/${ID}/content`, 'roles.review'],
    ['POST', `/admin/legal/advocate-documents/${ID}/decision`, 'roles.review'],
    ['GET', '/admin/legal/practice-areas', 'advocates.manage'],
    ['POST', '/admin/legal/practice-areas', 'advocates.manage'],
    ['PATCH', '/admin/legal/practice-areas/3', 'advocates.manage'],
    ['GET', '/admin/legal/settings', 'advocates.manage'],
    ['PUT', '/admin/legal/settings', 'super'],
  ];

  test('every route needs the right login and permission', async () => {
    for (const [method, url] of [['GET', '/legal/config'], ['GET', '/legal/practice-areas'], ['GET', '/advocate/onboarding'], ['PATCH', '/advocate/onboarding/profile'], ['PUT', '/advocate/onboarding/practice-areas'], ['PUT', '/advocate/onboarding/documents/ID_PROOF']]) {
      assert.equal((await call(method, url)).status, 401, url);
      assert.equal((await call(method, url, { headers: as('super') })).status, 401, `admin login on ${url}`);
    }
    for (const [method, url, permission] of ADMIN_ROUTES) {
      assert.equal((await call(method, url)).status, 401, url);
      assert.equal((await call(method, url, { headers: user })).status, 401, `app login on ${url}`);
      const wrong = ['roles.review', 'advocates.manage', 'services.approve'].filter((p) => p !== permission).join();
      assert.equal((await call(method, url, { headers: as(wrong) })).status, 403, url);
      if (permission !== 'super') assert.notEqual((await call(method, url, { headers: as(permission) })).status, 403, url);
    }
  });

  test('closed by default; admins have no route to cases or their documents', async () => {
    const { json } = await call('GET', '/legal/config', { headers: user });
    assert.deepEqual([json.data.directoryEnabled, json.data.bookingEnabled, json.data.uploadsEnabled, json.data.consentVersion], [false, false, false, 'draft']);
    for (const url of ['/admin/legal/cases', '/admin/legal/cases/LCAAAAAAA2', '/admin/legal/documents', `/admin/legal/documents/${ID}/content`]) {
      assert.equal((await call('GET', url, { headers: { ...user, ...as('super') } })).status, 404, url);
    }
    const upload = await call('PUT', '/advocate/onboarding/documents/ID_PROOF', { headers: user, raw: PDF });
    assert.deepEqual([upload.status, upload.code, currentStorage.files.size], [503, 'UPLOADS_DISABLED', 0]);
  });

  test('unknown, wrong and empty input is refused', async () => {
    const bad = async (method, url, headers, body) => {
      const r = await call(method, url, { headers, body });
      assert.deepEqual([r.status, r.code], [400, 'VALIDATION_ERROR'], `${method} ${url} ${JSON.stringify(body)}`);
    };
    for (const body of [{}, { verificationStatus: 'APPROVED' }, { verifiedAt: '2027-01-01' }, { barRegistrationNo: 'X1' }, { enrolledOn: '2999-01-01' }, { enrolledOn: '2015-02-30' }, { languages: ['bn', 'bn'] }, { postalCode: '012345' }, { offersOnline: 'yes' }]) {
      await bad('PATCH', '/advocate/onboarding/profile', user, body);
    }
    for (const practiceAreaIds of [[], [3, 3], [1, 2, 3, 4, 5, 6], ['3']]) await bad('PUT', '/advocate/onboarding/practice-areas', user, { practiceAreaIds });
    await bad('PUT', '/advocate/onboarding/documents/SELFIE', user, {});
    await bad('POST', `/admin/legal/advocate-documents/${ID}/decision`, as('roles.review'), { decision: 'REJECT', note: ' ' });
    await bad('PATCH', `/admin/legal/advocates/${PUB}/registration`, as('roles.review'), { reason: 'No details sent' });
    await bad('PATCH', `/admin/legal/advocates/${PUB}/registration`, as('roles.review'), { stateBarCouncil: 'Bar Council' });
    await bad('POST', '/admin/legal/practice-areas', as('advocates.manage'), { key: 'two words', name: 'X Y' });
    await bad('PATCH', '/admin/legal/practice-areas/3', as('advocates.manage'), { key: 'NEW' });
    await bad('PUT', '/admin/legal/settings', as('super'), { ...settings.DEFAULTS, expectedVersion: 'default', commissionPercent: 5 });
    const refused = await call('PUT', '/admin/legal/settings', { headers: as('super'), body: { ...settings.DEFAULTS, expectedVersion: 'default', directoryEnabled: true } });
    assert.deepEqual([refused.status, refused.code], [409, 'LEGAL_OPINION_REQUIRED']);
  });

  test('the whole way: details, areas, upload, review page, download, decision', async () => {
    openUploads(current);
    config.legal.documentKeys = KEY1;
    const send = (method, url, body) => call(method, url, { headers: user, body });
    assert.equal((await send('PATCH', '/advocate/onboarding/profile', { stateBarCouncil: 'Bar Council of West Bengal', enrolledOn: '2015-08-20', city: 'Bankura', district: 'Bankura', state: 'West Bengal', offersPhone: true })).status, 200);
    assert.equal((await send('PUT', '/advocate/onboarding/practice-areas', { practiceAreaIds: [3] })).status, 200);
    const invalid = await call('PUT', '/advocate/onboarding/documents/ID_PROOF', { headers: user, raw: '{"a":1}', type: 'application/json' });
    assert.deepEqual([invalid.status, invalid.code], [400, 'INVALID_FILE']);
    const large = await call('PUT', '/advocate/onboarding/documents/ID_PROOF', { headers: user, raw: Buffer.alloc(documents.MAX_BYTES + 1) });
    assert.deepEqual([large.status, large.code], [413, 'PAYLOAD_TOO_LARGE']);
    for (const type of ['ID_PROOF', 'BAR_COUNCIL_ID']) assert.equal((await call('PUT', `/advocate/onboarding/documents/${type}`, { headers: user, raw: PDF })).status, 200);
    const mine = await call('GET', '/advocate/onboarding', { headers: user });
    assert.deepEqual([mine.json.data.readyForReview, mine.json.data.missing], [true, []]);

    const review = (await call('GET', `/admin/legal/advocates/${PUB}`, { headers: as('roles.review') })).json.data;
    assert.deepEqual(review.missingForApproval, ['BAR_COUNCIL_ID', 'ID_PROOF']);
    assert.doesNotMatch(JSON.stringify(review), /legal\/advocates\/|sha256|authTag|storageKey|"userId"/);
    const { publicId } = review.documents[0];
    const file = await call('GET', `/admin/legal/advocate-documents/${publicId}/content`, { headers: as('roles.review') });
    assert.ok(file.bytes.equals(PDF));
    assert.deepEqual(
      ['content-type', 'content-disposition', 'cache-control', 'x-content-type-options'].map((h) => file.headers.get(h)),
      ['application/pdf', 'attachment; filename="id-proof.pdf"', 'private, no-store', 'nosniff']
    );
    const decision = await call('POST', `/admin/legal/advocate-documents/${publicId}/decision`, { headers: as('roles.review'), body: { decision: 'APPROVE' } });
    assert.equal(decision.json.data.document.status, 'APPROVED');
  });

  test('uploads have their own limit', async (t) => {
    t.mock.method(console, 'error', () => {});
    const statuses = [];
    for (let i = 0; i <= config.rateLimit.legalUploadMax; i += 1) statuses.push((await call('PUT', '/advocate/onboarding/documents/ID_PROOF', { headers: user, raw: PDF })).status);
    assert.equal(statuses.at(-1), 429);
  });
});

describe('Module boundary', () => {
  test('Legal code uses no Local Services code or tables, and has no commission', () => {
    const root = path.join(__dirname, '../src');
    const files = ['services/legal', 'controllers/legal', 'validators/legal'].flatMap((d) => fs.readdirSync(path.join(root, d)).map((f) => `${d}/${f}`));
    files.push('routes/legal.routes.js', 'routes/advocate.routes.js', 'routes/adminLegal.routes.js', 'routes/advocateDirectory.routes.js', 'routes/advocateAppointment.routes.js', 'routes/legalCase.routes.js', 'routes/legalDocument.routes.js', 'routes/legalComplaint.routes.js');
    for (const f of files) {
      const code = fs.readFileSync(path.join(root, f), 'utf8');
      for (const [, target] of code.matchAll(/require\('([^']+)'\)/g)) assert.doesNotMatch(target, /serviceBooking|providerListing|providerHours|bookingChat|upload\.service|commission/, `${f} -> ${target}`);
      assert.doesNotMatch(code, /service_bookings|provider_profiles|service_listings|commission/i, f);
    }
  });
});
