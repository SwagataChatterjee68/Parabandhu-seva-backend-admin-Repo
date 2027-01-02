-- Legal Services, migration 4: case type and document versions (Phase 7).
-- ADDITIVE ONLY: 3 new columns and 1 unique key on 2 Legal tables that are still empty.
-- No row is inserted, changed or deleted, and no other table is touched.
--
-- Reviewed for MariaDB 10.4 (local) and MySQL 8.4 (live):
--   * case_type is text checked in code, so a new type needs no change here.
--   * All versions of one document share document_group; version_no counts from 1. The unique
--     key stops two uploads from becoming the same version. The service always sets both.
-- Reversal (a new migration, if ever needed): drop the key and the 3 columns.

ALTER TABLE `legal_cases`
    ADD COLUMN `case_type` VARCHAR(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'OTHER';

ALTER TABLE `legal_documents`
    ADD COLUMN `document_group` CHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL,
    ADD COLUMN `version_no` SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    ADD UNIQUE INDEX `uq_legal_documents_version`(`document_group`, `version_no`);
