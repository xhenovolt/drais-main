/**
 * "Forgot password" for school users: a 6-digit code by SMS to the phone number of the account.
 *
 * Nothing here tells a caller whether an account exists, has a phone number, or is locked: requestRecovery
 * returns nothing, and resetWithCode gives one and the same refusal for every wrong combination.
 */
import bcrypt from 'bcryptjs';
import { randomInt } from 'crypto';
import { query } from '@/lib/db';
import { normalizePhoneNumber, sendSMS } from '@/lib/africastalking';
import { AuditAction, logAudit } from '@/lib/audit';
import { clearFailedAttempts, ensureLockoutColumn } from '@/lib/auth/login-lockout';

export const CODE_MINUTES = 10;
export const MAX_TRIES = 5;
const WAIT_SECONDS = 60, PER_HOUR = 3, PER_DAY = 6, PER_IP_HOUR = 30; // one school often shares one IP
const DUMMY = '$2b$10$8UbyS1VLIBxh51DcsHBHRetXFdSSekh6YQC/3WMAPNVb3RwXs9XhG'; // hash of a random value nobody knows

/** PURE: may another code be sent? Protects the person from a flood and the SMS balance from abuse. */
export function maySend(c: { lastMinute: number; lastHour: number; lastDay: number; ipHour: number }): boolean {
  return c.lastMinute === 0 && c.lastHour < PER_HOUR && c.lastDay < PER_DAY && c.ipHour < PER_IP_HOUR;
}
/** PURE: the first usable number wins: the account's own, else that of the same person's record. */
export function recoveryPhone(...numbers: Array<string | null | undefined>): string | null {
  for (const n of numbers) { const ok = n?.trim() ? normalizePhoneNumber(n) : null; if (ok) return ok; }
  return null;
}

let ensured: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  // Same definition as migration 062, so recovery works before anyone has run it.
  ensured ??= query(
    `CREATE TABLE IF NOT EXISTS user_recovery_codes (
       id BIGINT PRIMARY KEY AUTO_INCREMENT, user_id BIGINT NOT NULL, code_hash VARCHAR(100) NOT NULL, ip VARCHAR(64) NULL,
       attempts INT NOT NULL DEFAULT 0, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at DATETIME NOT NULL,
       consumed_at DATETIME NULL, KEY idx_recovery_user (user_id, created_at), KEY idx_recovery_ip (ip, created_at))`, [],
  ).then(() => undefined).catch((e) => { ensured = null; throw e; });
  return ensured;
}

interface Account { id: number; school_id: number | null; phone: string | null; person_phone: string | null }
/** The account the login page would pick for this email. Only an active one can be recovered. */
async function findAccount(email: string): Promise<Account | null> {
  const rows = (await query(
    `SELECT u.id, u.school_id, u.phone, u.is_active, p.phone AS person_phone
       FROM users u LEFT JOIN people p ON p.id = u.person_id AND p.school_id = u.school_id
      WHERE u.email = ? AND u.deleted_at IS NULL LIMIT 1`, [email])) as Array<Account & { is_active: number }>;
  return rows[0] && Number(rows[0].is_active) === 1 ? rows[0] : null;
}

export async function requestRecovery(email: string, ip: string, userAgent: string | null): Promise<void> {
  await ensureTable();
  const user = await findAccount(email);
  if (!user) return;
  const audit = (details: Record<string, unknown>) => logAudit({
    schoolId: Number(user.school_id) || 0, userId: Number(user.id), action: AuditAction.PASSWORD_RESET,
    entityType: 'user', entityId: Number(user.id), details, ip, userAgent,
  });
  const phone = recoveryPhone(user.phone, user.person_phone);
  if (!phone) { void audit({ step: 'no_phone_on_account' }); return; }
  const [c] = (await query(
    `SELECT COALESCE(SUM(user_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL ${WAIT_SECONDS} SECOND)), 0) AS m,
            COALESCE(SUM(user_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)), 0) AS h,
            COALESCE(SUM(user_id = ?), 0) AS d,
            COALESCE(SUM(ip = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)), 0) AS i
       FROM user_recovery_codes
      WHERE created_at > DATE_SUB(NOW(), INTERVAL 1 DAY) AND (user_id = ? OR ip = ?)`,
    [user.id, user.id, user.id, ip, user.id, ip])) as any[];
  if (!maySend({ lastMinute: Number(c.m), lastHour: Number(c.h), lastDay: Number(c.d), ipHour: Number(c.i) })) { void audit({ step: 'too_many_requests' }); return; }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await query(
    `INSERT INTO user_recovery_codes (user_id, code_hash, ip, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ${CODE_MINUTES} MINUTE))`,
    [user.id, await bcrypt.hash(code, 10), ip]);
  // Same wording as the parent portal's codes: the usual "Your code is … do not share" is often filtered by carriers.
  const sms = await sendSMS(phone, `Please use ${code} as your DRAIS code to set a new password.`);
  if (!sms?.success) console.error('[password-recovery] SMS not delivered:', sms?.error || 'unknown');
  void audit({ step: sms?.success ? 'code_sent' : 'code_not_delivered' });
}

export async function resetWithCode(email: string, code: string, password: string, ip: string, userAgent: string | null): Promise<boolean> {
  await ensureTable();
  const user = await findAccount(email);
  const row = user ? ((await query(
    `SELECT id, code_hash FROM user_recovery_codes WHERE user_id = ? AND consumed_at IS NULL AND expires_at > NOW() ORDER BY id DESC LIMIT 1`,
    [user.id])) as any[])[0] : null;
  // Count the try BEFORE comparing, in one statement, so parallel guesses cannot exceed the limit.
  const counted: any = row ? await query(
    `UPDATE user_recovery_codes SET attempts = attempts + 1 WHERE id = ? AND consumed_at IS NULL AND attempts < ${MAX_TRIES}`, [row.id]) : null;
  const usable = Number(counted?.affectedRows ?? 0) === 1;
  const match = await bcrypt.compare(code, usable ? row.code_hash : DUMMY); // same work either way
  if (!user || !usable || !match) return false;
  const used: any = await query(`UPDATE user_recovery_codes SET consumed_at = NOW() WHERE id = ? AND consumed_at IS NULL`, [row.id]);
  if (Number(used?.affectedRows ?? 0) !== 1) return false; // the same code sent twice at once

  await ensureLockoutColumn();
  await query(`UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = NOW() WHERE id = ?`, [await bcrypt.hash(password, 12), user.id]);
  await clearFailedAttempts(Number(user.id));
  // Whoever was signed in with the old password is signed out everywhere, and older codes stop working.
  await query(`UPDATE sessions SET is_active = 0 WHERE user_id = ?`, [user.id]);
  await query(`UPDATE user_recovery_codes SET consumed_at = NOW() WHERE user_id = ? AND consumed_at IS NULL`, [user.id]);
  void logAudit({
    schoolId: Number(user.school_id) || 0, userId: Number(user.id), action: AuditAction.PASSWORD_RESET,
    entityType: 'user', entityId: Number(user.id), details: { step: 'password_changed', by: 'sms_code' }, ip, userAgent,
  });
  return true;
}
