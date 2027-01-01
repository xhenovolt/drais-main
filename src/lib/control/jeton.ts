/**
 * Jeton (Xhenvolt's own office system) working in the Control Center on behalf of a signed-in person.
 *
 *   1. A super admin saves Jeton's PUBLIC key here and chooses: off, view only, view and change, or money as well.
 *   2. Each person links once, from Jeton, with their own Control Center password. A super admin approves the link.
 *   3. Jeton signs every request. DRAIS checks the signature, finds the linked operator, and from there the request is
 *      treated exactly like that operator's own: same permissions, same school limits, same rules.
 *
 * Nothing in Jeton grants power here: being a Jeton administrator means nothing without a link.
 */
import type { NextRequest } from 'next/server';
import { query } from '@/lib/control/db';
import { controlAudit, ensureControlSchema, toControlUser, type ControlUser } from '@/lib/control/auth';
import { JETON_HEADER, JETON_MODES, jetonAllows, jetonNeeds, readEnvelope, type JetonEnvelope, type JetonMode } from '@/lib/control/jeton-rules';

const SETTING = 'jeton_connection';
export interface JetonConnection { publicKey: string; mode: JetonMode }

let ensured: Promise<void> | null = null;
export function ensureJetonSchema(): Promise<void> {
  ensured ??= (async () => {
    await ensureControlSchema();
    await query(`CREATE TABLE IF NOT EXISTS platform_settings (key_name VARCHAR(64) PRIMARY KEY, value_text TEXT, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`, []);
    await query(`CREATE TABLE IF NOT EXISTS jeton_links (
      jeton_user_id VARCHAR(64) NOT NULL PRIMARY KEY, jeton_name VARCHAR(120) NULL, control_user_id BIGINT NOT NULL,
      status VARCHAR(10) NOT NULL DEFAULT 'pending', approved_by BIGINT NULL, approved_at DATETIME NULL, last_used_at DATETIME NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY idx_jeton_links_user (control_user_id))`, []);
    await query(`CREATE TABLE IF NOT EXISTS jeton_requests (
      jti VARCHAR(64) NOT NULL PRIMARY KEY, jeton_user_id VARCHAR(64) NOT NULL, control_user_id BIGINT NULL, method VARCHAR(8) NOT NULL,
      path VARCHAR(190) NOT NULL, ip VARCHAR(64) NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY idx_jeton_requests_at (created_at))`, []);
  })().catch((e) => { ensured = null; throw e; });
  return ensured;
}

/** Null when Jeton has never been connected. A database error is thrown, never read as "allowed". */
export async function jetonConnection(): Promise<JetonConnection | null> {
  await ensureJetonSchema();
  const row = ((await query(`SELECT value_text FROM platform_settings WHERE key_name = ? LIMIT 1`, [SETTING])) as any[])[0];
  if (!row?.value_text) return null;
  const v = JSON.parse(row.value_text);
  return { publicKey: String(v.publicKey ?? ''), mode: JETON_MODES.includes(v.mode) ? v.mode : 'off' };
}

export async function saveJetonConnection(c: JetonConnection | null): Promise<void> {
  await ensureJetonSchema();
  await query(`INSERT INTO platform_settings (key_name, value_text) VALUES (?, ?) ON DUPLICATE KEY UPDATE value_text = VALUES(value_text)`, [SETTING, c ? JSON.stringify(c) : null]);
}

export const fromJeton = (req: NextRequest) => req.headers.has(JETON_HEADER);

/** The signed envelope, or null. Reads a copy of the body, so the route can still read it. */
export async function jetonEnvelope(req: NextRequest, c: JetonConnection): Promise<{ env: JetonEnvelope; pathname: string; body: string } | null> {
  const url = new URL(req.url);
  const body = req.method === 'GET' ? '' : await req.clone().text();
  const env = readEnvelope(req.headers.get(JETON_HEADER), c.publicKey, { method: req.method, path: url.pathname + url.search, body });
  return env && { env, pathname: url.pathname, body };
}

/** Records a one-time request id. False when it was used before. Any other failure is thrown, so nothing runs unrecorded. */
export async function useOnce(env: JetonEnvelope, controlUserId: number | null, method: string, pathname: string): Promise<boolean> {
  try {
    await query(`INSERT INTO jeton_requests (jti, jeton_user_id, control_user_id, method, path, ip) VALUES (?, ?, ?, ?, ?, ?)`,
      [env.jti, env.sub, controlUserId, method, pathname.slice(0, 190), env.ip]);
    return true;
  } catch (e: any) {
    if (e?.code === 'ER_DUP_ENTRY' || e?.errno === 1062) return false;
    throw e;
  }
}

const seen = new WeakMap<NextRequest, Promise<ControlUser | null>>();

/** The operator a signed Jeton request acts for, or null. Called by getControlSession; one answer per request. */
export function jetonOperator(req: NextRequest): Promise<ControlUser | null> {
  let p = seen.get(req);
  if (!p) { p = resolve(req).catch((e) => { console.error('[jeton] refused:', e?.message); return null; }); seen.set(req, p); }
  return p;
}

async function resolve(req: NextRequest): Promise<ControlUser | null> {
  const c = await jetonConnection();
  if (!c || c.mode === 'off') return null;
  const got = await jetonEnvelope(req, c);
  if (!got) return null;
  const need = jetonNeeds(req.method, got.pathname, got.body);
  if (!need || !jetonAllows(c.mode, need)) return null;
  const u = ((await query(
    `SELECT u.id, u.name, u.email, u.role, u.status, u.permissions, u.school_scope, u.access_expires_at
       FROM jeton_links l JOIN control_users u ON u.id = l.control_user_id
      WHERE l.jeton_user_id = ? AND l.status = 'active' AND u.status = 'active' AND (u.access_expires_at IS NULL OR u.access_expires_at > NOW()) LIMIT 1`,
    [got.env.sub])) as any[])[0];
  if (!u) return null;
  if (need !== 'view') {
    if (!(await useOnce(got.env, Number(u.id), req.method, got.pathname))) return null;
    // The route writes its own entry too; this one says the request came through Jeton, and for whom.
    await controlAudit(Number(u.id), 'via_jeton', got.pathname.replace('/api/control-center/', '').slice(0, 190),
      { method: req.method, jeton_user: got.env.name || got.env.sub, request: got.env.jti }, got.env.ip);
  }
  await query(`UPDATE jeton_links SET last_used_at = NOW() WHERE jeton_user_id = ? AND (last_used_at IS NULL OR last_used_at < DATE_SUB(NOW(), INTERVAL 1 MINUTE))`, [got.env.sub]).catch(() => {});
  return toControlUser(u);
}
