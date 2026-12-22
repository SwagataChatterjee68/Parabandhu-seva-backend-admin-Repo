// Validates Postman Collection v2.1 + Environment JSON and executes the
// full Postman workflow (including Newman test scripts) against parabandhu_seva_test.
require('./helpers/setup');

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const newman = require('newman');
const { startApi } = require('./helpers/api');
const f = require('./helpers/factory');

const COLLECTION_PATH = path.resolve(__dirname, '../docs/postman/PARA_BANDHU_SEVA.postman_collection.json');
const ENV_PATH = path.resolve(__dirname, '../docs/postman/PARA_BANDHU_SEVA.postman_environment.json');

let api;

before(async () => {
  api = await startApi();
  await f.ensureSuperAdmin();
});

after(async () => {
  await api.close();
  await f.db.closePool();
});

describe('Postman Collection v2.1 & Newman workflow', () => {
  test('Postman collection and environment JSON are valid v2.1 documents', () => {
    const collection = JSON.parse(fs.readFileSync(COLLECTION_PATH, 'utf8'));
    const env = JSON.parse(fs.readFileSync(ENV_PATH, 'utf8'));

    assert.equal(collection.info.schema, 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json');
    assert.ok(Array.isArray(collection.item) && collection.item.length >= 5);
    assert.ok(Array.isArray(env.values) && env.values.some((v) => v.key === 'base_url'));
  });

  test('Newman executes all Postman folders, auth workflows, and negative tests cleanly', async () => {
    const collection = JSON.parse(fs.readFileSync(COLLECTION_PATH, 'utf8'));
    const env = JSON.parse(fs.readFileSync(ENV_PATH, 'utf8'));
    const suffix = Date.now().toString().slice(-6);

    const summary = await new Promise((resolve, reject) => {
      newman.run(
        {
          collection,
          environment: env,
          envVar: [
            { key: 'base_url', value: `http://127.0.0.1:${api.port}` },
            { key: 'customer_email', value: `postman.${suffix}@test.example.com` },
            { key: 'customer_phone', value: `9876${suffix}` },
            { key: 'admin_email', value: f.SUPER_ADMIN.email },
            { key: 'admin_password', value: f.SUPER_ADMIN.password },
          ],
          reporters: [],
        },
        (err, result) => {
          if (err) return reject(err);
          resolve(result);
        }
      );
    });

    assert.equal(
      summary.run.failures.length,
      0,
      `Newman failures:\n${summary.run.failures.map((x) => `${x.source?.name}: ${x.error?.message}`).join('\n')}`
    );
    assert.ok(summary.run.stats.assertions.total > 50, 'Expected >50 Postman assertions to execute');
  });
});
