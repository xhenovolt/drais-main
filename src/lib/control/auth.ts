/**
 * DRAIS Control Center — ISOLATED authentication (Xhenvolt security domain).
 *
 * A completely separate boundary from school auth: its own tables
 * (control_users / control_sessions / control_audit_logs), its own cookie
 * (drais_control), its own password hashing (node scrypt — no shared code
 * paths with school login). Nothing here reads or writes `users`,
 * `sessions` or any school-auth table, so mistakes in the Control Center
 * can never break school login.
 *
 * Session tokens: 48 random bytes (hex) in the cookie; only the SHA-256 of
 * the token is stored, so a database leak does not leak usable sessions.
 */
import { query } from '@/lib/control/db';
import { randomBytes, scrypt as _scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import type { NextRequest } from 'next/server';
import { throttleDecision, recentFailures, recordLoginAttempt, clearFailures } from '@/lib/control/login-guard';
import { generateTotpSecret, matchTotpStep, verifyTotp, otpauthUrl, generateRecoveryCodes, hashRecovery } from '@/lib/control/totp';

const scrypt = promisify(_scrypt) as (pw: string, salt: string, len: number) => Promise<Buffer>;

export const CONTROL_COOKIE = 'drais_control';
const SESSION_HOURS = 12;

export type ControlRole = 'XHENVOLT_SUPER_ADMIN' | 'XHENVOLT_OPERATOR' | 'XHENVOLT_VIEWER';

export interface ControlUser {
  id: number; name: string; email: string; role: ControlRole; status: string;
  /** Explicit permission list (Operators screen); null = the role's preset. Super admins hold everything regardless. */
  permissions?: string[] | null;
  /** School ids this operator is limited to; null = every school. */
  schoolScope?: number[] | null;
  accessExpiresAt?: string | null;
}

const parseJsonList = (v: unknown): any[] | null => {
  if (v == null || v === '') return null;
  if (Array.isArray(v)) return v;
  try { const p = JSON.parse(String(v)); return Array.isArray(p) ? p : null; } catch { return null; }
};

/** Row (with permissions / school_scope / access_expires_at) → ControlUser. */
export function toControlUser(u: any): ControlUser {
  const scope = parseJsonList(u.school_scope);
  return {
    id: Number(u.id), name: u.name, email: u.email, role: u.role, status: u.status,
    permissions: parseJsonList(u.permissions)?.map(String) ?? null,
    schoolScope: scope ? scope.map(Number).filter((n) => Number.isFinite(n) && n > 0) : null,
    accessExpiresAt: u.access_expires_at ? new Date(u.access_expires_at).toISOString() : null,
  };
}

/* ── schema (runtime ensure, promise-gated — additive only) ───────────── */
let ensured: Promise<void> | null = null;
export function ensureControlSchema(): Promise<void> {
  if (ensured) return ensured;
  ensured = (async () => {
    await query(
      `CREATE TABLE IF NOT EXISTS control_users (
         id BIGINT PRIMARY KEY AUTO_INCREMENT,
         name VARCHAR(120) NOT NULL,
         email VARCHAR(190) NOT NULL,
         password_hash VARCHAR(255) NOT NULL,
         role VARCHAR(40) NOT NULL DEFAULT 'XHENVOLT_OPERATOR',
         status VARCHAR(16) NOT NULL DEFAULT 'active',
         created_by BIGINT DEFAULT NULL,
         created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
         last_login TIMESTAMP NULL DEFAULT NULL,
         UNIQUE KEY uk_control_email (email)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`, []);
    await query(
      `CREATE TABLE IF NOT EXISTS control_sessions (
         id BIGINT PRIMARY KEY AUTO_INCREMENT,
         user_id BIGINT NOT NULL,
         token_hash CHAR(64) NOT NULL,
         ip VARCHAR(64) DEFAULT NULL,
         user_agent VARCHAR(255) DEFAULT NULL,
         expires_at DATETIME NOT NULL,
         last_activity_at DATETIME DEFAULT NULL,
         revoked_at DATETIME DEFAULT NULL,
         created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
         UNIQUE KEY uk_control_token (token_hash),
         KEY idx_user (user_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`, []);
    for (const ddl of [
      `ADD COLUMN last_activity_at DATETIME DEFAULT NULL`,
      `ADD COLUMN revoked_at DATETIME DEFAULT NULL`,
      `ADD INDEX idx_control_session_user_active (user_id, revoked_at, expires_at)`,
    ]) { await query(`ALTER TABLE control_sessions ${ddl}`, []).catch(() => {}); }
    // Optional 2FA columns (additive; opt-in per operator).
    for (const ddl of [
      `ADD COLUMN totp_secret VARCHAR(64) DEFAULT NULL`,
      `ADD COLUMN totp_enabled TINYINT NOT NULL DEFAULT 0`,
      `ADD COLUMN totp_recovery JSON`,
      // Per-operator access (Operators screen): explicit permissions, school scope, expiry.
      `ADD COLUMN permissions JSON`,
      `ADD COLUMN school_scope JSON`,
      `ADD COLUMN access_expires_at DATETIME DEFAULT NULL`,
      `ADD COLUMN notes VARCHAR(500) DEFAULT NULL`,
      `ADD COLUMN updated_at TIMESTAMP NULL DEFAULT NULL`,
    ]) { await query(`ALTER TABLE control_users ${ddl}`, []).catch(() => {}); }
    await query(
      `CREATE TABLE IF NOT EXISTS control_audit_logs (
         id BIGINT PRIMARY KEY AUTO_INCREMENT,
         user_id BIGINT DEFAULT NULL,
         action VARCHAR(80) NOT NULL,
         resource VARCHAR(190) DEFAULT NULL,
         metadata TEXT,
         ip VARCHAR(64) DEFAULT NULL,
         created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
         KEY idx_created (created_at),
         KEY idx_user (user_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`, []);
  })();
  return ensured;
}

/* ── password hashing (pure, exported for tests) ──────────────────────── */

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt}$${key.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, salt, hex] = String(stored || '').split('$');
  if (scheme !== 'scrypt' || !salt || !hex) return false;
  const key = await scrypt(password, salt, 64);
  const expected = Buffer.from(hex, 'hex');
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/** PURE role gate: who may manage Control Center users / features. */
export function canManage(role: string | null | undefined): boolean {
  return role === 'XHENVOLT_SUPER_ADMIN';
}

