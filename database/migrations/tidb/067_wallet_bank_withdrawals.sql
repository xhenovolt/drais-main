-- 067_wallet_bank_withdrawals.sql
-- Withdrawals from the MarzPay account can go to an approved bank account as well as to an approved phone number.
-- Run after 065. Safe to run more than once. DRAIS also adds these itself on first use.

ALTER TABLE wallet_payees MODIFY COLUMN phone VARCHAR(20) DEFAULT NULL;
ALTER TABLE wallet_payees ADD COLUMN IF NOT EXISTS bank_name VARCHAR(80) DEFAULT NULL;
ALTER TABLE wallet_payees ADD COLUMN IF NOT EXISTS account_number VARCHAR(40) DEFAULT NULL;
ALTER TABLE wallet_withdrawals ADD COLUMN IF NOT EXISTS bank_name VARCHAR(80) DEFAULT NULL;
ALTER TABLE wallet_withdrawals ADD COLUMN IF NOT EXISTS account_number VARCHAR(40) DEFAULT NULL;
