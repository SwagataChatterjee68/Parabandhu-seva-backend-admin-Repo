// Google Login (POST /api/auth/google) through Firebase Authentication.
//
// Firebase ID-token verification needs Google's servers, so most tests replace it with a
// stub (src/config/firebase.js setTestOverride). The stub receives the token the app
// sent and returns the claims a VERIFIED token would carry, or throws the error code the
// Firebase Admin SDK would throw. Everything after verification - accounts, identities,
// roles, sessions, status rules, race handling - runs for real against parabandhu_seva_test.
// The last group uses the real SDK offline with a throwaway key (no network, no secrets).
require('./helpers/setup');

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { test, describe, before, after, afterEach } = require('node:test');
const jwt = require('jsonwebtoken');
const config = require('../src/config/env');
const firebase = require('../src/config/firebase');
const googleProvider = require('../src/services/auth/providers/google.provider');
const { startApi } = require('./helpers/api');
const f = require('./helpers/factory');

const PROJECT = 'pbs-google-test';
const ISSUER = `https://securetoken.google.com/${PROJECT}`;

// ---------------------------------------------------------------- stub verifier
const verifierCalls = [];
const decodeStub = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
const stubVerifier = {
  projectId: PROJECT,
  verify: async (token) => {
    verifierCalls.push(token);
    const claims = decodeStub(token);
    if (claims.__delayMs) await new Promise((r) => setTimeout(r, claims.__delayMs));
    if (claims.__error) {
      const err = new Error('stubbed Firebase error');
      err.code = claims.__error;
      throw err;
    }
    return claims;
  },
};

