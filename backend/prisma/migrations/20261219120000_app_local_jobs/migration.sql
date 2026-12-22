-- 20261219120000_app_local_jobs
-- Local Jobs for the mobile app: browse/apply/post jobs, job alerts, Government Jobs & Exams.
--
-- Reviewed (MariaDB checklist, PRISMA_MIGRATION_WORKFLOW.md section 6). ADDITIVE ONLY:
--   * categories: one nullable column `icon` (app icon key for job categories).
--   * jobs: one nullable column `posted_by_user_id` (job posted from the app by a user),
--     its index and a foreign key (ON DELETE SET NULL). chk_job_poster is unchanged: a job
--     posted from the app always stores company_name.
--   * New tables `job_alerts` and `govt_job_notices`.
--   * No DROP, MODIFY, CHANGE, RENAME, UPDATE, DELETE, INSERT or TRUNCATE. Existing columns,
--     CHECK constraints and ON UPDATE CURRENT_TIMESTAMP columns are untouched.
--   * New CHECK constraints only reference columns that no foreign key uses.
--
-- Reversal (forward-only; write a NEW migration if ever needed): DROP TABLE govt_job_notices,
-- job_alerts; drop fk_jobs_posted_by_user, idx_jobs_posted_by_user, jobs.posted_by_user_id and
-- categories.icon (loses alerts, notices, app job ownership and category icons).

-- AlterTable
ALTER TABLE `categories`
    ADD COLUMN `icon` VARCHAR(60) NULL AFTER `description`;

-- AlterTable
ALTER TABLE `jobs`
    ADD COLUMN `posted_by_user_id` BIGINT UNSIGNED NULL AFTER `created_by_admin_id`,
    ADD INDEX `idx_jobs_posted_by_user` (`posted_by_user_id`, `created_at`),
    ADD CONSTRAINT `fk_jobs_posted_by_user` FOREIGN KEY (`posted_by_user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- CreateTable
CREATE TABLE `job_alerts` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `public_id` CHAR(36) NOT NULL,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `category_id` BIGINT UNSIGNED NULL,
    `keyword` VARCHAR(100) NULL,
    `city` VARCHAR(100) NULL,
    `job_type` ENUM('FULL_TIME', 'PART_TIME', 'CONTRACT', 'TEMPORARY', 'INTERNSHIP') NULL,
    `is_active` BOOLEAN NOT NULL DEFAULT true,
    `last_notified_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uq_job_alerts_public_id`(`public_id`),
    INDEX `idx_job_alerts_user`(`user_id`, `created_at`),
    INDEX `idx_job_alerts_match`(`is_active`, `category_id`),
    INDEX `fk_job_alerts_category`(`category_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `fk_job_alerts_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT,
    CONSTRAINT `fk_job_alerts_category` FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `govt_job_notices` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `public_id` CHAR(36) NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `organization` VARCHAR(180) NOT NULL,
    `scope` ENUM('CENTRAL', 'STATE') NOT NULL,
    `state_name` VARCHAR(100) NULL,
    `notice_type` ENUM('RECRUITMENT', 'ADMIT_CARD', 'RESULT', 'EXAM_DATE', 'SYLLABUS', 'ANSWER_KEY', 'OTHER') NOT NULL DEFAULT 'RECRUITMENT',
    `summary` VARCHAR(500) NULL,
    `details` TEXT NULL,
    `vacancies` INT UNSIGNED NULL,
    `qualification` VARCHAR(255) NULL,
    `application_start_date` DATE NULL,
    `last_date` DATE NULL,
    `exam_date` DATE NULL,
    `official_url` VARCHAR(500) NULL,
    `attachment_url` VARCHAR(500) NULL,
    `status` ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED') NOT NULL DEFAULT 'DRAFT',
    `published_at` DATETIME(3) NULL,
    `created_by_admin_id` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uq_govt_job_notices_public_id`(`public_id`),
    INDEX `idx_govt_job_notices_list`(`status`, `scope`, `notice_type`, `published_at`),
    INDEX `idx_govt_job_notices_exam`(`status`, `exam_date`),
    INDEX `fk_govt_job_notices_admin`(`created_by_admin_id`),
    PRIMARY KEY (`id`),
    CONSTRAINT `chk_govt_notice_state` CHECK (`scope` = 'CENTRAL' OR `state_name` IS NOT NULL),
    CONSTRAINT `chk_govt_notice_dates` CHECK (`application_start_date` IS NULL OR `last_date` IS NULL OR `last_date` >= `application_start_date`),
    CONSTRAINT `fk_govt_job_notices_admin` FOREIGN KEY (`created_by_admin_id`) REFERENCES `admin_users`(`id`) ON DELETE SET NULL ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
