-- Legal Services, migration 3 of 3: cases, documents and complaints.
-- ADDITIVE ONLY: 7 new, empty tables. No existing table, column or row is changed.
--
-- Reviewed for MariaDB 10.4 (local) and MySQL 8.4 (live):
--   * Files are never stored here: storage_key points to an encrypted file in private storage.
--   * A document belongs to exactly one appointment OR one case. The service enforces this;
--     there is no CHECK, because MySQL limits CHECK rules on foreign key columns.
--   * Cases, documents and complaints use ON DELETE RESTRICT, so deleting a user, advocate or
--     appointment can never silently delete them.
-- Reversal (a new migration, if ever needed): drop the 7 tables in reverse order.

CREATE TABLE `legal_cases` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `case_code` VARCHAR(32) NOT NULL,
    `client_id` BIGINT UNSIGNED NOT NULL,
    `advocate_id` BIGINT UNSIGNED NOT NULL,
    `source_appointment_id` BIGINT UNSIGNED NOT NULL,
    `practice_area_id` BIGINT UNSIGNED NULL,
    `title` VARCHAR(180) NOT NULL,
    `description` TEXT NULL,
    `court_name` VARCHAR(180) NULL,
    `court_case_no` VARCHAR(80) NULL,
    `cnr_number` CHAR(16) NULL,
    `status` ENUM('PROPOSED', 'ACTIVE', 'ON_HOLD', 'CLOSED', 'DECLINED', 'WITHDRAWN') NOT NULL DEFAULT 'PROPOSED',
    `closing_note` TEXT NULL,
    `consent_version` VARCHAR(20) NULL,
    `accepted_at` DATETIME(3) NULL,
    `closed_at` DATETIME(3) NULL,
    `purge_after` DATE NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uq_legal_cases_code`(`case_code`),
    INDEX `idx_legal_cases_client`(`client_id`, `status`, `updated_at`),
    INDEX `idx_legal_cases_advocate`(`advocate_id`, `status`, `updated_at`),
    INDEX `idx_legal_cases_purge`(`status`, `purge_after`),
    INDEX `fk_legal_cases_appointment`(`source_appointment_id`),
    INDEX `fk_legal_cases_practice_area`(`practice_area_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_legal_cases_client` FOREIGN KEY (`client_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_cases_advocate` FOREIGN KEY (`advocate_id`) REFERENCES `advocate_profiles`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_cases_appointment` FOREIGN KEY (`source_appointment_id`) REFERENCES `advocate_appointments`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_cases_practice_area` FOREIGN KEY (`practice_area_id`) REFERENCES `legal_practice_areas`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `legal_case_hearings` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `case_id` BIGINT UNSIGNED NOT NULL,
    `hearing_at` DATETIME(3) NOT NULL,
    `purpose` VARCHAR(255) NULL,
    `court_room` VARCHAR(120) NULL,
    `status` ENUM('SCHEDULED', 'COMPLETED', 'ADJOURNED', 'CANCELLED') NOT NULL DEFAULT 'SCHEDULED',
    `result` TEXT NULL,
    `reminded_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

    INDEX `idx_legal_case_hearings_case`(`case_id`, `hearing_at`),
    INDEX `idx_legal_case_hearings_status`(`status`, `hearing_at`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_legal_case_hearings_case` FOREIGN KEY (`case_id`) REFERENCES `legal_cases`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `legal_case_notes` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `case_id` BIGINT UNSIGNED NOT NULL,
    `author_user_id` BIGINT UNSIGNED NOT NULL,
    `visibility` ENUM('SHARED', 'PRIVATE') NOT NULL,
    `body` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    `deleted_at` DATETIME(3) NULL,

    INDEX `idx_legal_case_notes_case`(`case_id`, `created_at`),
    INDEX `fk_legal_case_notes_author`(`author_user_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_legal_case_notes_case` FOREIGN KEY (`case_id`) REFERENCES `legal_cases`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_case_notes_author` FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `legal_case_events` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `case_id` BIGINT UNSIGNED NOT NULL,
    `event_type` VARCHAR(40) NOT NULL,
    `from_status` ENUM('PROPOSED', 'ACTIVE', 'ON_HOLD', 'CLOSED', 'DECLINED', 'WITHDRAWN') NULL,
    `to_status` ENUM('PROPOSED', 'ACTIVE', 'ON_HOLD', 'CLOSED', 'DECLINED', 'WITHDRAWN') NOT NULL,
    `actor_user_id` BIGINT UNSIGNED NULL,
    `actor_role` VARCHAR(30) NOT NULL,
    `reason` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_legal_case_events_case`(`case_id`, `created_at`),
    INDEX `fk_legal_case_events_actor`(`actor_user_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_legal_case_events_case` FOREIGN KEY (`case_id`) REFERENCES `legal_cases`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_case_events_actor` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `legal_documents` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `public_id` CHAR(36) NOT NULL,
    `appointment_id` BIGINT UNSIGNED NULL,
    `case_id` BIGINT UNSIGNED NULL,
    `uploaded_by` BIGINT UNSIGNED NOT NULL,
    `category` ENUM('IDENTITY', 'EVIDENCE', 'COURT_ORDER', 'PETITION', 'AGREEMENT', 'NOTICE', 'OTHER') NOT NULL,
    `visibility` ENUM('SHARED', 'PRIVATE') NOT NULL,
    `title` VARCHAR(180) NOT NULL,
    `storage_key` VARCHAR(255) NOT NULL,
    `mime_type` VARCHAR(60) NOT NULL,
    `size_bytes` INT UNSIGNED NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `key_version` SMALLINT UNSIGNED NOT NULL,
    `iv` BINARY(12) NOT NULL,
    `auth_tag` BINARY(16) NOT NULL,
    `scanned_at` DATETIME(3) NOT NULL,
    `scan_engine` VARCHAR(80) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deleted_at` DATETIME(3) NULL,
    `file_removed_at` DATETIME(3) NULL,

    UNIQUE INDEX `uq_legal_documents_public_id`(`public_id`),
    INDEX `idx_legal_documents_case`(`case_id`, `deleted_at`, `created_at`),
    INDEX `idx_legal_documents_appointment`(`appointment_id`, `deleted_at`),
    INDEX `idx_legal_documents_cleanup`(`file_removed_at`, `deleted_at`),
    INDEX `fk_legal_documents_uploader`(`uploaded_by`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_legal_documents_appointment` FOREIGN KEY (`appointment_id`) REFERENCES `advocate_appointments`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_documents_case` FOREIGN KEY (`case_id`) REFERENCES `legal_cases`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_documents_uploader` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `legal_document_access_logs` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `document_id` BIGINT UNSIGNED NOT NULL,
    `user_id` BIGINT UNSIGNED NULL,
    `action` ENUM('UPLOAD', 'VIEW', 'DELETE') NOT NULL,
    `ip_address` VARCHAR(45) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_legal_document_access_document`(`document_id`, `created_at`),
    INDEX `fk_legal_document_access_user`(`user_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_legal_document_access_document` FOREIGN KEY (`document_id`) REFERENCES `legal_documents`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_document_access_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `legal_complaints` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `complaint_code` VARCHAR(32) NOT NULL,
    `complainant_id` BIGINT UNSIGNED NOT NULL,
    `appointment_id` BIGINT UNSIGNED NULL,
    `case_id` BIGINT UNSIGNED NULL,
    `category` ENUM('NO_SHOW', 'CONDUCT', 'FEE', 'PRIVACY', 'FALSE_PROFILE', 'OTHER') NOT NULL,
    `description` TEXT NOT NULL,
    `status` ENUM('OPEN', 'IN_REVIEW', 'RESOLVED', 'REJECTED') NOT NULL DEFAULT 'OPEN',
    `resolution_note` TEXT NULL,
    `handled_by_admin_id` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    `closed_at` DATETIME(3) NULL,

    UNIQUE INDEX `uq_legal_complaints_code`(`complaint_code`),
    INDEX `idx_legal_complaints_status`(`status`, `created_at`),
    INDEX `idx_legal_complaints_complainant`(`complainant_id`, `created_at`),
    INDEX `fk_legal_complaints_appointment`(`appointment_id`),
    INDEX `fk_legal_complaints_case`(`case_id`),
    INDEX `fk_legal_complaints_admin`(`handled_by_admin_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_legal_complaints_complainant` FOREIGN KEY (`complainant_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_complaints_appointment` FOREIGN KEY (`appointment_id`) REFERENCES `advocate_appointments`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_complaints_case` FOREIGN KEY (`case_id`) REFERENCES `legal_cases`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT `fk_legal_complaints_admin` FOREIGN KEY (`handled_by_admin_id`) REFERENCES `admin_users`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
