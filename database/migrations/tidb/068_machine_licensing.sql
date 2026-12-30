-- 068_machine_licensing.sql
-- Attendance machines belong to a school and work while its subscription covers them.
--   devices.linked_at        : when the machine was linked; the longest-linked machines use the plan's places first.
--   devices.allowed_until    : Xhenvolt lets it work until this day whatever the subscription says.
--   devices.fee_paid_until   : the extra machine fee is paid until this day.
--   devices.access_key_*     : fingerprint (never the text) of the machine's secret address, and when it was first used.
--   machine_claims           : a school adding a machine by serial number, proved by a scan on it.
--   machine_held_uploads     : scans sent by a machine that was not allowed to count them, kept so they can be recovered.
-- The rule itself is a switch in Control Center > Devices > Licences and starts off.
-- Safe to run more than once. DRAIS also creates these itself on first use.

ALTER TABLE devices ADD COLUMN IF NOT EXISTS linked_at DATETIME DEFAULT NULL;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS block_reason VARCHAR(255) DEFAULT NULL;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS allowed_until DATE DEFAULT NULL;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS fee_paid_until DATE DEFAULT NULL;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS access_key_hash CHAR(64) DEFAULT NULL;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS access_key_at DATETIME DEFAULT NULL;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS access_key_used_at DATETIME DEFAULT NULL;

CREATE TABLE IF NOT EXISTS machine_claims (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS machine_held_uploads (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
