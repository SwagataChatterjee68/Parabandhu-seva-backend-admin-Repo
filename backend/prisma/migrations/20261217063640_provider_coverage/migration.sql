-- 20261217063640_provider_coverage
-- Final approval by the owner on 2026-12-17 ("Final approval granted"; deploy ONLY this migration
-- to parabandhu_seva) after a verified, restore-tested backup. Live row counts re-checked against
-- it immediately before deployment: unchanged (84 tables, 135 rows).
-- Backup: D:\Backups\parabandhu_seva\parabandhu_seva_2026-12-17_before-20261217063640_provider_coverage_final.sql
-- SHA256: a491ab9adf0d78f24819adc00e15da8703db32ffa73ba911e69f24606f5f615a
-- Restore test + dry run of this file in an isolated throwaway MariaDB server: OK.
-- Provider Coverage Management: provider-level Base Location, a coverage radius per requested
-- service (copied to the listing radius on approval), and service-specific Additional Service
-- Areas as map-pin circles (LOCALITY / PIN_CODE / CITY are descriptive labels only; a circle is
-- never claimed to be a locality or PIN boundary). Admin limits live in platform_settings
-- (key provider_coverage) and need no schema change.
--
-- Reviewed (MariaDB checklist, PRISMA_MIGRATION_WORKFLOW.md section 6):
--   * Exactly three ALTER TABLE statements, using only ADD COLUMN / ADD KEY / ADD UNIQUE KEY /
--     ADD CONSTRAINT. No MODIFY, CHANGE, DROP, RENAME, UPDATE, DELETE or TRUNCATE. Existing
--     columns keep their CHECKs (chk_service_area_radius) and ON UPDATE rules.
--   * Every new column is NULL or has a DEFAULT, so existing rows stay valid and unchanged
--     (at preparation: provider_profiles 1, provider_requested_services 1, service_areas 0).
--   * provider_profiles: base_* columns NULL; chk_provider_base_location_pair stops half a GPS pin
--     (latitude without longitude or the reverse). Existing `address` stays the address line.
--     idx_provider_profiles_base_geo supports the discovery bounding box.
--   * provider_requested_services.coverage_radius_km NULL (= use the admin default radius);
--     chk_provider_requested_services_radius: NULL or > 0.
--   * service_areas: service_catalog_id NULL = legacy provider-wide area (kept exactly as today);
--     set = Additional Service Area for that service only. FK -> service_catalog(id)
--     ON DELETE RESTRICT ON UPDATE RESTRICT (owner correction 2026-12-17): deleting a catalog
--     service that still has coverage areas is refused, so coverage data is never silently
--     removed. Deactivating / unpublishing a catalog service changes no coverage row.
--     area_type ENUM NULL (legacy rows have no type). created_at / updated_at DATETIME(3) with
--     DEFAULT CURRENT_TIMESTAMP(3); updated_at also ON UPDATE CURRENT_TIMESTAMP(3).
--     uq_service_areas_provider_service_circle: the same circle cannot be added twice for one
--     provider + service. NULL service_catalog_id never collides, so legacy rows are unaffected
--     (the legacy API keeps its own duplicate check).
--   * MariaDB commits each DDL statement: if one fails, check with `npx prisma migrate status`.
--
-- Reversal (forward-only; write a NEW migration if ever needed): on service_areas drop
-- fk_service_areas_service_catalog, uq_service_areas_provider_service_circle,
-- idx_service_areas_service_catalog and the 4 new columns; on provider_requested_services drop
-- chk_provider_requested_services_radius and coverage_radius_km; on provider_profiles drop
-- chk_provider_base_location_pair, idx_provider_profiles_base_geo and the 9 base_* columns.
-- (Loses any coverage data stored in them.)

-- AlterTable
ALTER TABLE `provider_profiles`
    ADD COLUMN `base_latitude` DECIMAL(10, 7) NULL AFTER `available_timings`,
    ADD COLUMN `base_longitude` DECIMAL(10, 7) NULL AFTER `base_latitude`,
    ADD COLUMN `base_locality` VARCHAR(150) NULL AFTER `base_longitude`,
    ADD COLUMN `base_city` VARCHAR(100) NULL AFTER `base_locality`,
    ADD COLUMN `base_district` VARCHAR(100) NULL AFTER `base_city`,
    ADD COLUMN `base_state` VARCHAR(100) NULL AFTER `base_district`,
    ADD COLUMN `base_postal_code` VARCHAR(12) NULL AFTER `base_state`,
    ADD COLUMN `base_country_code` CHAR(2) NULL AFTER `base_postal_code`,
    ADD COLUMN `base_location_updated_at` DATETIME(3) NULL AFTER `base_country_code`,
    ADD KEY `idx_provider_profiles_base_geo` (`base_latitude`, `base_longitude`),
    ADD CONSTRAINT `chk_provider_base_location_pair` CHECK ((`base_latitude` IS NULL AND `base_longitude` IS NULL) OR (`base_latitude` IS NOT NULL AND `base_longitude` IS NOT NULL));

-- AlterTable
ALTER TABLE `provider_requested_services`
    ADD COLUMN `coverage_radius_km` DECIMAL(7, 2) NULL AFTER `service_catalog_id`,
    ADD CONSTRAINT `chk_provider_requested_services_radius` CHECK (`coverage_radius_km` IS NULL OR `coverage_radius_km` > 0);

-- AlterTable
ALTER TABLE `service_areas`
    ADD COLUMN `service_catalog_id` BIGINT UNSIGNED NULL AFTER `provider_id`,
    ADD COLUMN `area_type` ENUM('LOCALITY', 'PIN_CODE', 'CITY') NULL AFTER `service_catalog_id`,
    ADD COLUMN `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    ADD COLUMN `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    ADD KEY `idx_service_areas_service_catalog` (`service_catalog_id`),
    ADD UNIQUE KEY `uq_service_areas_provider_service_circle` (`provider_id`, `service_catalog_id`, `latitude`, `longitude`, `radius_km`),
    ADD CONSTRAINT `fk_service_areas_service_catalog` FOREIGN KEY (`service_catalog_id`) REFERENCES `service_catalog` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
