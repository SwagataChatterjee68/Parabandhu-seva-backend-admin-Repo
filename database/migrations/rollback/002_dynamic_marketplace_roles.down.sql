-- ROLLBACK for migration 002 (dynamic marketplace roles).
--
-- NOT run automatically: scripts/migrate.js only reads files directly inside
-- database/migrations, never this rollback folder. Run it by hand, and only after
-- taking a backup (mysqldump).
--
-- IRREVERSIBLE PARTS - read before running:
--   * user_role_profiles is DROPPED: every profile for an Admin-created role is lost.
--     Export it first if it holds anything.
--   * The new roles columns are DROPPED: descriptions, active flags, policies,
--     profile schemas and sort orders are lost. Roles created after migration 002
--     stay in the roles table (with their user_roles rows) as plain roles.
--   * Employers with verification_status = 'SUSPENDED' are changed to 'REJECTED'
--     before the value is removed (MariaDB cannot keep a value that is no longer
--     allowed). After the rollback they cannot be told apart from rejected ones.
--
-- Role ids, role keys and user_roles rows are not touched.

DROP TABLE IF EXISTS user_role_profiles;

ALTER TABLE roles DROP CONSTRAINT IF EXISTS chk_roles_customer_protected;

ALTER TABLE roles
  DROP COLUMN IF EXISTS description,
  DROP COLUMN IF EXISTS is_active,
  DROP COLUMN IF EXISTS is_system,
  DROP COLUMN IF EXISTS self_requestable,
  DROP COLUMN IF EXISTS approval_required,
  DROP COLUMN IF EXISTS profile_schema,
  DROP COLUMN IF EXISTS sort_order,
  DROP COLUMN IF EXISTS updated_at;

UPDATE employer_profiles SET verification_status = 'REJECTED' WHERE verification_status = 'SUSPENDED';
ALTER TABLE employer_profiles
  MODIFY COLUMN verification_status ENUM('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING';

-- Lets scripts/migrate.js apply 002 again later. (schema_migrations exists on any
-- database where scripts/migrate.js applied 002.)
DELETE FROM schema_migrations WHERE name = '002_dynamic_marketplace_roles.sql';