/* ── lifecycle ────────────────────────────────────────────────────────── */

export async function hasAnyControlUser(): Promise<boolean> {
  await ensureControlSchema();
  const r = (await query(`SELECT 1 FROM control_users LIMIT 1`, [])) as any[];
  return r.length > 0;
}

export async function createControlUser(args: {
  name: string; email: string; password: string; role: ControlRole; createdBy?: number | null;
}): Promise<{ ok: boolean; id?: number; reason?: string }> {
  await ensureControlSchema();
  if (!args.name.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(args.email)) return { ok: false, reason: 'Valid name and email are required' };
  if ((args.password || '').length < 10) return { ok: false, reason: 'Password must be at least 10 characters' };
  const hash = await hashPassword(args.password);
  try {
    const res = (await query(
      `INSERT INTO control_users (name, email, password_hash, role, created_by) VALUES (?, ?, ?, ?, ?)`,
      [args.name.trim(), args.email.toLowerCase().trim(), hash, args.role, args.createdBy ?? null],
    )) as unknown as { insertId: number };
    return { ok: true, id: res.insertId };
  } catch (e: any) {
    return { ok: false, reason: /Duplicate/.test(e?.message) ? 'Email already registered' : 'Failed to create user' };
  }
}

export async function loginControl(
  email: string, password: string, ip?: string | null, userAgent?: string | null, totp?: string,
): Promise<{ ok: boolean; token?: string; user?: ControlUser; reason?: string; retryAfterSec?: number; needs2fa?: boolean }> {
  await ensureControlSchema();
  const normEmail = String(email || '').toLowerCase().trim();

  // Brute-force guard (E-1): block once too many recent failures pile up.
  const { failures, secondsSinceLast } = await recentFailures(normEmail);
  const gate = throttleDecision(failures, secondsSinceLast);
  if (gate.blocked) {
    await controlAudit(null, 'login_throttled', 'session', { email: normEmail, failures }, ip ?? null);
    return { ok: false, reason: `Too many attempts. Try again in ${gate.retryAfterSec}s.`, retryAfterSec: gate.retryAfterSec };
  }

  const rows = (await query(
    `SELECT id, name, email, password_hash, role, status, totp_secret, totp_enabled, totp_recovery,
            permissions, school_scope, access_expires_at,
            (access_expires_at IS NOT NULL AND access_expires_at <= NOW()) AS expired
       FROM control_users WHERE email = ? LIMIT 1`,
    [normEmail],
  )) as any[];
  const u = rows[0];
  // Constant-shape failure: verify against a dummy hash when no user found.
  const ok = u ? await verifyPassword(password, u.password_hash) : (await verifyPassword(password, 'scrypt$00$00'), false);
  if (!u || !ok || u.status !== 'active' || Number(u.expired) === 1) {
    await recordLoginAttempt(normEmail, ip ?? null, false);
    await controlAudit(null, 'login_failed', 'session', { email: normEmail }, ip ?? null);
    return u && ok && u.status !== 'active'
      ? { ok: false, reason: u.status === 'suspended' ? 'Your Control Center access is suspended' : 'Account is disabled' }
      : u && ok && Number(u.expired) === 1
        ? { ok: false, reason: 'Your Control Center access has expired' }
        : { ok: false, reason: 'Invalid email or password' };
  }

  // Optional second factor (E-2): only enforced when the operator opted in.
  if (Number(u.totp_enabled) === 1) {
    const code = String(totp || '').trim();
    if (!code) return { ok: false, needs2fa: true, reason: 'Enter your authenticator code' };
    let passed = verifyTotp(u.totp_secret, code);
    if (!passed) {
      // Fall back to a one-time recovery code (consumed on use).
      const recovery: string[] = (() => { try { return typeof u.totp_recovery === 'object' && u.totp_recovery ? u.totp_recovery : JSON.parse(u.totp_recovery || '[]'); } catch { return []; } })();
      const h = hashRecovery(code);
      if (recovery.includes(h)) {
        passed = true;
        await query(`UPDATE control_users SET totp_recovery = ? WHERE id = ?`, [JSON.stringify(recovery.filter((x) => x !== h)), u.id]).catch(() => {});
        await controlAudit(u.id, 'twofactor_recovery_used', 'control_users', null, ip ?? null);
      }
    }
    if (!passed) {
      await recordLoginAttempt(normEmail, ip ?? null, false);
      await controlAudit(u.id, 'login_failed', 'session', { reason: 'invalid_twofactor' }, ip ?? null);
      return { ok: false, needs2fa: true, reason: 'Invalid authenticator code' };
    }
  }

  await cleanupControlSessions();
  const token = randomBytes(48).toString('hex');
  await query(
    `INSERT INTO control_sessions (user_id, token_hash, ip, user_agent, expires_at, last_activity_at)
     VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? HOUR), NOW())`,
    [u.id, hashToken(token), ip ?? null, (userAgent || '').slice(0, 250) || null, SESSION_HOURS],
  );
  await query(`UPDATE control_users SET last_login = NOW() WHERE id = ?`, [u.id]);
  await recordLoginAttempt(normEmail, ip ?? null, true);
  await clearFailures(normEmail); // reset the counter on a good login
  await controlAudit(u.id, 'login', 'session', null, ip);
  return { ok: true, token, user: toControlUser(u) };
}

