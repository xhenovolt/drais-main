/**
 * What a request signed by Jeton must look like, and which Control Center addresses Jeton may use.
 * No database here, so it is all covered by tests (jeton.test.mjs).
 *
 * Header  x-jeton-request: base64url(JSON).base64url(Ed25519 signature over the first part)
 * JSON    { v: 1, sub, name, ip, iat, jti, m, p, h }
 *   sub / name  the Jeton person; iat unix seconds; jti a one-time id; m method; p path with query; h SHA-256 of the body
 * Everything is signed, so a captured request cannot be changed, sent elsewhere, or used later.
 */
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';

export const JETON_HEADER = 'x-jeton-request';
export const JETON_MODES = ['off', 'view', 'change', 'money'] as const;
export type JetonMode = (typeof JETON_MODES)[number];
export interface JetonEnvelope { sub: string; name: string; ip: string | null; iat: number; jti: string }

const MAX_AGE = 60; const MAX_AHEAD = 30;
const BASE = '/api/control-center/';

export const sha256 = (body: string) => createHash('sha256').update(body).digest('hex');

/** Accepts the public key as Jeton shows it (one line of base64) or as a PEM block. Null when it is not an Ed25519 public key. */
export function readPublicKey(text: unknown): KeyObject | null {
  try {
    const raw = String(text ?? '');
    if (/PRIVATE/.test(raw)) return null;
    const der = Buffer.from(raw.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch { return null; }
}

/** Short form both systems show, so a person can compare them. */
export function keyFingerprint(text: string): string | null {
  const key = readPublicKey(text);
  return key && createHash('sha256').update(key.export({ format: 'der', type: 'spki' })).digest('hex').slice(0, 16).match(/.{4}/g)!.join(' ');
}

export function readEnvelope(
  header: string | null | undefined, publicKey: string, req: { method: string; path: string; body: string }, now = Date.now(),
): JetonEnvelope | null {
  const key = readPublicKey(publicKey);
  const [part, sig, extra] = String(header ?? '').split('.');
  if (!key || !part || !sig || extra !== undefined) return null;
  try {
    if (!verify(null, Buffer.from(part), key, Buffer.from(sig, 'base64url'))) return null;
    const p = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    const age = Math.floor(now / 1000) - Number(p.iat);
    if (p.v !== 1 || !Number.isInteger(p.iat) || age > MAX_AGE || age < -MAX_AHEAD) return null;
    if (p.m !== req.method || p.p !== req.path || p.h !== sha256(req.body)) return null;
    if (typeof p.sub !== 'string' || !/^[\w-]{1,64}$/.test(p.sub) || typeof p.jti !== 'string' || !/^[\w-]{16,64}$/.test(p.jti)) return null;
    return { sub: p.sub, name: String(p.name ?? '').slice(0, 120), ip: p.ip ? String(p.ip).slice(0, 64) : null, iat: p.iat, jti: p.jti };
  } catch { return null; }
}

const READ = [
  'overview', 'alerts', 'audit', 'bi', 'bills', 'comm', 'devices', 'devices/uptime', 'health', 'impersonations', 'jobs', 'machines', 'maintenance', 'money-feed', 'pay', 'payments',
  'plans', 'schools', 'schools/:id', 'schools/:id/billing', 'school-users/locks', 'sentinel/status', 'sentinel/incidents', 'sms', 'sms/accounting',
  'sms/pricing', 'sms/routing', 'subscriptions', 'users', 'wallet',
];
/** Never here: permanent delete, operators, secrets, migrations, files and backups. */
const CHANGE: Record<string, string[]> = {
  'alerts': ['POST'], 'devices': ['POST'], 'machines': ['POST'], 'payments': ['POST'], 'plans': ['POST', 'DELETE'],
  'schools/:id': ['POST'], 'schools/:id/billing': ['POST'], 'schools/provision': ['POST'], 'school-users/locks': ['POST'],
  'sentinel/incidents': ['POST'], 'sms': ['POST'], 'sms/pricing': ['PUT', 'POST'], 'sms/routing': ['PUT'], 'subscriptions': ['POST'],
};

/**
 * Where money leaves the account. Needs the 'money' setting, apart from asking MarzPay again about a payment.
 * These routes ask for the person's Control Center password themselves, and keep their limits and repeat protection.
 */
const MONEY = ['wallet', 'bills', 'pay'];
const actionOf = (body: string): unknown => { try { return JSON.parse(body)?.action; } catch { return null; } };

/** What the connection must allow for this address ('view', 'change' or 'money'), null when Jeton may never use it. */
export function jetonNeeds(method: string, pathname: string, body: string): 'view' | 'change' | 'money' | null {
  if (!pathname.startsWith(BASE)) return null;
  const route = pathname.slice(BASE.length).replace(/^schools\/\d+(?=\/|$)/, 'schools/:id');
  if (method === 'GET') return READ.includes(route) ? 'view' : null;
  if (method === 'POST' && MONEY.includes(route)) return actionOf(body) === 'recheck' ? 'change' : 'money';
  if (!CHANGE[route]?.includes(method)) return null;
  if (route === 'schools/:id') {
    try { if (JSON.parse(body)?.action === 'hard_delete') return null; } catch { return null; }
  }
  return 'change';
}

/** Each setting includes the ones before it. */
export const jetonAllows = (mode: JetonMode, need: 'view' | 'change' | 'money') => JETON_MODES.indexOf(mode) >= JETON_MODES.indexOf(need);
