// Test-only admin accounts for the end-to-end tests.
// They exist ONLY in the isolated test database (parabandhu_seva_test), which is
// rebuilt from scratch before every e2e run. They are never used by the app.
// The Super Admin and the default password are the backend test suite's own
// fixtures (backend/tests/helpers/factory.js).
const SUPER_ADMIN = { email: "superadmin@test.example.com", password: "SuperAdm1nTest!", name: "Test Super Admin" };
const TEST_PASSWORD = "TestPassw0rd!";

const ACCOUNTS = {
  superAdmin: SUPER_ADMIN,
  auditor: { email: "e2e.auditor@test.example.com", password: TEST_PASSWORD, permissions: ["audit_logs.view"] },
  analyst: { email: "e2e.analyst@test.example.com", password: TEST_PASSWORD, permissions: ["users.view"] },
  disabled: { email: "e2e.disabled@test.example.com", password: TEST_PASSWORD, permissions: ["users.view"], adminStatus: "DISABLED" },
  // Stage E
  manager: { email: "e2e.manager@test.example.com", password: TEST_PASSWORD, permissions: ["users.view", "users.manage"] },
  reviewer: { email: "e2e.reviewer@test.example.com", password: TEST_PASSWORD, permissions: ["roles.review"] },
};

// Test-only app users for the Stage E user-management and role-request tests.
// Made-up people (emails end in @test.example.com), created only in the test database.
//   role:    an extra role assigned directly (no approval needed)
//   profile: a role request (profile table row) with the given status
//   createdAt: registration time (UTC), for the date-filter test
const APP_USERS = {
  member: { email: "e2e.member@test.example.com", name: "E2E Member", password: TEST_PASSWORD },
  seeker: { email: "e2e.seeker@test.example.com", name: "E2E Seeker", role: "JOB_SEEKER", createdAt: "2025-01-15 10:00:00" },
  suspended: { email: "e2e.suspended@test.example.com", name: "E2E Suspended", status: "SUSPENDED", password: TEST_PASSWORD },
  rider: { email: "e2e.rider@test.example.com", name: "E2E Rider", profile: { roleKey: "RIDER", status: "PENDING" } },
  seller: { email: "e2e.seller@test.example.com", name: "E2E Seller", profile: { roleKey: "SELLER", status: "PENDING" } },
  doctor: { email: "e2e.doctor@test.example.com", name: "E2E Doctor", profile: { roleKey: "DOCTOR", status: "APPROVED" } },
  // Read-only fixture for the user-details tests (never approved/rejected by a test).
  advocate: { email: "e2e.advocate@test.example.com", name: "E2E Advocate", profile: { roleKey: "ADVOCATE", status: "PENDING" } },
};

module.exports = { ACCOUNTS, APP_USERS, TEST_PASSWORD };
