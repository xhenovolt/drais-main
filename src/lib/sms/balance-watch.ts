/**
 * Looks at the balance of the main and the fallback SMS provider once an hour, and tells super admins when it is low:
 * on the Control Center dashboard, and by SMS to the alert phone set under Sentinel (at most once a day per provider).
 * It has no scheduler of its own: it runs where the outbox is pumped, and the database keeps it to one check an hour.
 */
import { query } from '@/lib/db';
import { decryptProviderConfig, SMS_PROVIDER_ADAPTERS, type SmsProviderConfig, type SmsProviderType } from './providers';
import { fallbackId } from './school-routing';

const EVERY_MINUTES = 60;

/** Below this the balance is low. Null: never warn. */
export function lowBalanceLimit(type: string, config: SmsProviderConfig): number | null {
  const own = config.lowBalanceAt?.trim();
  if (own) { const n = Number(own); return Number.isFinite(n) && n > 0 ? n : null; }
  return SMS_PROVIDER_ADAPTERS[type as SmsProviderType]?.defaultLowBalance ?? null;
}

interface Watched { id: number; type: string; name: string; config: SmsProviderConfig; amount: number | null; currency: string | null }
async function watched(): Promise<Watched[]> {
  const rows = (await query(
    `SELECT id, provider_type, display_name, encrypted_config, balance_amount, balance_currency FROM sms_provider_configs WHERE enabled = 1 AND (is_active = 1 OR id = ?)`, [(await fallbackId()) ?? 0],
  ).catch(() => [])) as any[];
  return rows.flatMap((r) => {
    try { return [{ id: Number(r.id), type: r.provider_type, name: r.display_name, config: decryptProviderConfig(String(r.encrypted_config)), amount: r.balance_amount == null ? null : Number(r.balance_amount), currency: r.balance_currency }]; }
    catch { return []; }
  });
}
const money = (w: { currency: string | null }, n: number) => `${w.currency ? `${w.currency} ` : ''}${n.toLocaleString('en-US')}${w.currency ? '' : ' credits'}`;
const isLow = (w: Watched, amount: number | null) => { const limit = lowBalanceLimit(w.type, w.config); return amount !== null && limit !== null && amount < limit; };

/** For the dashboard: what is low right now, from the last check. */
export async function lowBalances(): Promise<string[]> {
  return (await watched()).filter((w) => isLow(w, w.amount)).map((w) => `${w.name} SMS balance is low: ${money(w, w.amount!)}`);
}

export async function watchBalances(): Promise<{ checked: number; alerts: number }> {
  const out = { checked: 0, alerts: 0 };
  for (const w of await watched()) {
    const recent = (await query(`SELECT 1 FROM sms_provider_operations WHERE provider_id = ? AND operation = 'balance_check' AND created_at > DATE_SUB(NOW(), INTERVAL ? MINUTE) LIMIT 1`, [w.id, EVERY_MINUTES]).catch(() => [1])) as unknown[];
    if (recent.length) continue;
    // Claimed before asking, so two servers waking together ask once.
    const row = (await query(`INSERT INTO sms_provider_operations (provider_id, provider_type, operation, success) VALUES (?, ?, 'balance_check', 0)`, [w.id, w.type]).catch(() => null)) as { insertId?: number } | null;
    if (!row?.insertId) continue;
    const b = await SMS_PROVIDER_ADAPTERS[w.type as SmsProviderType]?.getBalance(w.config).catch(() => null);
    if (!b?.supported) continue;
    out.checked++;
    await query(`UPDATE sms_provider_operations SET success = ?, error_message = ?, metadata_json = ? WHERE id = ?`, [b.ok ? 1 : 0, b.ok ? null : String(b.error ?? '').slice(0, 500), JSON.stringify({ balance: b.amount }), row.insertId]).catch(() => undefined);
    if (!b.ok) continue;
    await query(`UPDATE sms_provider_configs SET balance_amount = ?, balance_currency = ?, balance_units = ?, balance_checked_at = NOW() WHERE id = ?`, [b.amount, b.currency, b.units, w.id]).catch(() => undefined);
    if (isLow(w, b.amount) && await alertLow(w, `${w.name} SMS balance is low: ${money(b, b.amount!)}. Top up so messages keep going out.`)) out.alerts++;
  }
  return out;
}

async function alertLow(w: Watched, message: string): Promise<boolean> {
  const { ensureHealthHistorySchema } = await import('@/lib/control/health-history');
  await ensureHealthHistorySchema();
  const kind = `sms_low_balance:${w.id}`;
  if (((await query(`SELECT 1 FROM platform_alerts WHERE kind = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 DAY) LIMIT 1`, [kind]).catch(() => [1])) as unknown[]).length) return false;
  await query(`INSERT INTO platform_alerts (kind, severity, message) VALUES (?, 'warning', ?)`, [kind, message.slice(0, 400)]).catch(() => undefined);
  const { alertingEnabled, getAlertPhone } = await import('@/lib/sentinel/alert');
  const phone = (await alertingEnabled()) ? await getAlertPhone() : null;
  if (phone) { const { sendCentralSMS } = await import('./central'); await sendCentralSMS(phone, `DRAIS: ${message}`).catch(() => undefined); }
  return true;
}
