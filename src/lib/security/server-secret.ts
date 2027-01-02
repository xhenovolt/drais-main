/**
 * Secrets the server needs when their own setting is missing. Nothing here is
 * ever a value written in the code: that code is public, so such a value is no secret.
 *
 * A purpose first uses its own setting. Without it, a key is made from another
 * secret this server already has; each purpose gets a different one, and none
 * of them tells anything about the secret it came from.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const SHARED = ['DEVICE_ENCRYPTION_KEY', 'SMS_PROVIDER_ENCRYPTION_KEY', 'ENCRYPTION_KEY', 'DRAIS_VERIFICATION_SECRET', 'SESSION_COOKIE_SECRET'];

/** All keys that count for a purpose, the one to use for new things first. Empty: this server has no secret at all. */
export function derivedSecrets(purpose: string, env: Record<string, string | undefined> = process.env): string[] {
  const out = SHARED.map((n) => env[n]).filter((v): v is string => !!v && v.length >= 16).map((v) => createHmac('sha256', v).update(`drais:${purpose}`).digest('hex'));
  if (!out.length && env.NODE_ENV !== 'production') out.push(createHmac('sha256', 'local-development').update(`drais:${purpose}`).digest('hex'));
  return [...new Set(out)];
}

/** Same text? Takes equally long whether it is nearly right or not. */
export function sameSecret(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