// Claims of a verified Firebase ID token for a Google sign-in.
const googleClaims = ({ uid = `g${f.uniq()}`, email = f.uniqueEmail('google'), emailVerified = true, name = 'Priya Das', picture, provider = 'google.com', ...extra } = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return {
    uid,
    sub: uid,
    aud: PROJECT,
    iss: ISSUER,
    iat: now - 10,
    exp: now + 3600,
    auth_time: now - 10,
    ...(email === null ? {} : { email }),
    email_verified: emailVerified,
    ...(name === null ? {} : { name }),
    ...(picture ? { picture } : {}),
    firebase: { sign_in_provider: provider, identities: { 'google.com': ['10987654321'], ...(email ? { email: [email] } : {}) } },
    ...extra,
  };
};
// A JWT-shaped string carrying the claims (only the stub reads it; it is not signed).
const tokenFor = (claims) => `stub.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
const errorToken = (code) => tokenFor({ __error: code });

let api;
const google = (idToken, extra = {}) => api.post('/api/auth/google', { idToken, ...extra });
const count = async (sql, params) => Number((await f.db.query(sql, params))[0].n);
const usersWithEmail = (email) => count('SELECT COUNT(*) AS n FROM users WHERE email = ?', [email]);
const identitiesFor = (uid) => count("SELECT COUNT(*) AS n FROM user_auth_identities WHERE provider = 'google' AND provider_uid = ?", [uid]);
const sessionsOf = (publicId) =>
  count('SELECT COUNT(*) AS n FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE u.public_id = ?', [publicId]);

before(async () => {
  api = await startApi();
  firebase.setTestOverride(stubVerifier);
});
afterEach(() => firebase.setTestOverride(stubVerifier));
after(async () => {
  firebase.setTestOverride(null);
  await api.close();
  await f.db.closePool();
});

describe('Google Login: first sign-in creates one Customer account', () => {
  test('a new Google identity creates exactly one CUSTOMER account without password or phone', async () => {
    const claims = googleClaims({ email: `New.Google.${f.uniq()}@Test.Example.com`, picture: 'https://lh3.googleusercontent.com/a/photo' });
    const res = await google(tokenFor(claims));
    assert.equal(res.status, 200, res.text);
    const { data } = res.json;
    const email = claims.email.toLowerCase();
    assert.equal(res.json.success, true);
    assert.equal(data.user.email, email, 'email from the verified token, normalized');
    assert.equal(data.user.fullName, 'Priya Das');
    assert.equal(data.user.phone, null);
    assert.equal(data.user.avatarUrl, claims.picture);
    assert.equal(data.user.status, 'ACTIVE');
    assert.equal(data.user.emailVerified, true);
    assert.deepEqual(data.activeRoles, ['CUSTOMER']);
    assert.deepEqual(data.roles.map((r) => [r.roleKey, r.status]), [['CUSTOMER', 'ACTIVE']]);

    const [row] = await f.db.query('SELECT id, password_hash, phone, email_verified_at FROM users WHERE public_id = ?', [data.user.id]);
    assert.equal(row.password_hash, null, 'no password is invented for a Google account');
    assert.equal(row.phone, null);
    assert.ok(row.email_verified_at instanceof Date);
    assert.equal(await usersWithEmail(email), 1);
    assert.equal(await count('SELECT COUNT(*) AS n FROM user_profiles WHERE user_id = ?', [row.id]), 1);
    const roles = await f.db.query('SELECT r.role_key FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?', [row.id]);
    assert.deepEqual(roles.map((r) => r.role_key), ['CUSTOMER']);
    const [identity] = await f.db.query('SELECT user_id, provider, provider_uid, provider_email, email_verified FROM user_auth_identities WHERE user_id = ?', [row.id]);
    assert.deepEqual({ ...identity, email_verified: Boolean(identity.email_verified) }, {
      user_id: row.id, provider: 'google', provider_uid: claims.uid, provider_email: email, email_verified: true,
    });
  });

  test('the new user receives a working backend session (me, refresh, logout)', async () => {
    const res = await google(tokenFor(googleClaims()));
    assert.equal(res.status, 200, res.text);
    const { user, tokens } = res.json.data;
    assert.equal(tokens.tokenType, 'Bearer');
    const payload = jwt.decode(tokens.accessToken);
    assert.equal(payload.sub, user.id);
    assert.equal(payload.aud, config.auth.appAudience, 'the backend issues its own app token');

    const me = await api.get('/api/auth/me', { headers: f.bearer(tokens.accessToken) });
    assert.equal(me.status, 200);
    assert.equal(me.json.data.user.id, user.id);
    assert.deepEqual(me.json.data.activeRoles, ['CUSTOMER']);

    const refreshed = await api.post('/api/auth/refresh', { refreshToken: tokens.refreshToken });
    assert.equal(refreshed.status, 200, refreshed.text);
    assert.notEqual(refreshed.json.data.tokens.refreshToken, tokens.refreshToken);

    const fresh = refreshed.json.data.tokens.accessToken;
    assert.equal((await api.post('/api/auth/logout', undefined, { headers: f.bearer(fresh) })).status, 200);
    assert.equal((await api.get('/api/auth/me', { headers: f.bearer(fresh) })).json.code, 'SESSION_REVOKED');
  });

  test('the response has exactly the same structure as POST /api/auth/login', async () => {
    const g = await google(tokenFor(googleClaims()));
    const u = await f.registerViaApi(api);
    const login = await f.loginViaApi(api, u.email);
    assert.equal(g.status, login.res.status);
    const shape = (body) => ({
      top: Object.keys(body).sort(),
      data: Object.keys(body.data).sort(),
      user: Object.keys(body.data.user).sort(),
      tokens: Object.keys(body.data.tokens).sort(),
      role: Object.keys(body.data.roles[0]).sort(),
    });
    assert.deepEqual(shape(g.json), shape(login.res.json));
    assert.equal(g.json.message, login.res.json.message);
  });

  test('the account name falls back to the email name when Google has no display name', async () => {
    const email = `ravi.kumar.${f.uniq()}@test.example.com`;
    const res = await google(tokenFor(googleClaims({ email, name: null })));
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.data.user.fullName, email.split('@')[0]);
  });
});

describe('Google Login: returning user', () => {
  test('the same Firebase UID always signs in to the same account, without duplicates', async () => {
    const claims = googleClaims();
    const first = await google(tokenFor(claims));
    assert.equal(first.status, 200, first.text);
    const userId = first.json.data.user.id;
    for (let i = 0; i < 3; i += 1) {
      const again = await google(tokenFor({ ...claims, iat: claims.iat + i + 1 }));
      assert.equal(again.status, 200, again.text);
      assert.equal(again.json.data.user.id, userId);
    }
    assert.equal(await usersWithEmail(claims.email), 1, 'no duplicate users');
    assert.equal(await identitiesFor(claims.uid), 1, 'no duplicate Google identities');
    assert.equal(await sessionsOf(userId), 4, 'one session per sign-in');
  });

  test('a changed Google email updates the identity record but never the account email', async () => {
    const claims = googleClaims();
    const first = await google(tokenFor(claims));
    const newEmail = f.uniqueEmail('changed');
    const again = await google(tokenFor({ ...claims, email: newEmail }));
    assert.equal(again.status, 200, again.text);
    assert.equal(again.json.data.user.id, first.json.data.user.id);
    assert.equal(again.json.data.user.email, claims.email);
    const [identity] = await f.db.query("SELECT provider_email FROM user_auth_identities WHERE provider = 'google' AND provider_uid = ?", [claims.uid]);
    assert.equal(identity.provider_email, newEmail);
  });

  test('the server uses the identity from the verified token; client-supplied identity fields are rejected', async () => {
    const res = await google(tokenFor(googleClaims()), { uid: 'attacker-chosen', email: 'victim@test.example.com' });
    assert.equal(res.status, 400);
    assert.equal(res.json.code, 'VALIDATION_ERROR');
    assert.match(res.json.details[0].message, /Unexpected field/);
  });
});

describe('Google Login: rejected requests', () => {
  test('missing, empty or malformed idToken -> 400 VALIDATION_ERROR (Firebase is not called)', async () => {
    const before = verifierCalls.length;
    for (const body of [{}, { idToken: '' }, { idToken: 'not-a-jwt' }, { idToken: 123 }, { idToken: `a.${'b'.repeat(5000)}.c` }]) {
      const res = await api.post('/api/auth/google', body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.json.code, 'VALIDATION_ERROR');
      assert.equal(res.json.details[0].field, 'idToken');
    }
    assert.equal(verifierCalls.length, before);
  });

  test('invalid, expired and revoked Firebase tokens are rejected and create nothing', async () => {
    const cases = [
      ['auth/argument-error', 401, 'FIREBASE_TOKEN_INVALID'],
      ['auth/invalid-id-token', 401, 'FIREBASE_TOKEN_INVALID'],
      ['auth/user-not-found', 401, 'FIREBASE_TOKEN_INVALID'],
      ['auth/id-token-expired', 401, 'FIREBASE_TOKEN_EXPIRED'],
      ['auth/id-token-revoked', 401, 'FIREBASE_TOKEN_REVOKED'],
    ];
    const usersBefore = await count('SELECT COUNT(*) AS n FROM users');
    for (const [firebaseCode, status, code] of cases) {
      const res = await google(errorToken(firebaseCode));
      assert.equal(res.status, status, firebaseCode);
      assert.equal(res.json.code, code, firebaseCode);
      assert.equal(res.json.data, undefined);
    }
    assert.equal(await count('SELECT COUNT(*) AS n FROM users'), usersBefore);
  });

  test('a token for another Firebase project, issuer or subject is rejected', async () => {
    const base = googleClaims();
    for (const claims of [
      { ...base, aud: 'another-project' },
      { ...base, iss: 'https://securetoken.google.com/another-project' },
      { ...base, sub: 'someone-else' },
      { ...base, uid: '', sub: '' },
      { ...base, uid: 'x'.repeat(129), sub: 'x'.repeat(129) },
    ]) {
      const res = await google(tokenFor(claims));
      assert.equal(res.status, 401, JSON.stringify({ aud: claims.aud, iss: claims.iss, sub: claims.sub }));
      assert.equal(res.json.code, 'FIREBASE_TOKEN_INVALID');
    }
    assert.equal(await identitiesFor(base.uid), 0);
  });

  test('only Google sign-ins are accepted (not other Firebase providers)', async () => {
    for (const provider of ['password', 'phone', 'anonymous', 'custom', 'emailLink']) {
      const res = await google(tokenFor(googleClaims({ provider })));
      assert.equal(res.status, 401, provider);
      assert.equal(res.json.code, 'GOOGLE_SIGN_IN_REQUIRED');
    }
  });

  test('a disabled (blocked) Firebase user cannot sign in', async () => {
    const res = await google(errorToken('auth/user-disabled'));
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'FIREBASE_ACCOUNT_DISABLED');
  });

  test('an unverified or missing Google email cannot create an account', async () => {
    for (const claims of [googleClaims({ emailVerified: false }), googleClaims({ email: null })]) {
      const res = await google(tokenFor(claims));
      assert.equal(res.status, 403);
      assert.equal(res.json.code, 'GOOGLE_EMAIL_NOT_VERIFIED');
      assert.equal(await identitiesFor(claims.uid), 0);
      if (claims.email) assert.equal(await usersWithEmail(claims.email), 0);
    }
  });

  test('SUSPENDED, PENDING and DELETED accounts get no session', async () => {
    const cases = [['SUSPENDED', 403, 'ACCOUNT_SUSPENDED'], ['PENDING', 403, 'ACCOUNT_PENDING'], ['DELETED', 401, 'ACCOUNT_INACTIVE']];
    for (const [status, http, code] of cases) {
      const claims = googleClaims();
      const first = await google(tokenFor(claims));
      const publicId = first.json.data.user.id;
      await f.db.query('UPDATE users SET status = ? WHERE public_id = ?', [status, publicId]);
      const sessions = await sessionsOf(publicId);
      const res = await google(tokenFor(claims));
      assert.equal(res.status, http, status);
      assert.equal(res.json.code, code, status);
      assert.equal(res.json.data, undefined);
      assert.equal(await sessionsOf(publicId), sessions, `${status}: no new session`);
      assert.equal(await identitiesFor(claims.uid), 1, `${status}: no second account or identity`);
    }
  });
});

describe('Google Login: existing email + password accounts are never linked automatically', () => {
  test('a Google email that belongs to a password account -> 409 ACCOUNT_LINK_REQUIRED; the account is preserved', async () => {
    const u = await f.registerViaApi(api);
    const claims = googleClaims({ email: u.email.toUpperCase() });
    const res = await google(tokenFor(claims));
    assert.equal(res.status, 409, res.text);
    assert.equal(res.json.code, 'ACCOUNT_LINK_REQUIRED');
    assert.equal(res.json.data, undefined, 'no tokens for the existing account');
    assert.equal(await usersWithEmail(u.email.toLowerCase()), 1, 'no duplicate account');
    assert.equal(await identitiesFor(claims.uid), 0, 'no silent link');
    assert.equal(await sessionsOf(u.userPublicId), 1, 'only the registration session');
    assert.equal((await f.loginViaApi(api, u.email)).res.status, 200, 'email + password still works');
  });

  test('a Google-only account has no password: password login fails, change-password is refused, re-registering is refused', async () => {
    const claims = googleClaims();
    const res = await google(tokenFor(claims));
    const { tokens } = res.json.data;
    for (const password of [f.PASSWORD, '', 'null', claims.uid]) {
      const login = await api.post('/api/auth/login', { email: claims.email, password: password || 'x' });
      assert.equal(login.status, 401);
      assert.equal(login.json.code, 'INVALID_CREDENTIALS');
    }
    const change = await api.post('/api/users/me/password', { currentPassword: 'Anything1', newPassword: 'BrandNew123' }, { headers: f.bearer(tokens.accessToken) });
    assert.equal(change.status, 400);
    assert.equal(change.json.code, 'PASSWORD_NOT_SET');
    const reg = await f.registerViaApi(api, { email: claims.email });
    assert.equal(reg.res.status, 409);
    assert.equal(reg.res.json.code, 'ACCOUNT_EXISTS');
  });
});

describe('Google Login: concurrency and transactions', () => {
  test('simultaneous first sign-ins with one Google account create ONE account', async () => {
    // Different delays hit both races: losing on the UNIQUE key, and seeing the
    // winner's committed account in the email check.
    for (const delay of [0, 5, 30, 80]) {
      const claims = googleClaims({ __delayMs: delay });
      const results = await Promise.all(Array.from({ length: 8 }, (_, i) => google(tokenFor({ ...claims, __delayMs: delay + (i % 3) * 7 }))));
      for (const r of results) assert.equal(r.status, 200, `delay ${delay}: ${r.text}`);
      assert.equal(new Set(results.map((r) => r.json.data.user.id)).size, 1, `delay ${delay}: every request got the same account`);
      assert.equal(await usersWithEmail(claims.email), 1);
      assert.equal(await identitiesFor(claims.uid), 1);
      const [{ n }] = await f.db.query('SELECT COUNT(*) AS n FROM user_roles ur JOIN users u ON u.id = ur.user_id WHERE u.email = ?', [claims.email]);
      assert.equal(Number(n), 1, 'exactly one CUSTOMER role row');
    }
  });

  test('a failure while creating the identity rolls back the user, profile, role and session', async () => {
    const claims = googleClaims();
    const trigger = 'pbs_test_fail_identity_insert';
    await f.db.pool.query(`DROP TRIGGER IF EXISTS ${trigger}`);
    await f.db.pool.query(
      `CREATE TRIGGER ${trigger} BEFORE INSERT ON user_auth_identities FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'test: identity insert failed'`
    );
    const errors = [];
    const origError = console.error;
    console.error = (...args) => errors.push(args.join(' '));
    try {
      const res = await google(tokenFor(claims));
      assert.equal(res.status, 500);
      assert.equal(res.json.code, 'DATABASE_ERROR');
      assert.equal(res.json.data, undefined);
    } finally {
      console.error = origError;
      await f.db.pool.query(`DROP TRIGGER IF EXISTS ${trigger}`);
    }
    assert.equal(await usersWithEmail(claims.email), 0, 'user insert rolled back');
    assert.equal(await identitiesFor(claims.uid), 0);
    assert.equal(await count("SELECT COUNT(*) AS n FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE u.email = ?", [claims.email]), 0);
    // Nothing half-created blocks a later attempt.
    const retry = await google(tokenFor(claims));
    assert.equal(retry.status, 200, retry.text);
    assert.equal(await usersWithEmail(claims.email), 1);
  });
});

describe('Google Login: configuration and logging', () => {
  test('without Firebase configuration the endpoint answers 503 GOOGLE_AUTH_NOT_CONFIGURED; other logins still work', async () => {
    firebase.setTestOverride(null); // real path; the test setup blanks every FIREBASE_* variable
    assert.equal(firebase.isConfigured(), false);
    const errors = [];
    const origError = console.error;
    console.error = (...args) => errors.push(args.join(' '));
    let res;
    try {
      res = await google(tokenFor(googleClaims()));
    } finally {
      console.error = origError;
    }
    assert.equal(res.status, 503);
    assert.equal(res.json.code, 'GOOGLE_AUTH_NOT_CONFIGURED');
    assert.doesNotMatch(res.text, /PRIVATE KEY|private_key|client_email|FIREBASE_/);
    assert.ok(errors.some((l) => l.includes('Google sign-in unavailable (NOT_CONFIGURED)')));
    const u = await f.registerViaApi(api);
    assert.equal((await f.loginViaApi(api, u.email)).res.status, 200);
  });

  test('unexpected Firebase failures answer 503 FIREBASE_UNAVAILABLE and never log the token', async () => {
    const token = errorToken('app/network-error');
    const lines = [];
    const orig = { error: console.error, log: console.log, warn: console.warn };
    console.error = (...a) => lines.push(a.join(' '));
    console.log = (...a) => lines.push(a.join(' '));
    console.warn = (...a) => lines.push(a.join(' '));
    let res;
    try {
      res = await google(token);
    } finally {
      Object.assign(console, orig);
    }
    assert.equal(res.status, 503);
    assert.equal(res.json.code, 'FIREBASE_UNAVAILABLE');
    assert.ok(lines.some((l) => l.includes('app/network-error')));
    assert.ok(lines.every((l) => !l.includes(token) && !l.includes(token.split('.')[1])), 'the ID token is never logged');
    assert.doesNotMatch(res.text, /stubbed Firebase error/);
  });
});

describe('Firebase Admin configuration (offline, throwaway keys)', () => {
  let tmp;
  let privateKey;
  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pbs-firebase-'));
    privateKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  });
  after(async () => {
    fs.rmSync(tmp, { recursive: true, force: true });
    const { getApps, deleteApp } = require('firebase-admin/app');
    await Promise.all(getApps().filter((a) => a.name.startsWith('pbs-test-')).map((a) => deleteApp(a)));
  });

  const withConfig = (extra) => ({ projectId: 'demo-pbs-offline', serviceAccountPath: '', clientEmail: '', privateKey: '', ...extra });
  const writeServiceAccount = (content) => {
    const file = path.join(tmp, `sa-${f.uniq()}.json`);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
  };

  test('a one-line private key with \\n escapes (or CRLF) becomes a valid multi-line PEM', () => {
    const oneLine = privateKey.trim().replace(/\n/g, '\\n');
    assert.equal(firebase.normalizePrivateKey(oneLine), `${privateKey.trim()}\n`);
    assert.equal(firebase.normalizePrivateKey(privateKey.replace(/\n/g, '\r\n')), `${privateKey.trim()}\n`);
    const sa = firebase.loadServiceAccount(withConfig({ clientEmail: 'svc@demo-pbs-offline.iam.gserviceaccount.com', privateKey: oneLine }));
    assert.match(sa.privateKey, /^-----BEGIN PRIVATE KEY-----\n/);
  });

  test('configuration is required: project id plus a key file or client email + private key', () => {
    assert.equal(firebase.isConfigured(withConfig({})), false);
    assert.equal(firebase.isConfigured(withConfig({ projectId: '', serviceAccountPath: 'x.json' })), false);
    assert.equal(firebase.isConfigured(withConfig({ clientEmail: 'a@b.c' })), false);
    assert.equal(firebase.isConfigured(withConfig({ serviceAccountPath: 'x.json' })), true);
    assert.equal(firebase.isConfigured(withConfig({ clientEmail: 'a@b.c', privateKey: 'k' })), true);
    assert.throws(() => firebase.createFirebaseAuth(withConfig({}), 'pbs-test-empty'), (e) => e instanceof firebase.FirebaseConfigError && e.reason === 'NOT_CONFIGURED');
  });

  test('invalid credentials are refused with safe messages that never contain key material', () => {
    const marker = 'SECRET-MARKER-123';
    const cases = [
      withConfig({ serviceAccountPath: path.join(tmp, 'missing.json') }),
      withConfig({ serviceAccountPath: writeServiceAccount(`{ "private_key": "${marker}", broken`) }),
      withConfig({ serviceAccountPath: writeServiceAccount({ type: 'authorized_user', private_key: marker }) }),
      withConfig({ serviceAccountPath: writeServiceAccount({ type: 'service_account', project_id: 'another-project', client_email: 'x@y.z', private_key: marker }) }),
      withConfig({ clientEmail: 'svc@demo-pbs-offline.iam.gserviceaccount.com', privateKey: marker }),
    ];
    for (const fb of cases) {
      assert.throws(() => firebase.loadServiceAccount(fb), (e) => {
        assert.ok(e instanceof firebase.FirebaseConfigError);
        assert.equal(e.reason, 'INVALID');
        assert.doesNotMatch(e.message, new RegExp(marker));
        assert.doesNotMatch(e.message, /BEGIN PRIVATE KEY/);
        return true;
      });
      const mapped = googleProvider.mapVerificationError(new firebase.FirebaseConfigError('INVALID', 'x'));
      assert.equal(mapped.statusCode, 503);
    }
  });

  test('the real Firebase Admin SDK initialises once and rejects forged tokens (no network needed)', async () => {
    const file = writeServiceAccount({
      type: 'service_account',
      project_id: 'demo-pbs-offline',
      private_key_id: 'test',
      private_key: privateKey,
      client_email: 'svc@demo-pbs-offline.iam.gserviceaccount.com',
      client_id: '1',
    });
    const fb = withConfig({ serviceAccountPath: file });
    const auth = firebase.createFirebaseAuth(fb, 'pbs-test-offline');
    assert.equal(firebase.createFirebaseAuth(fb, 'pbs-test-offline'), auth, 'initialised only once');

    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const forged = [
      'not-a-jwt',
      `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ aud: 'demo-pbs-offline', iss: 'https://securetoken.google.com/demo-pbs-offline', sub: 'u1', iat: now - 5, exp: now + 300 })}.`,
      `${b64({ alg: 'RS256', typ: 'JWT', kid: 'k' })}.${b64({ aud: 'other', iss: 'https://securetoken.google.com/other', sub: 'u1', iat: now - 5, exp: now + 300 })}.sig`,
      `${b64({ alg: 'HS256', typ: 'JWT', kid: 'k' })}.${b64({ aud: 'demo-pbs-offline', iss: 'https://securetoken.google.com/demo-pbs-offline', sub: 'u1', iat: now - 5, exp: now + 300 })}.sig`,
    ];
    for (const token of forged) {
      await assert.rejects(auth.verifyIdToken(token, true), (e) => {
        const mapped = googleProvider.mapVerificationError(e);
        assert.equal(mapped.statusCode, 401, `${e.code}`);
        assert.equal(mapped.errorCode, 'FIREBASE_TOKEN_INVALID');
        return true;
      });
    }
  });
});
