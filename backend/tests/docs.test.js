// Swagger / OpenAPI specification and Swagger UI tests.
require('./helpers/setup');

const assert = require('node:assert/strict');
const { test, describe, before, after } = require('node:test');
const SwaggerParser = require('@apidevtools/swagger-parser');
const { startApi } = require('./helpers/api');
const { buildOpenApiSpec } = require('../src/docs/openapi');

let api;

before(async () => {
  api = await startApi();
});

after(async () => {
  await api.close();
});

describe('OpenAPI & Swagger UI', () => {
  test('OpenAPI 3.0.3 spec passes SwaggerParser validation', async () => {
    const spec = buildOpenApiSpec();
    const validated = await SwaggerParser.validate(spec);
    assert.equal(validated.openapi, '3.0.3');
    assert.equal(validated.info.title, 'PARA BANDHU SEVA API');
    assert.ok(validated.components.securitySchemes.AppBearerAuth);
    assert.ok(validated.components.securitySchemes.AdminBearerAuth);
    assert.ok(validated.components.securitySchemes.AdminRefreshCookie);

    const operationCount = Object.values(validated.paths).reduce(
      (sum, item) => sum + Object.keys(item).filter((k) => ['get', 'post', 'put', 'patch', 'delete'].includes(k)).length,
      0
    );
    assert.equal(operationCount, 152, 'All 152 existing backend operations must be documented');
    // App Local Jobs (26) + notifications (3) + admin job applications / Government notices (5 paths, 7 operations).
    for (const [path, method, tag, auth] of [
      ['/api/jobs/categories', 'get', 'App Local Jobs', null],
      ['/api/jobs', 'get', 'App Local Jobs', null],
      ['/api/jobs/{publicId}', 'get', 'App Local Jobs', null],
      ['/api/jobs/govt-notices', 'get', 'App Government Jobs', null],
      ['/api/jobs/{publicId}/apply', 'post', 'App Job Applications', 'AppBearerAuth'],
      ['/api/jobs/me/applications', 'get', 'App Job Applications', 'AppBearerAuth'],
      ['/api/jobs/me/alerts', 'post', 'App Job Alerts', 'AppBearerAuth'],
      ['/api/jobs/me/posted', 'post', 'App Posted Jobs', 'AppBearerAuth'],
      ['/api/jobs/me/posted/{publicId}/applications/{applicationId}', 'patch', 'App Posted Jobs', 'AppBearerAuth'],
      ['/api/notifications', 'get', 'Notifications', 'AppBearerAuth'],
      ['/api/admin/govt-notices', 'post', 'Admin Government Jobs', 'AdminBearerAuth'],
      ['/api/admin/jobs/{publicId}/applications', 'get', 'Admin Local Jobs', 'AdminBearerAuth'],
      ['/api/admin/job-applications', 'get', 'Admin Local Jobs', 'AdminBearerAuth'],
    ]) {
      const op = validated.paths[path] && validated.paths[path][method];
      assert.ok(op, `Local Jobs ${method.toUpperCase()} ${path} is documented`);
      assert.deepEqual(op.tags, [tag]);
      assert.deepEqual(op.security, auth ? [{ [auth]: [] }] : []);
      if (auth) assert.ok(op.responses[401] && op.responses[403], `${method.toUpperCase()} ${path} documents 401 and 403`);
    }
    // Phase 6.11: read-only Admin provider coverage overview + provider filter on the listings list.
    const providerCoverageOp = validated.paths['/api/admin/providers/{userPublicId}/coverage'] && validated.paths['/api/admin/providers/{userPublicId}/coverage'].get;
    assert.ok(providerCoverageOp, 'Phase 6.11 GET /api/admin/providers/{userPublicId}/coverage is documented');
    assert.deepEqual(providerCoverageOp.tags, ['Admin Provider Coverage']);
    assert.deepEqual(providerCoverageOp.security, [{ AdminBearerAuth: [] }]);
    for (const code of [200, 400, 401, 403, 404]) assert.ok(providerCoverageOp.responses[code], `provider coverage documents ${code}`);
    assert.deepEqual(Object.keys(validated.paths['/api/admin/providers/{userPublicId}/coverage']), ['get'], 'the overview is read-only');
    assert.deepEqual(
      validated.components.schemas.AdminCoverageListing.properties.effectiveCentre.enum,
      ['LISTING_LOCATION', 'PROVIDER_BASE_LOCATION', 'NO_COVERAGE_CENTRE']
    );
    const listingFilter = validated.paths['/api/admin/service-listings'].get.parameters.find((p) => p.name === 'providerPublicId');
    assert.ok(listingFilter, 'providerPublicId filter is documented');
    assert.equal(listingFilter.schema.format, 'uuid');
    // Phase 6.9 Provider Coverage (9 provider + 3 admin operations).
    for (const [path, method, tag, auth] of [
      ['/api/provider/coverage', 'get', 'Provider Coverage', 'AppBearerAuth'],
      ['/api/provider/coverage/base-location', 'get', 'Provider Coverage', 'AppBearerAuth'],
      ['/api/provider/coverage/base-location', 'put', 'Provider Coverage', 'AppBearerAuth'],
      ['/api/provider/services/{serviceId}/coverage', 'get', 'Provider Coverage', 'AppBearerAuth'],
      ['/api/provider/services/{serviceId}/coverage', 'patch', 'Provider Coverage', 'AppBearerAuth'],
      ['/api/provider/services/{serviceId}/service-areas', 'get', 'Provider Coverage', 'AppBearerAuth'],
      ['/api/provider/services/{serviceId}/service-areas', 'post', 'Provider Coverage', 'AppBearerAuth'],
      ['/api/provider/services/{serviceId}/service-areas/{areaId}', 'patch', 'Provider Coverage', 'AppBearerAuth'],
      ['/api/provider/services/{serviceId}/service-areas/{areaId}', 'delete', 'Provider Coverage', 'AppBearerAuth'],
      ['/api/admin/settings/provider-coverage', 'get', 'Admin Provider Coverage', 'AdminBearerAuth'],
      ['/api/admin/settings/provider-coverage', 'put', 'Admin Provider Coverage', 'AdminBearerAuth'],
      ['/api/admin/provider-coverage/{userPublicId}/services/{servicePublicId}', 'patch', 'Admin Provider Coverage', 'AdminBearerAuth'],
    ]) {
      const op = validated.paths[path] && validated.paths[path][method];
      assert.ok(op, `Phase 6.9 ${method.toUpperCase()} ${path} is documented`);
      assert.deepEqual(op.tags, [tag]);
      assert.deepEqual(op.security, [{ [auth]: [] }]);
      assert.ok(op.responses[401] && op.responses[403], `${method.toUpperCase()} ${path} documents 401 and 403`);
    }
    assert.ok(validated.paths['/api/admin/settings/provider-coverage'].put.responses[409], 'stale coverage settings save documented (409)');
    assert.equal(validated.components.schemas.ProviderCoverageSettingsUpdate.additionalProperties, false);
    assert.ok(validated.components.schemas.ProviderCoverageSettingsUpdate.required.includes('expectedVersion'));
    assert.deepEqual(validated.components.schemas.CreateCoverageAreaRequest.properties.areaType.enum, ['LOCALITY', 'PIN_CODE', 'CITY']);
    assert.match(validated.paths['/api/admin/role-requests/{userPublicId}/{roleKey}/decision'].post.responses[409].description, /COVERAGE_RADIUS_ABOVE_MAXIMUM/);
    assert.match(validated.paths['/api/services/{publicId}/providers'].get.description, /Base Location/);
    for (const [path, method] of [
      ['/api/admin/service-bookings', 'get'],
      ['/api/admin/service-bookings/{bookingId}', 'get'],
      ['/api/admin/settings/service-booking', 'get'],
      ['/api/admin/settings/service-booking', 'put'],
    ]) {
      const op = validated.paths[path] && validated.paths[path][method];
      assert.ok(op, `Phase 6.8A ${method.toUpperCase()} ${path} is documented`);
      assert.deepEqual(op.tags, ['Admin Service Bookings']);
      assert.deepEqual(op.security, [{ AdminBearerAuth: [] }]);
      assert.ok(op.responses[401] && op.responses[403], `${method.toUpperCase()} ${path} documents 401 and 403`);
    }
    // Read-only for admins: no write operation on a booking.
    for (const method of ['post', 'put', 'patch', 'delete']) {
      assert.equal(validated.paths['/api/admin/service-bookings/{bookingId}'][method], undefined);
    }
    assert.ok(validated.paths['/api/admin/settings/service-booking'].put.responses[409], 'stale save documented (409)');
    assert.equal(validated.components.schemas.ServiceBookingSettingsUpdate.additionalProperties, false);
    assert.deepEqual(validated.components.schemas.ServiceBookingSettingsUpdate.required, ['cancelCutoffMinutes', 'expectedVersion']);
    for (const [path, method] of [
      ['/api/services/{publicId}/bookings', 'post'],
      ['/api/customer/bookings', 'get'],
      ['/api/customer/bookings/{bookingId}', 'get'],
      ['/api/customer/bookings/{bookingId}/cancel', 'post'],
      ['/api/provider/bookings', 'get'],
      ['/api/provider/bookings/{bookingId}', 'get'],
      ['/api/provider/bookings/{bookingId}/accept', 'post'],
      ['/api/provider/bookings/{bookingId}/reject', 'post'],
    ]) {
      const op = validated.paths[path] && validated.paths[path][method];
      assert.ok(op, `Phase 6.8 ${method.toUpperCase()} ${path} is documented`);
      assert.deepEqual(op.tags, ['Service Bookings']);
      assert.deepEqual(op.security, [{ AppBearerAuth: [] }]);
      assert.ok(op.responses[401] && op.responses[403], `${method.toUpperCase()} ${path} documents 401 and 403`);
    }
    assert.equal(validated.components.schemas.CreateBookingRequest.additionalProperties, false);
    assert.equal('price' in validated.components.schemas.CreateBookingRequest.properties, false);
    for (const [path, method] of [
      ['/api/customer/addresses', 'get'],
      ['/api/customer/addresses', 'post'],
      ['/api/customer/addresses/{addressId}', 'get'],
      ['/api/customer/addresses/{addressId}', 'patch'],
      ['/api/customer/addresses/{addressId}', 'delete'],
      ['/api/customer/addresses/{addressId}/default', 'patch'],
    ]) {
      const op = validated.paths[path] && validated.paths[path][method];
      assert.ok(op, `Phase 6.7 ${method.toUpperCase()} ${path} is documented`);
      assert.deepEqual(op.security, [{ AppBearerAuth: [] }]);
      assert.ok(op.responses[401] && op.responses[403], `${method.toUpperCase()} ${path} documents 401 and 403`);
    }
    assert.match(validated.paths['/api/services/{publicId}/providers'].get.description, /ADDRESS_LOCATION_MISSING/);
    for (const [path, method] of [
      ['/api/services/categories', 'get'],
      ['/api/services', 'get'],
      ['/api/services/{publicId}', 'get'],
      ['/api/provider/service-areas', 'get'],
      ['/api/provider/service-areas', 'post'],
      ['/api/provider/service-areas/{areaId}', 'patch'],
      ['/api/provider/service-areas/{areaId}', 'delete'],
      ['/api/provider/availability', 'get'],
      ['/api/provider/availability', 'patch'],
      ['/api/provider/availability/heartbeat', 'post'],
      ['/api/services/{publicId}/providers', 'get'],
      ['/api/admin/settings/discovery', 'get'],
      ['/api/admin/settings/discovery', 'put'],
    ]) {
      assert.ok(validated.paths[path] && validated.paths[path][method], `Phase 6.4 ${method.toUpperCase()} ${path} is documented`);
    }
    // Dedicated per-user rate limits (counted instead of the general limit).
    for (const [path, method, limit] of [
      ['/api/services/{publicId}/providers', 'get', '60 requests / minute'],
      ['/api/provider/availability', 'get', '30 requests / minute'],
      ['/api/provider/availability', 'patch', '10 requests / minute'],
      ['/api/provider/availability/heartbeat', 'post', '6 requests / minute'],
    ]) {
      const op = validated.paths[path][method];
      assert.match(op.description, new RegExp(`Rate limit: ${limit}`), `${method.toUpperCase()} ${path} documents its limit`);
      assert.match(op.responses[429].description, /Dedicated per-user rate limit/);
      assert.equal(op.responses[429].content['application/json'].example.code, 'RATE_LIMITED');
    }
    assert.match(validated.info.description, /General API\*\*: 100 requests \/ 15 minutes/);
    assert.ok(validated.paths['/api/admin/services/{publicId}/listings'].get, 'Admin provider listings GET is documented');
    assert.ok(validated.paths['/api/admin/service-listings/{id}/decision'].post, 'Admin listing decision is documented');
    assert.ok(validated.paths['/api/provider/services'].post, 'Provider listing create is documented');
    assert.ok(validated.paths['/api/provider/service-catalog'].get, 'Provider catalog lookup is documented');
    assert.ok(validated.paths['/api/auth/google'].post, 'Google Login is documented');
    assert.ok(validated.paths['/api/admin/service-categories'].get, 'Service Categories GET is documented');
    assert.ok(validated.paths['/api/admin/services'].get, 'Service Catalog GET is documented');
    assert.ok(validated.paths['/api/admin/job-categories'].get, 'Job Categories GET is documented');
    assert.ok(validated.paths['/api/admin/jobs/{publicId}/status'].patch, 'Job status change is documented');
  });

  test('GET /api-docs.json serves the raw OpenAPI JSON spec', async () => {
    const res = await api.get('/api-docs.json');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /application\/json/);
    assert.equal(res.json.openapi, '3.0.3');
    assert.ok(res.json.paths['/api/auth/login']);
    assert.ok(res.json.paths['/api/admin/auth/login']);
  });

  test('GET /api-docs/ loads Swagger UI HTML without weakening /api/* CSP', async () => {
    const uiRes = await api.raw('GET', '/api-docs/');
    assert.equal(uiRes.status, 200);
    assert.match(uiRes.headers['content-type'], /text\/html/);
    assert.match(uiRes.text, /swagger-ui/i);

    const apiRes = await api.get('/api/health');
    assert.match(apiRes.headers['content-security-policy'], /default-src 'none'/);
  });
});

