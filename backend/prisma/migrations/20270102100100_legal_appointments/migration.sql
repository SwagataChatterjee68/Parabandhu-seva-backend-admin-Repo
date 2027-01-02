-- Legal Services, migration 2 of 3: appointment booking and consultations.
-- ADDITIVE ONLY: new optional columns, keys, one CHECK and one foreign key on
-- advocate_appointments; 2 new, empty tables. No row is inserted, changed or deleted.
--
-- Reviewed for MariaDB 10.4 (local) and MySQL 8.4 (live):
--   * advocate_appointments is changed by ONE ALTER TABLE: it succeeds or fails as a whole.
--   * uq_advocate_appointments_slot is the database's own protection against double booking:
--     active_slot_at equals appointment_at while the slot is held and is NULL after a
--     cancellation. A unique key accepts any number of NULLs, so the slot is free again.
--   * consultation_channel is text checked in code, so later in-app modes need no change here.
--   * The missing chk_advocate_appointment_fee of the live database is NOT restored here.
-- Reversal (a new migration, if ever needed): drop the 2 tables and the added columns and keys.

ALTER TABLE `advocate_appointments`
    ADD COLUMN `practice_area_id` BIGINT UNSIGNED NULL,
    ADD COLUMN `consultation_channel` VARCHAR(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `ends_at` DATETIME(3) NULL,
    ADD COLUMN `active_slot_at` DATETIME(3) NULL,
    ADD COLUMN `currency` CHAR(3) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'INR',
    ADD COLUMN `idempotency_key` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `status_reason` VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `cancelled_by` ENUM('CLIENT', 'ADVOCATE', 'ADMIN', 'SYSTEM') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `responded_at` DATETIME(3) NULL,
    ADD COLUMN `cancelled_at` DATETIME(3) NULL,
    ADD COLUMN `completed_at` DATETIME(3) NULL,
    ADD COLUMN `consent_version` VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `consented_at` DATETIME(3) NULL,
    ADD COLUMN `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    ADD UNIQUE INDEX `uq_advocate_appointments_slot`(`advocate_id`, `active_slot_at`),
    ADD UNIQUE INDEX `uq_advocate_appointments_idempotency`(`client_id`, `idempotency_key`),
    ADD INDEX `fk_advocate_appointments_practice_area`(`practice_area_id`),
    ADD CONSTRAINT `chk_advocate_appointment_time` CHECK (`ends_at` is null or `ends_at` > `appointment_at`),
    ADD CONSTRAINT `fk_advocate_appointments_practice_area` FOREIGN KEY (`practice_area_id`) REFERENCES `legal_practice_areas`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE `advocate_appointment_events` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `appointment_id` BIGINT UNSIGNED NOT NULL,
    `event_type` VARCHAR(40) NOT NULL,
    `from_status` ENUM('PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW') NULL,
    `to_status` ENUM('PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW') NOT NULL,
    `actor_user_id` BIGINT UNSIGNED NULL,
    `actor_role` VARCHAR(30) NOT NULL,
    `reason` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_advocate_appointment_events_appointment`(`appointment_id`, `created_at`),
    INDEX `fk_advocate_appointment_events_actor`(`actor_user_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_advocate_appointment_events_appointment` FOREIGN KEY (`appointment_id`) REFERENCES `advocate_appointments`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT `fk_advocate_appointment_events_actor` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `advocate_consultations` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `appointment_id` BIGINT UNSIGNED NOT NULL,
    `meeting_url` VARCHAR(500) NULL,
    `joining_note` VARCHAR(500) NULL,
    `address_snapshot` VARCHAR(500) NULL,
    `shared_summary` TEXT NULL,
    `next_steps` TEXT NULL,
    `shared_at` DATETIME(3) NULL,
    `private_note` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uq_advocate_consultations_appointment`(`appointment_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_advocate_consultations_appointment` FOREIGN KEY (`appointment_id`) REFERENCES `advocate_appointments`(`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
