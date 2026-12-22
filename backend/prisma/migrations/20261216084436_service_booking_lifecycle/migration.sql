-- 20261216084436_service_booking_lifecycle
-- Approved by the owner on 2026-12-16 ("migrate it") after a verified, restore-tested backup:
-- D:\Backups\parabandhu_seva\parabandhu_seva_2026-12-16_before-20261216084436_service_booking_lifecycle.sql
-- Phase 6.8 Service Booking Management: immutable service snapshot, listing price at booking
-- time, repeat-safe creation (idempotency key), status-change bookkeeping, and an append-only
-- booking event history (who changed what, when and why; the later notification hook).
--
-- Reviewed (MariaDB checklist, PRISMA_MIGRATION_WORKFLOW.md section 6):
--   * service_bookings: ONE ALTER TABLE with ADD COLUMN / ADD UNIQUE KEY / ADD CONSTRAINT CHECK
--     only. No MODIFY or CHANGE, so existing columns keep their CHECKs (address_snapshot
--     json_valid, chk_service_booking_amount) and updated_at keeps ON UPDATE CURRENT_TIMESTAMP(3).
--     Every new column is NULL or has a DEFAULT, so existing rows (0 at preparation time) stay
--     valid: currency becomes 'INR', the others NULL. No data is changed.
--   * service_snapshot: LONGTEXT utf8mb4_bin + CHECK (json_valid) - the address_snapshot convention.
--     NULL is allowed only for rows created before this migration; the API always writes it.
--   * chk_service_booking_listed_price: listed_price is NULL or >= 0.
--   * uq_service_bookings_customer_idempotency (customer_id, idempotency_key): NULL keys never
--     collide, so rows without a key are unaffected.
--   * New table service_booking_events: InnoDB, utf8mb4_unicode_ci, BIGINT UNSIGNED ids,
--     DATETIME(3); metadata is LONGTEXT utf8mb4_bin + CHECK (json_valid).
--     booking_id -> service_bookings(id) ON DELETE CASCADE (bookings are never deleted by the API;
--     service_bookings.customer/provider/service FKs stay RESTRICT).
--     actor_user_id -> users(id) ON DELETE SET NULL (history survives a removed account).
--   * No DROP, RENAME, UPDATE, DELETE or TRUNCATE. No existing enum is changed
--     (service_bookings.status keeps REQUESTED as the "pending" state).
--   * MariaDB commits each DDL statement: if one fails, check with `npx prisma migrate status`.
--
-- Reversal (forward-only; write a NEW migration if ever needed): DROP TABLE service_booking_events,
-- then drop uq_service_bookings_customer_idempotency, chk_service_booking_listed_price and the
-- eight new service_bookings columns (loses the snapshots and history stored in them).

-- AlterTable
ALTER TABLE `service_bookings`
    ADD COLUMN `service_snapshot` LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL CHECK (json_valid(`service_snapshot`)),
    ADD COLUMN `listed_price` DECIMAL(12, 2) NULL,
    ADD COLUMN `currency` CHAR(3) NOT NULL DEFAULT 'INR',
    ADD COLUMN `idempotency_key` VARCHAR(64) NULL,
    ADD COLUMN `status_reason` VARCHAR(500) NULL,
    ADD COLUMN `responded_at` DATETIME(3) NULL,
    ADD COLUMN `cancelled_at` DATETIME(3) NULL,
    ADD COLUMN `cancelled_by` ENUM('CUSTOMER', 'PROVIDER', 'ADMIN', 'SYSTEM') NULL,
    ADD UNIQUE KEY `uq_service_bookings_customer_idempotency` (`customer_id`, `idempotency_key`),
    ADD CONSTRAINT `chk_service_booking_listed_price` CHECK (`listed_price` is null or `listed_price` >= 0);

-- CreateTable
CREATE TABLE `service_booking_events` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `booking_id` BIGINT UNSIGNED NOT NULL,
    `event_type` VARCHAR(40) NOT NULL,
    `from_status` ENUM('REQUESTED', 'ACCEPTED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED') NULL,
    `to_status` ENUM('REQUESTED', 'ACCEPTED', 'REJECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DISPUTED') NOT NULL,
    `actor_user_id` BIGINT UNSIGNED NULL,
    `actor_role` VARCHAR(30) NOT NULL,
    `reason` VARCHAR(500) NULL,
    `metadata` LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL CHECK (json_valid(`metadata`)),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_service_booking_events_booking`(`booking_id`, `created_at`),
    INDEX `fk_service_booking_events_actor`(`actor_user_id`),
    INDEX `idx_service_booking_events_type`(`event_type`, `created_at`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_service_booking_events_booking` FOREIGN KEY (`booking_id`) REFERENCES `service_bookings`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT `fk_service_booking_events_actor` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
