-- 20261215153730_provider_application_details
-- Service provider applications (POST /api/users/me/role-requests, roleKey SERVICE_PROVIDER)
-- can carry the app's "Become Service Provider" form: contact name/phone, the chosen admin
-- Service Category, the chosen Service Catalog services, service area, visit charge, address
-- and working hours.
--
-- Reviewed (MariaDB checklist, PRISMA_MIGRATION_WORKFLOW.md section 6):
--   * provider_profiles: ADD COLUMN only, all NULL, no DEFAULT/CHECK/ON UPDATE/JSON. No MODIFY
--     or CHANGE, so existing columns (incl. updated_at ON UPDATE) are untouched. Existing rows
--     get NULL in the new columns; no data is changed. Existing mysql2 queries select named
--     columns only and keep working.
--   * service_category_id -> categories(id) ON DELETE SET NULL: deleting a category never
--     blocks on, or deletes, an application.
--   * New table provider_requested_services: InnoDB, utf8mb4_unicode_ci, BIGINT UNSIGNED ids,
--     DATETIME(3) timestamp. Rows are removed with their application or catalog service
--     (ON DELETE CASCADE). UNIQUE (provider_profile_id, service_catalog_id).
--   * No DROP, RENAME, UPDATE, DELETE or TRUNCATE.
--   * MariaDB commits each DDL statement: if one fails, re-check with `npx prisma migrate status`.
--
-- Reversal (forward-only; write a NEW migration if ever needed): DROP TABLE
-- provider_requested_services, then drop fk_provider_profiles_service_category,
-- idx_provider_profiles_service_category and the seven new provider_profiles columns
-- (loses the application details stored in them).

-- AlterTable
ALTER TABLE `provider_profiles` ADD COLUMN `address` VARCHAR(500) NULL,
    ADD COLUMN `available_timings` VARCHAR(255) NULL,
    ADD COLUMN `contact_phone` VARCHAR(20) NULL,
    ADD COLUMN `display_name` VARCHAR(150) NULL,
    ADD COLUMN `service_area` VARCHAR(255) NULL,
    ADD COLUMN `service_category_id` BIGINT UNSIGNED NULL,
    ADD COLUMN `visit_charge` DECIMAL(12, 2) NULL;

-- CreateTable
CREATE TABLE `provider_requested_services` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `provider_profile_id` BIGINT UNSIGNED NOT NULL,
    `service_catalog_id` BIGINT UNSIGNED NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_provider_requested_services_catalog`(`service_catalog_id`),
    UNIQUE INDEX `uq_provider_requested_services_pair`(`provider_profile_id`, `service_catalog_id`),
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `idx_provider_profiles_service_category` ON `provider_profiles`(`service_category_id`);

-- AddForeignKey
ALTER TABLE `provider_profiles` ADD CONSTRAINT `fk_provider_profiles_service_category` FOREIGN KEY (`service_category_id`) REFERENCES `categories`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `provider_requested_services` ADD CONSTRAINT `fk_provider_requested_services_profile` FOREIGN KEY (`provider_profile_id`) REFERENCES `provider_profiles`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE `provider_requested_services` ADD CONSTRAINT `fk_provider_requested_services_catalog` FOREIGN KEY (`service_catalog_id`) REFERENCES `service_catalog`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
