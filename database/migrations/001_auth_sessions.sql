-- Migration 001: auth_sessions
-- Approved in Phase 4 (decision D4). Adds ONE new table; no existing table is changed.
--
-- Purpose: stores login sessions so the API can offer refresh tokens,
-- logout, "log out of all devices", and immediate session revocation.
--   * Only a SHA-256 hash of each refresh token is stored, never the token.
--   * public_id is the session id placed in access tokens ("sid" claim).
--   * previous_token_hash lets the API detect reuse of an old (rotated)
--     refresh token, which signals theft; the whole session is then revoked.
--
-- Safe to run more than once (IF NOT EXISTS). Compatible with MariaDB 10.4.

CREATE TABLE IF NOT EXISTS auth_sessions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  public_id CHAR(36) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  session_type ENUM('APP','ADMIN') NOT NULL,
  refresh_token_hash CHAR(64) NOT NULL,
  previous_token_hash CHAR(64) NULL,
  user_agent VARCHAR(500) NULL,
  ip_address VARCHAR(45) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_used_at DATETIME(3) NULL,
  expires_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  revoke_reason VARCHAR(40) NULL,
  UNIQUE KEY uq_auth_sessions_public_id (public_id),
  UNIQUE KEY uq_auth_sessions_refresh_hash (refresh_token_hash),
  INDEX idx_auth_sessions_previous_hash (previous_token_hash),
  INDEX idx_auth_sessions_user (user_id, session_type, revoked_at),
  INDEX idx_auth_sessions_expires (expires_at),
  CONSTRAINT fk_auth_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
