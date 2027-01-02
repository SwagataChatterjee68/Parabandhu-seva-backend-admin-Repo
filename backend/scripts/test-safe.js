// Runs ONLY the backend test files that need no database (single-database policy).
//
//   npm run test:safe
//
// The tests run with NODE_ENV=test, so src/config/database.js, src/config/prisma.js,
// prisma.config.js and prisma.deploy.config.js refuse any database access: if one of
// these files ever tried to connect, it would fail instead of reaching parabandhu_seva.
//
// Every other test file creates users, sessions or databases. They cannot run under the
// policy and are NOT run here; `npm test` stops at `npm run test:db`, which refuses.
const path = require('path');
const { spawnSync } = require('child_process');

const SAFE_TEST_FILES = [
  'tests/databasePolicy.test.js', // the single-database guards themselves (no connection)
  'tests/unit.test.js', // pure functions + configuration checks (1 database test is skipped)
  'tests/docs.test.js', // OpenAPI spec and Swagger UI
  'tests/adminServices.test.js', // validators, mocked Prisma services, unauthenticated routes
  'tests/serviceListings.test.js', // catalog <-> provider listing rules, mocked Prisma, unauthenticated routes
  'tests/providerApplication.test.js', // service provider application fields + category/catalog check (mocked mysql2)
  'tests/discovery.test.js', // Phase 6.4: public catalog, service areas, discovery settings/radius/geo/ranking (mocked Prisma)
  'tests/customerAddresses.test.js', // Phase 6.7: saved addresses + saved-address discovery (in-memory Prisma, stubbed login)
  'tests/serviceBookings.test.js', // Phase 6.8: service bookings (in-memory Prisma with locks/rollback, stubbed login)
  'tests/push.test.js', // push notifications to a user's devices + device registration (in-memory Prisma, stubbed login)
  'tests/uploads.test.js', // profile photo + provider documents (in-memory Prisma and storage, stubbed logins)
  'tests/adminServiceBookings.test.js', // Phase 6.8A: admin booking list/detail + booking settings (in-memory Prisma, stubbed admin login)
  'tests/providerCoverage.test.js', // Phase 6.9: provider coverage, coverage settings, approval radius checks (in-memory Prisma / mocked mysql2, stubbed logins)
  'tests/adminProviderCoverage.test.js', // Phase 6.11: Admin provider coverage overview + listings provider filter (in-memory read-only Prisma, stubbed admin login)
  'tests/adminJobs.test.js', // Admin Local Jobs: job categories + jobs (validators, mocked Prisma, stubbed admin routes)
  'tests/localJobs.test.js', // App Local Jobs: browse, apply, post, alerts, govt notices, notifications (mocked Prisma, stubbed login)
  'tests/accountPrivacy.test.js', // delete account + privacy policy (mocked mysql2 / Prisma, stubbed logins)
  'tests/maps.test.js', // address search, map pin, arrival time (fake Google, in-memory login stub)
  'tests/localServicesApp.test.js', // popular services, Trust and Help pages of the app + the Admin page (in-memory Prisma, stubbed admin login)
  'tests/rateLimitArchitecture.test.js', // general vs dedicated rate limits, auth limiters (stub apps + unauthenticated real-app requests)
  'tests/prismaSchema.test.js', // schema file, pinned versions, prisma validate, config refusals
  'tests/prismaBaseline.test.js', // migration files and deployment guard (no connection)
  'tests/prismaWorkflow.test.js', // static migration check on temporary file copies
  'tests/legalOnboarding.test.js', // Legal Services Phase 4: settings and locks, encryption, malware scan, onboarding, review, approval (in-memory Prisma and storage, fake scanner)
  'tests/legalAvailability.test.js', // Legal Services Phase 5: advocate search and profile, weekly hours, leave, slots (in-memory Prisma, stubbed logins)
  'tests/legalAppointments.test.js', // Legal Services Phase 6: booking, answers, other times, consultation, jobs, admin monitoring (in-memory model of locks, stubbed logins)
  'tests/legalCases.test.js', // Legal Services Phase 7: cases, hearings, notes, documents, versions, access log, jobs (in-memory model of locks and storage, fake scanner, stubbed logins)
  'tests/legalComplaints.test.js', // Legal Services Phase 8: complaints of clients, admin answers, overview counts (in-memory model, stubbed logins)
  'tests/legalMigrations.test.js', // Legal Services migration files against schema.prisma (reads files only)
];

const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-force-exit', ...SAFE_TEST_FILES], {
  cwd: path.resolve(__dirname, '..'),
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'test' },
});
process.exit(r.status === null ? 1 : r.status);
