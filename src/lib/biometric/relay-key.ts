/**
 * The key a relay program signs in with. Each machine has its own, shown to its
 * school under Settings → Relay, so one school's key never opens another's machine.
 *
 * RELAY_KEY is the older key shared by every relay. It still works while it is
 * set, so relays already running keep running; remove the setting once they all
 * have their own key.
 */
import { createHmac } from 'node:crypto';
import { derivedSecrets, sameSecret } from '@/lib/security/server-secret';

const keyFrom = (secret: string, sn: string) => `DR-${createHmac('sha256', secret).update(sn.trim()).digest('hex').slice(0, 40).toUpperCase()}`;

/** null when this server has no secret to make keys from. */
export function relayKeyFor(deviceSn: string): string | null {
  const [secret] = derivedSecrets('relay');
  return secret && deviceSn.trim() ? keyFrom(secret, deviceSn) : null;
}

export function relayMayIn(key: unknown, deviceSn: unknown): boolean {
  if (sameSecret(key, process.env.RELAY_KEY)) return true;
  return typeof deviceSn === 'string' && !!deviceSn.trim() && derivedSecrets('relay').some((s) => sameSecret(key, keyFrom(s, deviceSn)));
}
