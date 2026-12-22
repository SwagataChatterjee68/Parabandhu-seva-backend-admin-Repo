-- 20261209150009_google_auth_identities
-- Google Login through Firebase Authentication (POST /api/auth/google).
--
-- Reviewed (MariaDB checklist, PRISMA_MIGRATION_WORKFLOW.md section 6):
--   * users.phone / users.password_hash: only NOT NULL -> NULL. Type, length, collation
--     (table default utf8mb4_unicode_ci) and the UNIQUE KEY `phone` are unchanged. Neither
--     column has a DEFAULT, CHECK, ON UPDATE or JSON_VALID that the MODIFY could lose.
--     Existing rows keep their values; no data is changed.
--   * New table: InnoDB, utf8mb4_unicode_ci, BIGINT UNSIGNED ids, DATETIME(3) timestamps
--     (same conventions as auth_sessions). No CHECK / ON UPDATE / JSON columns.
--   * No DROP, RENAME, UPDATE or DELETE.
--
-- Reversal (forward-only; write a NEW migration if ever needed): DROP TABLE user_auth_identities,
-- then MODIFY phone / password_hash back to NOT NULL - possible only after every Google-only
-- account (password_hash IS NULL or phone IS NULL) has been given values or removed.

-- 1. Google-only accounts have no password and usually no phone number.
--    The password provider rejects accounts without a password hash; email + password
--    registration still requires both values (validators unchanged).
ALTER TABLE users
  MODIFY phone VARCHAR(20) NULL,
  MODIFY password_hash VARCHAR(255) NULL;

-- 2. One row per external sign-in identity. provider_uid is the verified Firebase UID.
--    UNIQUE (provider, provider_uid): the same Google identity always resolves to one user.
--    UNIQUE (user_id, provider): at most one Google identity per account.
CREATE TABLE user_auth_identities (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  provider ENUM('google') NOT NULL,
  provider_uid VARCHAR(128) NOT NULL,
  provider_email VARCHAR(191) NULL,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_used_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_auth_identities_provider_uid (provider, provider_uid),
  UNIQUE KEY uq_user_auth_identities_user_provider (user_id, provider)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE user_auth_identities
  ADD CONSTRAINT fk_user_auth_identities_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT;
