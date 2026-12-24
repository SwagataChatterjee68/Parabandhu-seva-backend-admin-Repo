-- Push notifications for Government Jobs & Exams notices.
-- Additive only: one nullable column, set when the push for a notice was sent, so that
-- a notice is never announced twice. Existing rows stay NULL (not announced).
ALTER TABLE `govt_job_notices`
  ADD COLUMN `notified_at` DATETIME(3) NULL AFTER `published_at`;
