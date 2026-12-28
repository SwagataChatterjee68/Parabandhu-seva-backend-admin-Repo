-- Latest position of a provider on the way to a booking (one row per booking while sharing).
-- ADDITIVE ONLY: one new, empty table. No existing table, column or row is changed.
-- Reversal (a new migration, if ever needed): DROP TABLE service_booking_locations.

CREATE TABLE `service_booking_locations` (
    `booking_id` BIGINT UNSIGNED NOT NULL,
    `latitude` DECIMAL(10, 7) NOT NULL,
    `longitude` DECIMAL(10, 7) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `idx_service_booking_locations_updated`(`updated_at`),
    PRIMARY KEY (`booking_id`),
    CONSTRAINT `fk_service_booking_locations_booking` FOREIGN KEY (`booking_id`) REFERENCES `service_bookings`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