export const PAYMENT_CODE_SWITCH = 'payment_authenticator_code';
/** Read directly, not with getSetting: that hides a database error, which here would quietly skip the code. */
export async function paymentCodeOn(): Promise<boolean> {
  const rows = (await query(`SELECT value_text FROM platform_settings WHERE key_name = ? LIMIT 1`, [PAYMENT_CODE_SWITCH])
    .catch((e: any) => { if (e?.code === 'ER_NO_SUCH_TABLE') return []; throw e; })) as any[];
  return rows[0]?.value_text === 'on';
}

/**
 * Ask a signed-in operator to prove who they are again, before money moves: their password, and a fresh authenticator
 * code when a super admin switched that on (Settings, off by default; recovery codes are not accepted). Wrong tries
 * count toward the same lockout as signing in. `step` is null when no code was needed.
 *
 * `codeWhen: 'has_2fa'` is for switching the rule off: a code only from someone who has an authenticator, so nobody can
 * be locked out by the rule itself.
 */
export async function reauthenticate(
  user: ControlUser, password: string, code: string, ip?: string | null, codeWhen: 'switch_on' | 'has_2fa' | 'never' = 'switch_on',
): Promise<{ ok: true; step: number | null } | { ok: false; status: number; reason: string }> {
  await ensureControlSchema();
  const { failures, secondsSinceLast } = await recentFailures(user.email);
  const gate = throttleDecision(failures, secondsSinceLast);
  if (gate.blocked) return { ok: false, status: 429, reason: `Too many wrong attempts. Try again in ${gate.retryAfterSec}s.` };
  const u = ((await query(`SELECT password_hash, totp_secret, totp_enabled FROM control_users WHERE id = ? AND status = 'active' LIMIT 1`, [user.id])) as any[])[0];
  if (!u) return { ok: false, status: 401, reason: 'Please sign in again' };
  const has2fa = Number(u.totp_enabled) === 1;
  const needCode = codeWhen === 'has_2fa' ? has2fa : codeWhen === 'switch_on' && (await paymentCodeOn());
  if (needCode && !has2fa) return { ok: false, status: 403, reason: 'Turn on two-factor authentication under Sessions first. It is needed to confirm this.' };
  const passwordOk = await verifyPassword(password, u.password_hash);
  const step = needCode ? matchTotpStep(u.totp_secret, code) : null;
  if (!passwordOk || (needCode && step === null)) {
    await recordLoginAttempt(user.email, ip ?? null, false);
    return { ok: false, status: 401, reason: needCode ? 'Wrong password or authenticator code' : 'Wrong password' };
  }
  await clearFailures(user.email);
  return { ok: true, step };
}

