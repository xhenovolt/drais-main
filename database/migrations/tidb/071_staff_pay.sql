-- 071_staff_pay.sql
-- Payout accounts that belong to a Control Center user, what staff are owed, and the registered names of phone numbers
-- that MarzPay was already asked about (each question costs money).
-- Run after 070. Safe to run more than once. DRAIS also adds these itself on first use.

CREATE TABLE IF NOT EXISTS wallet_pay (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    client_key VARCHAR(80) DEFAULT NULL,
    user_id BIGINT NOT NULL,
    amount_ugx BIGINT NOT NULL,
    note VARCHAR(160) DEFAULT NULL,
    created_by BIGINT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    cancelled_by BIGINT DEFAULT NULL,
    cancelled_at DATETIME DEFAULT NULL,
    UNIQUE KEY uk_wpay_client (client_key),
    KEY idx_wpay_user (user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS wallet_phone_names (
    phone VARCHAR(20) NOT NULL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    checked_at DATETIME NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE wallet_payees ADD COLUMN IF NOT EXISTS owner_user_id BIGINT DEFAULT NULL;

ALTER TABLE wallet_withdrawals ADD COLUMN IF NOT EXISTS note VARCHAR(160) DEFAULT NULL;
