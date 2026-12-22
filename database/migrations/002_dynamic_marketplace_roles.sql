-- Migration 002: dynamic marketplace roles (Stage 1 - database only)
--
-- What it does (adds only; nothing is dropped, recreated, moved or deleted):
--   1. roles: adds configuration columns (description, is_active, is_system,
--      self_requestable, approval_required, profile_schema, sort_order, updated_at).
--   2. Marks the 9 existing built-in roles as system roles and copies their
--      CURRENT policy from backend/src/constants/rolePolicy.js. Role ids, role
--      keys and every user_roles row stay exactly as they are.
--   3. Protects CUSTOMER at the database level: it must stay active and system-managed.
--   4. Creates user_role_profiles: generic profiles for roles created later by the
--      Super Admin. Built-in roles keep their own profile tables (provider_profiles,
--      seller_profiles, doctor_profiles, advocate_profiles, rider_profiles,
--      employer_profiles); no data is moved into this table.
--   5. employer_profiles.verification_status: adds 'SUSPENDED' at the END of the
--      list. Existing rows keep their values (REJECTED rows are NOT converted).
--
-- The API code does not read the new columns yet (Stage 1 is database-only), so
-- app and admin behaviour is unchanged.
--
-- Safety:
--   * scripts/migrate.js applies this file once and records it in schema_migrations.
--   * Running it again by hand is also harmless: IF [NOT] EXISTS clauses, an
--     idempotent MODIFY, and a backfill that only touches roles not yet marked as
--     system roles (so later changes are never overwritten).
--   * Requires MariaDB 10.4+ (ADD COLUMN IF NOT EXISTS, DROP CONSTRAINT IF EXISTS;
--     JSON is stored as LONGTEXT with an automatic JSON_VALID check).
--   * Rollback: database/migrations/rollback/002_dynamic_marketplace_roles.down.sql

-- 1. Role configuration columns. Defaults are the SAFE choice for any role added
--    later: active, not a system role, cannot be self-requested until configured,
--    needs approval.
ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS description VARCHAR(255) NULL AFTER display_name,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE AFTER description,
  ADD COLUMN IF NOT EXISTS is_system BOOLEAN NOT NULL DEFAULT FALSE AFTER is_active,
  ADD COLUMN IF NOT EXISTS self_requestable BOOLEAN NOT NULL DEFAULT FALSE AFTER is_system,
  ADD COLUMN IF NOT EXISTS approval_required BOOLEAN NOT NULL DEFAULT TRUE AFTER self_requestable,
  ADD COLUMN IF NOT EXISTS profile_schema JSON NULL AFTER approval_required,
  ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0 AFTER profile_schema,
  ADD COLUMN IF NOT EXISTS updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) AFTER created_at;

-- 2. Built-in roles: same policy as rolePolicy.js today.
--      CUSTOMER          auto-assigned at registration: not requestable, no approval
--      JOB_SEEKER        requestable, no approval
--      RESTAURANT_OWNER  requestable, no approval (each restaurant is approved separately)
--      SERVICE_PROVIDER, SELLER, EMPLOYER, DOCTOR, ADVOCATE, RIDER: requestable, need approval
--    sort_order follows the existing id order. Only rows not yet marked as system
--    roles are touched, so re-running never resets anything.
UPDATE roles
   SET is_system = TRUE,
       is_active = TRUE,
       self_requestable = CASE WHEN role_key = 'CUSTOMER' THEN FALSE ELSE TRUE END,
       approval_required = CASE
         WHEN role_key IN ('SERVICE_PROVIDER', 'SELLER', 'EMPLOYER', 'DOCTOR', 'ADVOCATE', 'RIDER') THEN TRUE
         ELSE FALSE
       END,
       sort_order = id
 WHERE is_system = FALSE
   AND role_key IN ('CUSTOMER', 'SERVICE_PROVIDER', 'SELLER', 'JOB_SEEKER', 'EMPLOYER',
                    'DOCTOR', 'ADVOCATE', 'RIDER', 'RESTAURANT_OWNER');

-- 3. CUSTOMER can never be deactivated or stop being a system role.
--    (Deleting it is already blocked while any user holds it: user_roles.role_id is
--    ON DELETE RESTRICT. The admin API added in a later stage will refuse it outright.)
ALTER TABLE roles DROP CONSTRAINT IF EXISTS chk_roles_customer_protected;
ALTER TABLE roles
  ADD CONSTRAINT chk_roles_customer_protected
  CHECK (role_key <> 'CUSTOMER' OR (is_active = TRUE AND is_system = TRUE));

-- 4. Generic profiles for Admin-created marketplace roles.
--    * One profile per (user, role): uq_user_role_profiles_user_role.
--    * role_id ON DELETE RESTRICT: a role that has profiles cannot be deleted
--      (roles are deactivated instead), so no profile can point at a missing role.
--    * user_id ON DELETE CASCADE: same rule as the six built-in profile tables.
--      Accounts are normally soft-deleted (users.status = 'DELETED'), which keeps the row.
--    * reviewed_by -> users.id ON DELETE SET NULL: same convention as
--      provider_documents.reviewed_by and service_listings.approved_by.
--    * Decision history (who, when, from -> to, note) is kept in admin_audit_logs,
--      exactly as for the built-in roles; this row holds the current state.
CREATE TABLE IF NOT EXISTS user_role_profiles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  role_id BIGINT UNSIGNED NOT NULL,
  profile_data JSON NULL,
  status ENUM('PENDING','APPROVED','REJECTED','SUSPENDED') NOT NULL DEFAULT 'PENDING',
  rejection_reason VARCHAR(500) NULL,
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_user_role_profiles_user_role (user_id, role_id),
  INDEX idx_user_role_profiles_role_status (role_id, status, created_at),
  INDEX idx_user_role_profiles_reviewer (reviewed_by),
  CONSTRAINT fk_user_role_profiles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_user_role_profiles_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE RESTRICT,
  CONSTRAINT fk_user_role_profiles_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Employers can now be SUSPENDED like the other professional profiles.
--    Appending a value keeps every stored value unchanged.
ALTER TABLE employer_profiles
  MODIFY COLUMN verification_status ENUM('PENDING','APPROVED','REJECTED','SUSPENDED') NOT NULL DEFAULT 'PENDING';
