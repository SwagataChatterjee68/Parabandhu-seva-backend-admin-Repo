-- Phase 6.14: Additive service details fields on Admin-managed service_catalog.
-- All columns are nullable so existing rows and queries remain unaffected.
ALTER TABLE `service_catalog`
  ADD COLUMN `included_services` LONGTEXT NULL AFTER `description`,
  ADD COLUMN `excluded_services` LONGTEXT NULL AFTER `included_services`,
  ADD COLUMN `additional_charges` LONGTEXT NULL AFTER `excluded_services`,
  ADD COLUMN `terms_and_conditions` TEXT NULL AFTER `additional_charges`,
  ADD COLUMN `service_instructions` TEXT NULL AFTER `terms_and_conditions`;

