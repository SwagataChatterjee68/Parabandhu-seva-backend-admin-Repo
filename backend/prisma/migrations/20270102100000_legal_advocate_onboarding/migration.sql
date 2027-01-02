-- Legal Services, migration 1 of 3: practice areas, advocate onboarding and availability.
-- ADDITIVE ONLY: 4 new, empty tables; new columns and one index on advocate_profiles; one
-- unique key on advocate_availability. No row is inserted, changed or deleted.
--
-- Reviewed for MariaDB 10.4 (local) and MySQL 8.4 (live):
--   * Each existing table is changed by ONE ALTER TABLE, so that statement succeeds or fails as a whole.
--   * Every new column is optional or has a default. Existing columns, keys, CHECK rules and
--     foreign keys are untouched, including the known differences of the live database.
--   * Text columns state their collation, because table defaults differ in some databases.
--   * uq_advocate_availability_start fails (and changes nothing) if duplicate rows exist.
-- Reversal (a new migration, if ever needed): drop the 4 tables and the added columns and keys.

CREATE TABLE `legal_practice_areas` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `area_key` VARCHAR(60) NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `description` VARCHAR(500) NULL,
    `sort_order` INT NOT NULL DEFAULT 0,
    `is_active` BOOLEAN NOT NULL DEFAULT TRUE,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uq_legal_practice_areas_key`(`area_key`),
    INDEX `idx_legal_practice_areas_active`(`is_active`, `sort_order`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE `advocate_profiles`
    ADD COLUMN `state_bar_council` VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `enrolled_on` DATE NULL,
    ADD COLUMN `languages` LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL CHECK (json_valid(`languages`)),
    ADD COLUMN `office_address` VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `city` VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `district` VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `state` VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `postal_code` VARCHAR(12) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `offers_in_person` BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN `offers_online` BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN `offers_phone` BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN `accepting_appointments` BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN `verified_at` DATETIME(3) NULL,
    ADD COLUMN `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    ADD INDEX `idx_advocate_profiles_search`(`verification_status`, `accepting_appointments`, `city`);

ALTER TABLE `advocate_availability`
    ADD UNIQUE INDEX `uq_advocate_availability_start`(`advocate_id`, `weekday`, `start_time`);

CREATE TABLE `advocate_practice_areas` (
    `advocate_id` BIGINT UNSIGNED NOT NULL,
    `practice_area_id` BIGINT UNSIGNED NOT NULL,

    INDEX `idx_advocate_practice_areas_area`(`practice_area_id`, `advocate_id`),
    PRIMARY KEY (`advocate_id`, `practice_area_id`),
    CONSTRAINT `fk_advocate_practice_areas_advocate` FOREIGN KEY (`advocate_id`) REFERENCES `advocate_profiles`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT `fk_advocate_practice_areas_area` FOREIGN KEY (`practice_area_id`) REFERENCES `legal_practice_areas`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `advocate_documents` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `public_id` CHAR(36) NOT NULL,
    `advocate_id` BIGINT UNSIGNED NOT NULL,
    `document_type` VARCHAR(40) NOT NULL,
    `storage_key` VARCHAR(255) NOT NULL,
    `mime_type` VARCHAR(60) NOT NULL,
    `size_bytes` INT UNSIGNED NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `key_version` SMALLINT UNSIGNED NOT NULL,
    `iv` BINARY(12) NOT NULL,
    `auth_tag` BINARY(16) NOT NULL,
    `scanned_at` DATETIME(3) NOT NULL,
    `scan_engine` VARCHAR(80) NOT NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `review_note` VARCHAR(500) NULL,
    `reviewed_by_admin_id` BIGINT UNSIGNED NULL,
    `reviewed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uq_advocate_documents_public_id`(`public_id`),
    UNIQUE INDEX `uq_advocate_documents_type`(`advocate_id`, `document_type`),
    INDEX `idx_advocate_documents_status`(`status`, `created_at`),
    INDEX `fk_advocate_documents_reviewer`(`reviewed_by_admin_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_advocate_documents_advocate` FOREIGN KEY (`advocate_id`) REFERENCES `advocate_profiles`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT `fk_advocate_documents_reviewer` FOREIGN KEY (`reviewed_by_admin_id`) REFERENCES `admin_users`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `advocate_time_off` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `advocate_id` BIGINT UNSIGNED NOT NULL,
    `starts_at` DATETIME(3) NOT NULL,
    `ends_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_advocate_time_off_period`(`advocate_id`, `starts_at`, `ends_at`),
    PRIMARY KEY (`id`),
    CONSTRAINT `chk_advocate_time_off_period` CHECK (`ends_at` > `starts_at`),
    CONSTRAINT `fk_advocate_time_off_advocate` FOREIGN KEY (`advocate_id`) REFERENCES `advocate_profiles`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