/* ── optional 2FA (opt-in per operator) ───────────────────────────────── */

export async function getTotpStatus(userId: number): Promise<{ enabled: boolean }> {
  await ensureControlSchema();
  const r = (await query(`SELECT totp_enabled FROM control_users WHERE id = ? LIMIT 1`, [userId]).catch(() => [])) as any[];
  return { enabled: Number(r[0]?.totp_enabled) === 1 };
}

/** Step 1: generate + store a pending secret; return it + the otpauth URI. Null while 2FA is on: replacing it would
 *  let an unattended session switch the old authenticator off without a code. */
export async function beginTotpEnrollment(userId: number, email: string): Promise<{ secret: string; otpauth: string } | null> {
  if ((await getTotpStatus(userId)).enabled) return null;
  const secret = generateTotpSecret();
  // Store as pending (secret set, still disabled) until a code confirms it.
  await query(`UPDATE control_users SET totp_secret = ?, totp_enabled = 0 WHERE id = ? AND totp_enabled = 0`, [secret, userId]);
  return { secret, otpauth: otpauthUrl(secret, email) };
}

/** Step 2: verify a code against the pending secret → enable + issue recovery codes. */
export async function confirmTotpEnrollment(userId: number, code: string, ip?: string | null): Promise<{ ok: boolean; reason?: string; recovery?: string[] }> {
  await ensureControlSchema();
  const r = (await query(`SELECT totp_secret, totp_enabled FROM control_users WHERE id = ? LIMIT 1`, [userId]).catch(() => [])) as any[];
  const secret = r[0]?.totp_secret;
  if (!secret) return { ok: false, reason: 'Start 2FA setup first' };
  if (!verifyTotp(secret, code)) return { ok: false, reason: 'That code did not match — check your authenticator time.' };
  const recovery = generateRecoveryCodes();
  await query(`UPDATE control_users SET totp_enabled = 1, totp_recovery = ? WHERE id = ?`,
    [JSON.stringify(recovery.map(hashRecovery)), userId]);
  await controlAudit(userId, 'twofactor_enabled', 'control_users', null, ip ?? null);
  return { ok: true, recovery };
}

/** Disable 2FA — requires a current code (or recovery) to prevent hijack. */
export async function disableTotp(userId: number, code: string, ip?: string | null): Promise<{ ok: boolean; reason?: string }> {
  await ensureControlSchema();
  const r = (await query(`SELECT totp_secret, totp_enabled, totp_recovery FROM control_users WHERE id = ? LIMIT 1`, [userId]).catch(() => [])) as any[];
  if (Number(r[0]?.totp_enabled) !== 1) return { ok: true }; // already off
  const recovery: string[] = (() => { try { return typeof r[0].totp_recovery === 'object' && r[0].totp_recovery ? r[0].totp_recovery : JSON.parse(r[0].totp_recovery || '[]'); } catch { return []; } })();
  const okCode = verifyTotp(r[0].totp_secret, code) || recovery.includes(hashRecovery(code));
  if (!okCode) return { ok: false, reason: 'Enter a valid code to disable 2FA' };
  await query(`UPDATE control_users SET totp_enabled = 0, totp_secret = NULL, totp_recovery = NULL WHERE id = ?`, [userId]);
  await controlAudit(userId, 'twofactor_disabled', 'control_users', null, ip ?? null);
  return { ok: true };
}

