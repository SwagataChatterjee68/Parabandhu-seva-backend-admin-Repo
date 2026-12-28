-- Weekly working hours of service providers.
-- ADDITIVE ONLY: one new, empty table. No existing table, column or row is changed.
-- A provider without rows stays bookable at any time, as before.
-- Reversal (a new migration, if ever needed): DROP TABLE provider_working_hours.

CREATE TABLE `provider_working_hours` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `provider_id` BIGINT UNSIGNED NOT NULL,
    `weekday` TINYINT UNSIGNED NOT NULL,
    `start_minute` SMALLINT UNSIGNED NOT NULL,
    `end_minute` SMALLINT UNSIGNED NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uq_provider_working_hours_day`(`provider_id`, `weekday`),
    PRIMARY KEY (`id`),
    CONSTRAINT `chk_provider_working_hours_day` CHECK (`weekday` <= 6),
    CONSTRAINT `chk_provider_working_hours_time` CHECK (`start_minute` < `end_minute` AND `end_minute` <= 1440),
    CONSTRAINT `fk_provider_working_hours_provider` FOREIGN KEY (`provider_id`) REFERENCES `provider_profiles`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
