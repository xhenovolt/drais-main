-- 065 - Withdrawals from the MarzPay account (Control Center > Balance & Withdrawals).
--
-- wallet_limits      : what one Control Center user may take out. Set only by a super admin, never by the person.
-- wallet_payees      : the numbers money may be sent to. Set only by a super admin.
-- wallet_withdrawals : every attempt, including refused ones (status rejected), with the limit that applied.
-- wallet_lock        : one row, locked while a withdrawal is decided, so two can never use the same money.
--
-- Safe to run before or after the deploy: the application creates the same tables if they are missing.
--
-- ROLLBACK:
--   DROP TABLE IF EXISTS wallet_withdrawals;
--   DROP TABLE IF EXISTS wallet_payees;
--   DROP TABLE IF EXISTS wallet_limits;
--   DROP TABLE IF EXISTS wallet_lock;

CREATE TABLE IF NOT EXISTS wallet_limits (
  user_id     BIGINT NOT NULL PRIMARY KEY,
  max_ugx     BIGINT NOT NULL,
  max_percent DECIMAL(5,2) NOT NULL,
  daily_ugx   BIGINT NOT NULL,
  monthly_ugx BIGINT NOT NULL,
  updated_by  BIGINT NOT NULL,
  updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS wallet_payees (
  id         BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(120) NOT NULL,
  phone      VARCHAR(20) NOT NULL,
  network    VARCHAR(16) NOT NULL,
  is_active  TINYINT(1) NOT NULL DEFAULT 1,
  updated_by BIGINT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_wp_phone (phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS wallet_withdrawals (
  id              BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  reference       CHAR(36) NOT NULL,
  client_key      VARCHAR(80) DEFAULT NULL,
  user_id         BIGINT NOT NULL,
  payee_id        BIGINT DEFAULT NULL,
  payee_name      VARCHAR(120) DEFAULT NULL,
  phone           VARCHAR(20) DEFAULT NULL,
  amount_ugx      BIGINT NOT NULL,
  charge_ugx      BIGINT DEFAULT NULL,
  balance_ugx     BIGINT DEFAULT NULL,
  limit_ugx       BIGINT DEFAULT NULL,
  limited_by      VARCHAR(20) DEFAULT NULL,
  status          VARCHAR(16) NOT NULL,
  reason          VARCHAR(255) DEFAULT NULL,
  provider_uuid   VARCHAR(64) DEFAULT NULL,
  provider_status VARCHAR(24) DEFAULT NULL,
  auth_step       BIGINT DEFAULT NULL,
  ip              VARCHAR(64) DEFAULT NULL,
  next_check_at   DATETIME DEFAULT NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_ww_reference (reference),
  UNIQUE KEY uk_ww_client (client_key),
  UNIQUE KEY uk_ww_provider_uuid (provider_uuid),
  UNIQUE KEY uk_ww_auth (user_id, auth_step),
  KEY idx_ww_status (status, next_check_at),
  KEY idx_ww_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS wallet_lock (
  id TINYINT NOT NULL PRIMARY KEY
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO wallet_lock (id) VALUES (1);
