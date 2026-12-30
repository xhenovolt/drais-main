-- 070_bills_airtime.sql
-- Electricity, water and TV bills, airtime and data bought from the MarzPay balance. They are kept with the withdrawals,
-- because they use the same money and the same limits.
-- Run after 067. Safe to run more than once. DRAIS also adds these itself on first use.

ALTER TABLE wallet_withdrawals ADD COLUMN IF NOT EXISTS kind VARCHAR(12) NOT NULL DEFAULT 'withdrawal';
ALTER TABLE wallet_withdrawals ADD COLUMN IF NOT EXISTS service VARCHAR(12) DEFAULT NULL;
ALTER TABLE wallet_withdrawals ADD COLUMN IF NOT EXISTS meter_number VARCHAR(40) DEFAULT NULL;
ALTER TABLE wallet_withdrawals ADD COLUMN IF NOT EXISTS area VARCHAR(80) DEFAULT NULL;
ALTER TABLE wallet_withdrawals ADD COLUMN IF NOT EXISTS item_code VARCHAR(80) DEFAULT NULL;
ALTER TABLE wallet_withdrawals ADD COLUMN IF NOT EXISTS item_name VARCHAR(160) DEFAULT NULL;
ALTER TABLE wallet_withdrawals ADD COLUMN IF NOT EXISTS token VARCHAR(80) DEFAULT NULL;
