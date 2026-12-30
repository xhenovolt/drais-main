/**
 * What machine licensing needs, created on first use so it works whether or not migration 068 was run first.
 * Keep in step with database/migrations/tidb/068_machine_licensing.sql (checked by a test).
 */
import { query } from '@/lib/control/db';

export const MACHINE_ALTERS = [
  'ALTER TABLE devices ADD COLUMN linked_at DATETIME DEFAULT NULL',
  'ALTER TABLE devices ADD COLUMN block_reason VARCHAR(255) DEFAULT NULL',
  'ALTER TABLE devices ADD COLUMN allowed_until DATE DEFAULT NULL',
  'ALTER TABLE devices ADD COLUMN fee_paid_until DATE DEFAULT NULL',
  'ALTER TABLE devices ADD COLUMN access_key_hash CHAR(64) DEFAULT NULL',
  'ALTER TABLE devices ADD COLUMN access_key_at DATETIME DEFAULT NULL',
  'ALTER TABLE devices ADD COLUMN access_key_used_at DATETIME DEFAULT NULL',
];

export const MACHINE_TABLES = [
  `CREATE TABLE IF NOT EXISTS machine_claims (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    school_id BIGINT NOT NULL,
    device_sn VARCHAR(64) NOT NULL,
    user_id BIGINT DEFAULT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'waiting',
    open_key VARCHAR(64) DEFAULT NULL,
    expires_at DATETIME NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_mc_open (open_key),
    KEY idx_mc_school (school_id, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS machine_held_uploads (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    school_id BIGINT DEFAULT NULL,
    device_sn VARCHAR(100) NOT NULL,
    raw_log_id BIGINT DEFAULT NULL,
    reason VARCHAR(16) NOT NULL,
    records INT NOT NULL DEFAULT 0,
    body MEDIUMTEXT NOT NULL,
    received_at DATETIME NOT NULL,
    recovered_at DATETIME DEFAULT NULL,
    recovered_by BIGINT DEFAULT NULL,
    KEY idx_mh_device (device_sn, recovered_at),
    KEY idx_mh_school (school_id, received_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

let ready: Promise<void> | null = null;
export function ensureMachineSchema(): Promise<void> {
  ready ??= (async () => {
    for (const ddl of MACHINE_TABLES) await query(ddl, []);
    const have = new Set((await query(`SHOW COLUMNS FROM devices`, []) as any[]).map((c) => String(c.Field)));
    for (const ddl of MACHINE_ALTERS) {
      if (have.has(ddl.split(' ')[5])) continue;
      await query(ddl, []).catch((e: any) => { if (e?.code !== 'ER_DUP_FIELDNAME') throw e; });
    }
  })().catch((e) => { ready = null; throw e; });
  return ready;
}
