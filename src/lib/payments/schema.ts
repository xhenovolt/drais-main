/**
 * The payment tables, created on first use so buying keeps working whether or not migration 064 was run first.
 * Keep in step with database/migrations/tidb/064_online_payments.sql (checked by a test).
 */
import { query } from '@/lib/db';

export const PAYMENT_TABLES = [
  `CREATE TABLE IF NOT EXISTS online_payments (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    reference CHAR(36) NOT NULL,
    client_key VARCHAR(80) DEFAULT NULL,
    open_key VARCHAR(80) DEFAULT NULL,
    school_id BIGINT NOT NULL,
    user_id BIGINT DEFAULT NULL,
    purpose VARCHAR(24) NOT NULL,
    description VARCHAR(255) NOT NULL,
    item JSON DEFAULT NULL,
    amount_ugx INT NOT NULL,
    phone_masked VARCHAR(20) DEFAULT NULL,
    notify_phone VARCHAR(20) DEFAULT NULL,
    network VARCHAR(16) DEFAULT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'initiated',
    failure_reason VARCHAR(255) DEFAULT NULL,
    provider VARCHAR(16) NOT NULL DEFAULT 'marzpay',
    provider_uuid VARCHAR(64) DEFAULT NULL,
    provider_status VARCHAR(24) DEFAULT NULL,
    is_sandbox TINYINT(1) NOT NULL DEFAULT 0,
    next_check_at DATETIME DEFAULT NULL,
    paid_at DATETIME DEFAULT NULL,
    receipt_sent_at DATETIME DEFAULT NULL,
    receipt_attempts TINYINT NOT NULL DEFAULT 0,
    receipt_claimed_at DATETIME DEFAULT NULL,
    receipt_error VARCHAR(160) DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_op_reference (reference),
    UNIQUE KEY uk_op_client (client_key),
    UNIQUE KEY uk_op_open (open_key),
    UNIQUE KEY uk_op_provider_uuid (provider_uuid),
    KEY idx_op_school (school_id, purpose, id),
    KEY idx_op_check (status, next_check_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS online_payment_events (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    payment_id BIGINT NOT NULL,
    from_status VARCHAR(16) DEFAULT NULL,
    to_status VARCHAR(16) NOT NULL,
    source VARCHAR(24) NOT NULL,
    detail VARCHAR(255) DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_ope_payment (payment_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

/** Added after migration 064. Keep in step with 069_card_payments.sql (checked by a test). */
export const PAYMENT_ALTERS = ['ALTER TABLE online_payments ADD COLUMN pay_url TEXT DEFAULT NULL'];

let ready: Promise<void> | null = null;
export function ensurePaymentSchema(): Promise<void> {
  ready ??= (async () => {
    for (const ddl of PAYMENT_TABLES) await query(ddl, []);
    const have = new Set((await query('SHOW COLUMNS FROM online_payments', []) as any[]).map((c) => String(c.Field)));
    for (const ddl of PAYMENT_ALTERS) {
      if (have.has(ddl.split(' ')[5])) continue;
      await query(ddl, []).catch((e: any) => { if (e?.code !== 'ER_DUP_FIELDNAME') throw e; });
    }
  })().catch((e) => { ready = null; throw e; });
  return ready;
}
