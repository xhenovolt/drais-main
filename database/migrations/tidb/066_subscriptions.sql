-- 066_subscriptions.sql
-- Schools renew their own subscription by mobile money.
--   subscription_plans.price_*_ugx : what a month, a term (4 months) and a year cost. NULL = not sold online.
--   subscription_periods           : every stretch of time bought online, and the plan it is for.
--   subscription_notices           : which reminder was sent for which end date, so each is sent once.
-- Safe to run more than once. DRAIS also creates these itself on first use.

ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS price_month_ugx INT DEFAULT NULL;
ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS price_term_ugx INT DEFAULT NULL;
ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS price_year_ugx INT DEFAULT NULL;

CREATE TABLE IF NOT EXISTS subscription_periods (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    school_id BIGINT NOT NULL,
    payment_id BIGINT NOT NULL,
    plan_code VARCHAR(40) NOT NULL,
    duration VARCHAR(8) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    old_end_date DATE DEFAULT NULL,
    plan_applied TINYINT(1) NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_sp_payment (payment_id),
    KEY idx_sp_school (school_id, id),
    KEY idx_sp_waiting (plan_applied, start_date)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS subscription_notices (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    school_id BIGINT NOT NULL,
    end_date DATE NOT NULL,
    stage VARCHAR(16) NOT NULL,
    sms_sent INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_sn_once (school_id, end_date, stage)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
