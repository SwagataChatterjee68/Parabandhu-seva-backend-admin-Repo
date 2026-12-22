// Phase 4 - unit tests for helpers and configuration (no HTTP).
require('./helpers/setup');

const assert = require('node:assert/strict');
const { test, describe, after } = require('node:test');
const config = require('../src/config/env');
const { normalizePhone, normalizeEmail } = require('../src/utils/normalize');
const { newPassword } = require('../src/validators/common');
const { verifyAccessToken, signAccessToken, hashToken, generateRefreshToken } = require('../src/utils/tokens');
const db = require('../src/config/database');

after(() => db.closePool());

describe('Normalization', () => {
  test('phone numbers are converted to E.164', () => {
    const cases = {
      9876543210: '+919876543210',
      '98765 43210': '+919876543210',
      '09876543210': '+919876543210',
      919876543210: '+919876543210',
      '+91-98765-43210': '+919876543210',
      '(+91) 98765 43210': '+919876543210',
      '0044 20 7946 0958': '+442079460958',
    };
    for (const [input, expected] of Object.entries(cases)) assert.equal(normalizePhone(input), expected, input);
  });

  test('invalid phone numbers are rejected', () => {
    for (const bad of ['12345', '5876543210', 'abcdefghij', '+0123456789', '98765432101234567', "9876543210' OR 1=1"]) {
      assert.equal(normalizePhone(bad), null, bad);
    }
  });

  test('emails are trimmed and lowercased', () => {
    assert.equal(normalizeEmail('  Asha.Roy@Example.COM '), 'asha.roy@example.com');
  });
});

describe('Password policy', () => {
  test('accepts 8-72 bytes with a letter and a digit (including non-English letters)', () => {
    for (const ok of ['abcdefg1', 'পাসওয়ার্ড123', `a1${'x'.repeat(70)}`]) assert.ok(newPassword.safeParse(ok).success, ok);
  });

  test('rejects short, letter-only, digit-only and >72-byte passwords', () => {
    for (const bad of ['abc1', 'abcdefgh', '12345678', `a1${'x'.repeat(71)}`, `১${'অ'.repeat(30)}`]) {
      assert.equal(newPassword.safeParse(bad).success, false, bad.slice(0, 10));
    }
  });
});

describe('Tokens', () => {
  test('refresh tokens are long random strings; only hashes are stored', () => {
    const a = generateRefreshToken();
    assert.ok(a.length >= 60);
    assert.notEqual(a, generateRefreshToken());
    assert.match(hashToken(a), /^[0-9a-f]{64}$/);
  });

  test('access tokens verify only for their own audience', () => {
    const t = signAccessToken({ userPublicId: 'u-1', sessionPublicId: 's-1', audience: config.auth.appAudience });
    assert.equal(verifyAccessToken(t, config.auth.appAudience).sub, 'u-1');
    assert.throws(() => verifyAccessToken(t, config.auth.adminAudience), (e) => e.statusCode === 401);
  });
});

describe('Configuration safety', () => {
  test('TRUST_PROXY defaults to off', () => {
    assert.equal(config.trustProxy, false);
  });

  test('the API refuses to start without a strong JWT secret', () => {
    const saved = config.auth.jwtSecret;
    try {
      config.auth.jwtSecret = 'short';
      assert.throws(() => config.assertRuntimeConfig(), (e) => e.code === 'INVALID_CONFIG' && /JWT_ACCESS_SECRET/.test(e.message));
      assert.ok(!/short/.test((() => { try { config.assertRuntimeConfig(); } catch (e) { return e.message; } return ''; })()), 'secret value not echoed');
    } finally {
      config.auth.jwtSecret = saved;
    }
  });

  test('production refuses the root DB account, an empty DB password and a CORS wildcard', () => {
    const saved = { prod: config.isProduction, user: config.db.user, pw: config.db.password, cors: config.corsOrigins };
    try {
      config.isProduction = true;
      config.db.user = 'root';
      config.db.password = '';
      config.corsOrigins = ['*'];
      assert.throws(
        () => config.assertRuntimeConfig(),
        (e) => /root/.test(e.message) && /DB_PASSWORD/.test(e.message) && /CORS_ORIGINS/.test(e.message)
      );
    } finally {
      config.isProduction = saved.prod;
      config.db.user = saved.user;
      config.db.password = saved.pw;
      config.corsOrigins = saved.cors;
    }
  });

  // Needs a database connection. Skipped (not removed) under the single-database policy:
  // tests may not connect to parabandhu_seva, and no test database exists any more.
  test('database sessions use strict SQL mode and UTC', { skip: 'single-database policy: tests may not access the database' }, async () => {
    const [row] = await db.query('SELECT @@SESSION.sql_mode AS m, @@SESSION.time_zone AS tz');
    assert.match(row.m, /STRICT_ALL_TABLES/);
    assert.equal(row.tz, '+00:00');
  });
});
