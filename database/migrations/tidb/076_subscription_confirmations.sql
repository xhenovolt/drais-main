-- 076_subscription_confirmations.sql
-- The SMS that confirms a subscription an operator started or renewed: one row for each school, plan and end date,
-- so it is never sent twice. Run after 075. Safe to run more than once. DRAIS also creates the table itself on first use.
-- To undo: DROP TABLE subscription_confirmations;  (only the record of these messages is lost)
CREATE TABLE IF NOT EXISTS subscription_confirmations (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  school_id BIGINT NOT NULL,
  plan_code VARCHAR(40) NOT NULL,
  end_date DATE NOT NULL,
  status VARCHAR(10) NOT NULL,
  attempts INT NOT NULL DEFAULT 1,
  sent_to VARCHAR(20) DEFAULT NULL,
  error VARCHAR(200) DEFAULT NULL,
  claimed_at DATETIME NOT NULL,
  sent_at DATETIME DEFAULT NULL,
  UNIQUE KEY uk_sc_once (school_id, plan_code, end_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
