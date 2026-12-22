-- Phase 6.3: link every provider listing (service_listings) to an Admin-managed
-- catalog entry (service_catalog). ADDITIVE ONLY: one new column, one unique key,
-- one index and one foreign key. Nothing is dropped, renamed or modified.
--
-- Reviewed: one single ALTER TABLE (MariaDB applies it atomically, so it either
-- fully succeeds or changes nothing). service_listings had 0 rows when this was
-- written. If any listing exists when this runs, the new NOT NULL column would
-- hold 0, the foreign key check fails (service_catalog has no id 0) and the
-- whole ALTER is rolled back: existing rows are never changed or guessed.
--   * provider_id + service_catalog_id is unique: one listing per provider per catalog service.
--   * ON DELETE RESTRICT: a catalog entry that has listings cannot be deleted.
--   * Existing columns, CHECK constraints (chk_service_price, chk_service_radius)
--     and ON UPDATE CURRENT_TIMESTAMP on updated_at are untouched.

ALTER TABLE `service_listings`
  ADD COLUMN `service_catalog_id` BIGINT UNSIGNED NOT NULL AFTER `category_id`,
  ADD UNIQUE INDEX `uq_service_listings_provider_catalog` (`provider_id`, `service_catalog_id`),
  ADD INDEX `idx_service_listings_catalog_status` (`service_catalog_id`, `status`),
  ADD CONSTRAINT `fk_service_listings_catalog` FOREIGN KEY (`service_catalog_id`) REFERENCES `service_catalog` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
