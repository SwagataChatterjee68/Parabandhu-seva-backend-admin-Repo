-- 20261214140000_admin_local_jobs
-- Local Jobs managed from the admin panel (/api/admin/jobs, /api/admin/job-categories).
-- Admins post local jobs on behalf of businesses or people who have no employer
-- account, so a job no longer needs an employer profile; it then carries its own
-- company and contact details. Employer-posted jobs keep working unchanged.
-- Job categories use the existing `categories` table (category_type = 'JOB'): no change.
--
-- Reviewed (MariaDB checklist, PRISMA_MIGRATION_WORKFLOW.md section 6):
--   * jobs.employer_id: only NOT NULL -> NULL. Type (BIGINT UNSIGNED) is unchanged, the
--     column has no DEFAULT, ON UPDATE or JSON_VALID, and fk_jobs_employer keeps working
--     (a foreign key allows NULL). Existing rows keep their values.
--   * jobs.updated_at keeps its ON UPDATE CURRENT_TIMESTAMP(3): it is not modified here.
--   * chk_job_salary is untouched. New CHECK constraints (written by hand, existing naming):
--       chk_job_poster    - every job has an employer profile or a company name
--       chk_job_vacancies - at least one vacancy
--     Neither references a column whose foreign key uses ON DELETE SET NULL / CASCADE
--     (MariaDB rejects that with error 1901).
--   * jobs.public_id: added as NULL, filled for any existing rows with UUID(), then made
--     NOT NULL + UNIQUE. This UPDATE is the only data change; it touches only rows that
--     have no public_id yet (none on a fresh database).
--   * New ENUM column salary_period; the existing ENUM columns are not changed.
--   * New foreign key fk_jobs_created_by_admin -> admin_users(id) ON DELETE SET NULL.
--   * No DROP, RENAME or DELETE.
--
-- Reversal (forward-only; write a NEW migration if ever needed): drop the added columns,
-- keys and checks, then MODIFY employer_id back to NOT NULL - possible only after every
-- admin-posted job (employer_id IS NULL) has been given an employer or removed.

-- 1. New columns. employer_id becomes optional for admin-posted jobs.
ALTER TABLE jobs
  MODIFY employer_id BIGINT UNSIGNED NULL,
  ADD COLUMN public_id CHAR(36) NULL AFTER id,
  ADD COLUMN company_name VARCHAR(180) NULL AFTER category_id,
  ADD COLUMN contact_name VARCHAR(120) NULL AFTER company_name,
  ADD COLUMN contact_phone VARCHAR(20) NULL AFTER contact_name,
  ADD COLUMN contact_email VARCHAR(191) NULL AFTER contact_phone,
  ADD COLUMN vacancies SMALLINT UNSIGNED NOT NULL DEFAULT 1 AFTER workplace_type,
  ADD COLUMN min_experience_years TINYINT UNSIGNED NULL AFTER vacancies,
  ADD COLUMN salary_period ENUM('HOURLY','DAILY','WEEKLY','MONTHLY','YEARLY') NOT NULL DEFAULT 'MONTHLY' AFTER salary_max,
  ADD COLUMN address VARCHAR(255) NULL AFTER currency,
  ADD COLUMN locality VARCHAR(120) NULL AFTER address,
  ADD COLUMN pincode VARCHAR(10) NULL AFTER state,
  ADD COLUMN rejection_reason VARCHAR(500) NULL AFTER status,
  ADD COLUMN published_at DATETIME(3) NULL AFTER rejection_reason,
  ADD COLUMN created_by_admin_id BIGINT UNSIGNED NULL AFTER published_at;

-- 2. Give any existing job a public id, then require one for every job.
UPDATE jobs SET public_id = UUID() WHERE public_id IS NULL;

ALTER TABLE jobs
  MODIFY public_id CHAR(36) NOT NULL,
  ADD UNIQUE KEY uq_jobs_public_id (public_id),
  ADD KEY idx_jobs_created_by_admin (created_by_admin_id),
  ADD CONSTRAINT chk_job_poster CHECK (employer_id IS NOT NULL OR company_name IS NOT NULL),
  ADD CONSTRAINT chk_job_vacancies CHECK (vacancies >= 1);

ALTER TABLE jobs
  ADD CONSTRAINT fk_jobs_created_by_admin FOREIGN KEY (created_by_admin_id) REFERENCES admin_users (id) ON DELETE SET NULL ON UPDATE RESTRICT;
