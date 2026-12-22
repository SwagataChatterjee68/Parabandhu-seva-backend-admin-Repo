-- 20261214141009_add_discovery_settings_and_provider_availability
-- Phase 6.4: Admin discovery settings + provider availability for customer discovery.
--
-- Safety checklist:
--   * Creates ONLY two new, empty tables: `platform_settings` and `provider_availability`.
--   * Never drops, alters, or renames any existing table or column.
--   * Never inserts, deletes, or modifies any existing application data
--     (no settings row is inserted: with no row the code uses its validated defaults).
--   * InnoDB, utf8mb4_unicode_ci, BIGINT UNSIGNED ids, DATETIME(3) timestamps.
--   * JSON column follows the existing convention: LONGTEXT utf8mb4_bin + CHECK (json_valid(...)).
--   * Foreign keys reference existing primary keys only:
--       platform_settings.updated_by_admin_id -> admin_users.id      ON DELETE SET NULL
--       provider_availability.provider_id     -> provider_profiles.id ON DELETE CASCADE
--     (adding a foreign key on a NEW table does not lock or rewrite the parent table's rows).

CREATE TABLE `platform_settings` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `setting_key` VARCHAR(100) NOT NULL,
  `setting_value` LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`setting_value`)),
  `updated_by_admin_id` BIGINT UNSIGNED NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_platform_settings_key` (`setting_key`),
  KEY `fk_platform_settings_admin` (`updated_by_admin_id`),
  CONSTRAINT `fk_platform_settings_admin` FOREIGN KEY (`updated_by_admin_id`) REFERENCES `admin_users` (`id`) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `provider_availability` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `provider_id` BIGINT UNSIGNED NOT NULL,
  `is_online` BOOLEAN NOT NULL DEFAULT FALSE,
  `availability_status` ENUM('AVAILABLE', 'BUSY') NOT NULL DEFAULT 'AVAILABLE',
  `last_seen_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_provider_availability_provider` (`provider_id`),
  KEY `idx_provider_availability_state` (`is_online`, `availability_status`, `last_seen_at`),
  CONSTRAINT `fk_provider_availability_provider` FOREIGN KEY (`provider_id`) REFERENCES `provider_profiles` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
