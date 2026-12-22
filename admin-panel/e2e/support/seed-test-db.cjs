// Creates the e2e admin accounts in the TEST database. Run by playwright.config.mjs
// (after `npm run test:db` rebuilt the database, before the backend starts).
// Refuses to touch any database whose name does not end in "_test".
const path = require("node:path");

process.env.NODE_ENV = "test";
process.env.DB_NAME = process.env.DB_NAME || "parabandhu_seva_test";
process.env.BCRYPT_ROUNDS = process.env.BCRYPT_ROUNDS || "4";
if (!/_test$/.test(process.env.DB_NAME)) {
  console.error(`[e2e-seed] Refusing to seed "${process.env.DB_NAME}": the database name must end in _test`);
  process.exit(1);
}

const backend = path.resolve(__dirname, "../../../backend");
const f = require(path.join(backend, "tests/helpers/factory.js"));
const { ACCOUNTS, APP_USERS } = require("./accounts.cjs");

// Role-request rows (profile tables) for the Stage E tests. Columns come from
// database/schema.sql; required fields only, all values test-only.
const PROFILE_ROWS = {
  RIDER: (userId, status) =>
    f.db.query(
      "INSERT INTO rider_profiles (user_id, vehicle_type, vehicle_number, verification_status) VALUES (?, 'MOTORCYCLE', 'E2E-0001', ?)",
      [userId, status]
    ),
  SELLER: (userId, status) =>
    f.db.query("INSERT INTO seller_profiles (user_id, business_name, verification_status) VALUES (?, 'E2E Test Shop', ?)", [userId, status]),
  ADVOCATE: (userId, status) =>
    f.db.query(
      "INSERT INTO advocate_profiles (user_id, practice_area, bar_registration_no, verification_status) VALUES (?, 'Civil', 'E2E-BAR-1', ?)",
      [userId, status]
    ),
  DOCTOR: (userId, status) =>
    f.db.query(
      "INSERT INTO doctor_profiles (user_id, specialization, registration_no, verification_status) VALUES (?, 'General', 'E2E-REG-1', ?)",
      [userId, status]
    ),
};

const grantRole = (userId, roleKey) =>
  f.db.query("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE role_key = ?", [userId, roleKey]);

async function main() {
  await f.ensureSuperAdmin();
  for (const key of ["auditor", "analyst", "disabled", "manager", "reviewer"]) {
    const account = ACCOUNTS[key];
    const admin = await f.createAdmin({ permissions: account.permissions, adminStatus: account.adminStatus || "ACTIVE" });
    await f.db.query("UPDATE users SET email = ?, full_name = ? WHERE id = ?", [account.email, `E2E ${key}`, admin.id]);
  }
  for (const spec of Object.values(APP_USERS)) {
    const user = await f.createUserDirect({ email: spec.email, status: spec.status || "ACTIVE" });
    await f.db.query("UPDATE users SET full_name = ? WHERE id = ?", [spec.name, user.id]);
    if (spec.createdAt) await f.db.query("UPDATE users SET created_at = ? WHERE id = ?", [spec.createdAt, user.id]);
    if (spec.role) await grantRole(user.id, spec.role);
    if (spec.profile) {
      await PROFILE_ROWS[spec.profile.roleKey](user.id, spec.profile.status);
      if (spec.profile.status === "APPROVED") await grantRole(user.id, spec.profile.roleKey);
    }
  }
  console.log("[e2e-seed] Test admin accounts and test users ready.");
}

main()
  .then(() => f.db.closePool())
  .catch(async (err) => {
    console.error(`[e2e-seed] Failed: ${err.code || ""} ${err.message}`);
    await f.db.closePool().catch(() => {});
    process.exit(1);
  });
