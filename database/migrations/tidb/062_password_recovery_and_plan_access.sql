-- Password recovery by SMS: one row per code sent. Codes are stored hashed.
CREATE TABLE IF NOT EXISTS user_recovery_codes (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id BIGINT NOT NULL,
  code_hash VARCHAR(100) NOT NULL,
  ip VARCHAR(64) NULL,
  attempts INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  consumed_at DATETIME NULL,
  KEY idx_recovery_user (user_id, created_at),
  KEY idx_recovery_ip (ip, created_at)
);

-- What a school on a plan may open. enforce_features = 1: only the features listed on the plan.
-- blocked_routes: exact pages and APIs that are blocked, whatever the features say.
ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS enforce_features TINYINT NOT NULL DEFAULT 0;
ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS blocked_routes JSON;
