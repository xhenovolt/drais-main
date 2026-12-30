-- 064 - One shared record of every mobile money payment a school makes (SMS, subscriptions, machine fees).
--
-- online_payments       : one row per attempt. amount_ugx, description and item are SNAPSHOTS taken when it starts.
--                         open_key   : held while a prompt is on someone's phone, so two can never be sent at once.
--                         client_key : the page's own id for the attempt; sending it twice returns the first attempt.
--                         What was bought is delivered in the same transaction that marks the row successful.
-- online_payment_events : every status change, with what caused it.
--
-- Safe to run before or after the deploy: the application creates the same tables if they are missing.
--
-- ROLLBACK:
--   DROP TABLE IF EXISTS online_payment_events;
--   DROP TABLE IF EXISTS online_payments;

CREATE TABLE IF NOT EXISTS online_payments (
  id                 BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  reference          CHAR(36) NOT NULL,
  client_key         VARCHAR(80) DEFAULT NULL,
  open_key           VARCHAR(80) DEFAULT NULL,
  school_id          BIGINT NOT NULL,
  user_id            BIGINT DEFAULT NULL,
  purpose            VARCHAR(24) NOT NULL,
  description        VARCHAR(255) NOT NULL,
  item               JSON DEFAULT NULL,
  amount_ugx         INT NOT NULL,
  phone_masked       VARCHAR(20) DEFAULT NULL,
  notify_phone       VARCHAR(20) DEFAULT NULL,
  network            VARCHAR(16) DEFAULT NULL,
  status             VARCHAR(16) NOT NULL DEFAULT 'initiated',
  failure_reason     VARCHAR(255) DEFAULT NULL,
  provider           VARCHAR(16) NOT NULL DEFAULT 'marzpay',
  provider_uuid      VARCHAR(64) DEFAULT NULL,
  provider_status    VARCHAR(24) DEFAULT NULL,
  is_sandbox         TINYINT(1) NOT NULL DEFAULT 0,
  next_check_at      DATETIME DEFAULT NULL,
  paid_at            DATETIME DEFAULT NULL,
  receipt_sent_at    DATETIME DEFAULT NULL,
  receipt_attempts   TINYINT NOT NULL DEFAULT 0,
  receipt_claimed_at DATETIME DEFAULT NULL,
  receipt_error      VARCHAR(160) DEFAULT NULL,
  created_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_op_reference (reference),
  UNIQUE KEY uk_op_client (client_key),
  UNIQUE KEY uk_op_open (open_key),
  UNIQUE KEY uk_op_provider_uuid (provider_uuid),
  KEY idx_op_school (school_id, purpose, id),
  KEY idx_op_check (status, next_check_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS online_payment_events (
  id          BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  payment_id  BIGINT NOT NULL,
  from_status VARCHAR(16) DEFAULT NULL,
  to_status   VARCHAR(16) NOT NULL,
  source      VARCHAR(24) NOT NULL,
  detail      VARCHAR(255) DEFAULT NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ope_payment (payment_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