export async function logoutControl(token: string): Promise<void> {
  await ensureControlSchema();
  await query(`UPDATE control_sessions SET revoked_at = NOW() WHERE token_hash = ?`, [hashToken(token)]).catch(() => {});
}

export async function getControlSession(req: NextRequest): Promise<ControlUser | null> {
  // A request signed by Jeton stands or falls on its signature; a cookie sent with it is ignored.
  if (req.headers.has('x-jeton-request')) return (await import('@/lib/control/jeton')).jetonOperator(req);
  const token = req.cookies.get(CONTROL_COOKIE)?.value;
  if (!token) return null;
  await ensureControlSchema();
  const rows = (await query(
    `SELECT u.id, u.name, u.email, u.role, u.status, u.permissions, u.school_scope, u.access_expires_at
       FROM control_sessions s JOIN control_users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > NOW() AND s.revoked_at IS NULL AND u.status = 'active'
        AND (u.access_expires_at IS NULL OR u.access_expires_at > NOW()) LIMIT 1`,
    [hashToken(token)],
  )) as any[];
  const u = rows[0];
  if (u) await query(`UPDATE control_sessions SET last_activity_at = NOW() WHERE token_hash = ?`, [hashToken(token)]).catch(() => {});
  return u ? toControlUser(u) : null;
}

export async function listControlSessions(req: NextRequest, userId: number) {
  const currentToken = req.cookies.get(CONTROL_COOKIE)?.value;
  const rows = (await query(
    `SELECT id, ip, user_agent, created_at, expires_at, last_activity_at, revoked_at,
            (token_hash = ?) AS is_current
       FROM control_sessions
      WHERE user_id = ? AND revoked_at IS NULL AND expires_at > NOW()
      ORDER BY last_activity_at DESC, created_at DESC`,
    [currentToken ? hashToken(currentToken) : '', userId],
  )) as any[];
  return rows.map((row) => ({
    id: Number(row.id),
    session_ref: hashToken(String(row.id)).slice(0, 12),
    ip: row.ip,
    user_agent: row.user_agent,
    created_at: row.created_at,
    expires_at: row.expires_at,
    last_activity_at: row.last_activity_at,
    is_current: Number(row.is_current) === 1,
  }));
}

export async function revokeControlSession(userId: number, sessionId: number, currentToken?: string | null): Promise<boolean> {
  const result = (await query(
    `UPDATE control_sessions SET revoked_at = NOW()
      WHERE id = ? AND user_id = ? AND revoked_at IS NULL
        AND token_hash <> ?`,
    [sessionId, userId, currentToken ? hashToken(currentToken) : ''],
  )) as any;
  return Number(result?.affectedRows || 0) > 0;
}

export async function revokeOtherControlSessions(userId: number, currentToken: string): Promise<number> {
  const result = (await query(
    `UPDATE control_sessions SET revoked_at = NOW()
      WHERE user_id = ? AND revoked_at IS NULL AND token_hash <> ?`,
    [userId, hashToken(currentToken)],
  )) as any;
  return Number(result?.affectedRows || 0);
}

export async function revokeAllControlSessions(userId: number): Promise<number> {
  const result = (await query(
    `UPDATE control_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL`,
    [userId],
  )) as any;
  return Number(result?.affectedRows || 0);
}

export async function cleanupControlSessions(): Promise<number> {
  const result = (await query(
    `DELETE FROM control_sessions WHERE expires_at <= NOW() OR revoked_at IS NOT NULL`,
    [],
  )) as any;
  return Number(result?.affectedRows || 0);
}

export const clientIp = (req: NextRequest): string | null =>
  (req.headers.get('x-forwarded-for')?.split(',')[0] || req.headers.get('x-real-ip') || '').trim() || null;

/** Every Control Center action lands here — who, what, where, when. */
export async function controlAudit(
  userId: number | null, action: string, resource?: string | null,
  metadata?: Record<string, unknown> | null, ip?: string | null,
): Promise<void> {
  try {
    await ensureControlSchema();
    await query(
      `INSERT INTO control_audit_logs (user_id, action, resource, metadata, ip) VALUES (?, ?, ?, ?, ?)`,
      [userId, action, resource ?? null, metadata ? JSON.stringify(metadata) : null, ip ?? null],
    );
  } catch { /* audit must never break the operation */ }
}
