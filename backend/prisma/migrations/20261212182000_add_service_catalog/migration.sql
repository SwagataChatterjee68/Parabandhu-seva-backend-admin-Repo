-- 20261212182000_add_service_catalog
-- Admin-managed Service Catalog (separate from provider-owned service_listings).
--
-- Safety checklist:
--   * Creates ONLY the new `service_catalog` table.
--   * Uses InnoDB, utf8mb4_unicode_ci, BIGINT UNSIGNED ids, DATETIME(3) timestamps.
--   * Never drops, alters, or renames any existing table or column.
--   * Never deletes or modifies any existing application data.

CREATE TABLE service_catalog (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) NOT NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(180) NOT NULL,
  slug VARCHAR(200) NOT NULL,
  description TEXT NULL,
  image_url VARCHAR(500) NULL,
  pricing_type ENUM('FIXED', 'HOURLY', 'QUOTE', 'FREE') NOT NULL DEFAULT 'QUOTE',
  price DECIMAL(12, 2) NULL,
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  published_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_service_catalog_public_id (public_id),
  UNIQUE KEY uq_service_catalog_slug (slug),
  KEY idx_service_catalog_category (category_id),
  KEY idx_service_catalog_status_published (status, is_published),
  KEY idx_service_catalog_name (name),
  CONSTRAINT chk_service_catalog_price CHECK (price IS NULL OR price >= 0),
  CONSTRAINT fk_service_catalog_category FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

