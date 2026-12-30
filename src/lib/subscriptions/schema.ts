/**
 * The subscription tables, created on first use so renewing works whether or not migration 066 was run first.
 * Keep in step with database/migrations/tidb/066_subscriptions.sql (checked by a test). The price columns on
 * subscription_plans are added by ensureSubscriptionPlansSchema().
 */
import { query } from '@/lib/control/db';

export const SUBSCRIPTION_TABLES = [
  `CREATE TABLE IF NOT EXISTS subscription_periods (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS subscription_notices (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    school_id BIGINT NOT NULL,
    end_date DATE NOT NULL,
    stage VARCHAR(16) NOT NULL,
    sms_sent INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_sn_once (school_id, end_date, stage)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

let ready: Promise<void> | null = null;
export function ensureSubscriptionSchema(): Promise<void> {
  ready ??= (async () => { for (const ddl of SUBSCRIPTION_TABLES) await query(ddl, []); })().catch((e) => { ready = null; throw e; });
  return ready;
}
