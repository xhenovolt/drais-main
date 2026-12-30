/**
 * The wallet tables, created on first use so the page works whether or not migration 065 was run first.
 * Keep in step with database/migrations/tidb/065_wallet_withdrawals.sql (checked by a test).
 */
import { query } from '@/lib/control/db';

export const WALLET_TABLES = [
  `CREATE TABLE IF NOT EXISTS wallet_limits (
    user_id BIGINT NOT NULL PRIMARY KEY,
    max_ugx BIGINT NOT NULL,
    max_percent DECIMAL(5,2) NOT NULL,
    daily_ugx BIGINT NOT NULL,
    monthly_ugx BIGINT NOT NULL,
    updated_by BIGINT NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS wallet_payees (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    network VARCHAR(16) NOT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    updated_by BIGINT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_wp_phone (phone)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS wallet_withdrawals (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    reference CHAR(36) NOT NULL,
    client_key VARCHAR(80) DEFAULT NULL,
    user_id BIGINT NOT NULL,
    payee_id BIGINT DEFAULT NULL,
    payee_name VARCHAR(120) DEFAULT NULL,
    phone VARCHAR(20) DEFAULT NULL,
    amount_ugx BIGINT NOT NULL,
    charge_ugx BIGINT DEFAULT NULL,
    balance_ugx BIGINT DEFAULT NULL,
    limit_ugx BIGINT DEFAULT NULL,
    limited_by VARCHAR(20) DEFAULT NULL,
    status VARCHAR(16) NOT NULL,
    reason VARCHAR(255) DEFAULT NULL,
    provider_uuid VARCHAR(64) DEFAULT NULL,
    provider_status VARCHAR(24) DEFAULT NULL,
    auth_step BIGINT DEFAULT NULL,
    ip VARCHAR(64) DEFAULT NULL,
    next_check_at DATETIME DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_ww_reference (reference),
    UNIQUE KEY uk_ww_client (client_key),
    UNIQUE KEY uk_ww_provider_uuid (provider_uuid),
    UNIQUE KEY uk_ww_auth (user_id, auth_step),
    KEY idx_ww_status (status, next_check_at),
    KEY idx_ww_created (created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS wallet_lock (
    id TINYINT NOT NULL PRIMARY KEY
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `INSERT IGNORE INTO wallet_lock (id) VALUES (1)`,
];

/** Bank accounts (migration 067). A withdrawal with an account number goes to a bank, any other to a phone. */
export const WALLET_ALTERS = [
  `ALTER TABLE wallet_payees MODIFY COLUMN phone VARCHAR(20) DEFAULT NULL`,
  `ALTER TABLE wallet_payees ADD COLUMN bank_name VARCHAR(80) DEFAULT NULL`,
  `ALTER TABLE wallet_payees ADD COLUMN account_number VARCHAR(40) DEFAULT NULL`,
  `ALTER TABLE wallet_withdrawals ADD COLUMN bank_name VARCHAR(80) DEFAULT NULL`,
  `ALTER TABLE wallet_withdrawals ADD COLUMN account_number VARCHAR(40) DEFAULT NULL`,
];

let ready: Promise<void> | null = null;
export function ensureWalletSchema(): Promise<void> {
  ready ??= (async () => {
    for (const ddl of WALLET_TABLES) await query(ddl, []);
    const have = await query(`SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'wallet_withdrawals' AND column_name = 'account_number'`, []) as any[];
    if (Number(have[0]?.n) > 0) return;
    for (const ddl of WALLET_ALTERS) await query(ddl, []).catch((e: any) => { if (e?.code !== 'ER_DUP_FIELDNAME') throw e; });
  })().catch((e) => { ready = null; throw e; });
  return ready;
}
