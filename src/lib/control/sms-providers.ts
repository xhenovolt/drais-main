import { query } from '@/lib/control/db';
import { ensureCentralSmsSchema } from '@/lib/sms/central';
import { decryptProviderConfig, encryptProviderConfig, fingerprintProviderConfig, providerWebhookToken, SMS_PROVIDER_ADAPTERS, type SmsProviderConfig, type SmsProviderType } from '@/lib/sms/providers';
import { clearRouteCache, fallbackId, saveFallbackId } from '@/lib/sms/school-routing';
import { lowBalanceLimit } from '@/lib/sms/balance-watch';

export interface SmsProviderInput {
  providerType: SmsProviderType;
  displayName?: string;
  config: SmsProviderConfig;
}

/** What the browser may see. Only settings that are not secret are shown; everything else just says that it is saved. */
const SHOWN = ['senderId', 'baseUrl', 'environment', 'rateLimitPerMinute', 'lowBalanceAt'];
export const safeConfig = (config: SmsProviderConfig): Record<string, string> =>
  Object.fromEntries(Object.entries(config).filter(([, v]) => !!v).map(([k, v]) => [k, SHOWN.includes(k) ? String(v) : 'saved']));

function rowView(row: any, config: SmsProviderConfig) {
  return {
    id: Number(row.id), provider_type: row.provider_type, display_name: row.display_name,
    enabled: Number(row.enabled) === 1, active: Number(row.is_active) === 1,
    status: row.status, status_message: row.status_message || null,
    low_balance_at: lowBalanceLimit(row.provider_type, config),
    config: safeConfig(config), configured_fields: Object.keys(config).filter((key) => !!config[key]),
    balance: row.balance_amount == null ? null : { amount: Number(row.balance_amount), currency: row.balance_currency || null, units: row.balance_units == null ? null : Number(row.balance_units), checked_at: row.balance_checked_at || null },
    last_success_at: row.last_success_at || null, last_failure_at: row.last_failure_at || null,
    last_provider_message_id: row.last_provider_message_id || null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

async function loadRow(id: number): Promise<{ row: any; config: SmsProviderConfig } | null> {
  await ensureCentralSmsSchema();
  const rows = await query(`SELECT * FROM sms_provider_configs WHERE id = ? LIMIT 1`, [id]).catch(() => []) as any[];
  if (!rows[0]) return null;
  return { row: rows[0], config: decryptProviderConfig(String(rows[0].encrypted_config)) };
}

/** `canEdit`: also the address for delivery reports, whose token must stay with people who manage providers. */
export async function listSmsProviders(canEdit = false) {
  await ensureCentralSmsSchema();
  const rows = await query(`SELECT * FROM sms_provider_configs ORDER BY display_name ASC`).catch(() => []) as any[];
  return rows.map((row) => {
    const more = canEdit && row.provider_type === 'egosms' ? { webhook_path: `/api/comm/webhooks/egosms/${providerWebhookToken('egosms')}` } : {};
    try { return { ...rowView(row, decryptProviderConfig(String(row.encrypted_config))), ...more }; }
    catch { return { ...rowView(row, {}), ...more }; }
  });
}

export async function createSmsProvider(input: SmsProviderInput, userId: number | null) {
  const adapter = SMS_PROVIDER_ADAPTERS[input.providerType];
  if (!adapter) return { ok: false, error: 'Unsupported SMS provider' } as const;
  const validation = await adapter.validate(input.config);
  if (!validation.ok) return { ok: false, error: validation.message || 'Provider configuration failed validation', validation } as const;
  await ensureCentralSmsSchema();
  const displayName = input.displayName?.trim() || adapter.displayName;
  try {
    const result = await query(`INSERT INTO sms_provider_configs (provider_type, display_name, encrypted_config, config_fingerprint, status, status_message, balance_amount, balance_currency, balance_units, balance_checked_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN NOW() ELSE NULL END, ?, ?)`, [input.providerType, displayName, encryptProviderConfig(input.config), fingerprintProviderConfig(input.config), validation.status, validation.message || null, validation.balance?.amount ?? null, validation.balance?.currency ?? null, validation.balance?.units ?? null, validation.balance?.ok ? 1 : 0, userId, userId]) as any;
    return { ok: true, id: Number(result.insertId), validation } as const;
  } catch (error: any) {
    return { ok: false, error: /Duplicate|uk_sms_provider_type/i.test(error?.message || '') ? 'This provider type is already configured' : 'Failed to save provider configuration' } as const;
  }
}

export async function updateSmsProvider(id: number, patch: Partial<SmsProviderInput>, userId: number | null) {
  const current = await loadRow(id);
  if (!current) return { ok: false, error: 'Provider not found' } as const;
  const providerType = patch.providerType || current.row.provider_type as SmsProviderType;
  const config = { ...current.config, ...(patch.config || {}) };
  const adapter = SMS_PROVIDER_ADAPTERS[providerType];
  if (!adapter) return { ok: false, error: 'Unsupported SMS provider' } as const;
  const validation = await adapter.validate(config);
  if (!validation.ok) return { ok: false, error: validation.message || 'Provider configuration failed validation', validation } as const;
  await query(`UPDATE sms_provider_configs SET provider_type = ?, display_name = ?, encrypted_config = ?, config_fingerprint = ?, status = ?, status_message = ?, balance_amount = ?, balance_currency = ?, balance_units = ?, balance_checked_at = CASE WHEN ? = 1 THEN NOW() ELSE balance_checked_at END, updated_by = ? WHERE id = ?`, [providerType, patch.displayName?.trim() || current.row.display_name, encryptProviderConfig(config), fingerprintProviderConfig(config), validation.status, validation.message || null, validation.balance?.amount ?? null, validation.balance?.currency ?? null, validation.balance?.units ?? null, validation.balance?.ok ? 1 : 0, userId, id]);
  return { ok: true, validation } as const;
}

export async function activateSmsProvider(id: number, userId: number | null) {
  const current = await loadRow(id);
  if (!current) return { ok: false, error: 'Provider not found' } as const;
  if (Number(current.row.enabled) !== 1) return { ok: false, error: 'Disabled providers cannot become active' } as const;
  const adapter = SMS_PROVIDER_ADAPTERS[current.row.provider_type as SmsProviderType];
  if (!current.row.last_success_at) return { ok: false, error: 'Send a successful controlled test before activating this provider' } as const;
  const validation = await adapter.validate(current.config);
  if (!validation.ok) return { ok: false, error: validation.message || 'Provider validation failed', validation } as const;
  await ensureCentralSmsSchema();
  await query(`UPDATE sms_provider_configs SET is_active = 0, updated_by = ? WHERE is_active = 1`, [userId]);
  await query(`UPDATE sms_provider_configs SET is_active = 1, status = ?, status_message = ?, updated_by = ? WHERE id = ?`, [validation.status, validation.message || null, userId, id]);
  if (await fallbackId() === id) await saveFallbackId(null);
  clearRouteCache();
  return { ok: true, validation } as const;
}

/** Choose who sends when the main provider refuses a message. Null = nobody. */
export async function setFallbackProvider(id: number | null) {
  if (id !== null) {
    const p = await loadRow(id);
    if (!p) return { ok: false, error: 'Provider not found' } as const;
    if (Number(p.row.is_active) === 1) return { ok: false, error: 'This is already the main provider' } as const;
    if (Number(p.row.enabled) !== 1) return { ok: false, error: 'Enable this provider first' } as const;
    if (!p.row.last_success_at) return { ok: false, error: 'Send a successful test SMS with this provider first' } as const;
  }
  await saveFallbackId(id);
  return (await fallbackId()) === id ? { ok: true } as const : { ok: false, error: 'Could not save. Try again.' } as const;
}

/** Ask the provider whether it accepts the saved login. Sends no message. */
export async function testSmsProvider(id: number) {
  const current = await loadRow(id);
  if (!current) return { ok: false, error: 'Provider not found' } as const;
  const v = await SMS_PROVIDER_ADAPTERS[current.row.provider_type as SmsProviderType].validate(current.config);
  await query(`UPDATE sms_provider_configs SET status = ?, status_message = ? WHERE id = ?`, [v.status, v.message?.slice(0, 500) ?? null, id]);
  if (v.balance?.ok) await query(`UPDATE sms_provider_configs SET balance_amount = ?, balance_currency = ?, balance_units = ?, balance_checked_at = NOW() WHERE id = ?`, [v.balance.amount, v.balance.currency, v.balance.units, id]);
  return { ok: v.ok, message: v.message ?? null, balance: v.balance?.ok ? v.balance : null, error: v.ok ? null : v.message ?? 'The provider did not accept the login' } as const;
}

export async function setSmsProviderEnabled(id: number, enabled: boolean, userId: number | null) {
  const current = await loadRow(id);
  if (!current) return { ok: false, error: 'Provider not found' } as const;
  if (!enabled && Number(current.row.is_active) === 1) return { ok: false, error: 'Deactivate the provider before disabling it' } as const;
  await query(`UPDATE sms_provider_configs SET enabled = ?, status = CASE WHEN ? = 1 THEN status ELSE 'disabled' END, updated_by = ? WHERE id = ?`, [enabled ? 1 : 0, enabled ? 1 : 0, userId, id]);
  return { ok: true } as const;
}

export async function deleteSmsProvider(id: number) {
  const current = await loadRow(id);
  if (!current) return { ok: false, error: 'Provider not found' } as const;
  if (Number(current.row.is_active) === 1) return { ok: false, error: 'The active provider cannot be deleted' } as const;
  await query(`DELETE FROM sms_provider_configs WHERE id = ?`, [id]);
  if (await fallbackId() === id) await saveFallbackId(null);
  return { ok: true } as const;
}

export async function getSmsProviderForTest(id: number) {
  const current = await loadRow(id);
  if (!current) return null;
  return { id, providerType: current.row.provider_type as SmsProviderType, config: current.config };
}

export async function refreshSmsProviderBalance(id: number) {
  const current = await loadRow(id);
  if (!current) return { ok: false, error: 'Provider not found' } as const;
  const adapter = SMS_PROVIDER_ADAPTERS[current.row.provider_type as SmsProviderType];
  const balance = await adapter.getBalance(current.config);
  await query(`UPDATE sms_provider_configs SET balance_amount = ?, balance_currency = ?, balance_units = ?, balance_checked_at = NOW(), status = CASE WHEN ? = 1 THEN status ELSE 'balance_unavailable' END, status_message = ? WHERE id = ?`, [balance.amount, balance.currency, balance.units, balance.ok ? 1 : 0, balance.ok ? null : balance.error || 'Balance unavailable', id]).catch(() => {});
  return { ok: balance.ok, balance, error: balance.error || null } as const;
}

export interface SendLogRow { id: number; at: string; provider: string; phone: string; result: 'accepted' | 'delivered' | 'not_delivered' | 'refused' | 'unclear'; cost: string | null; parts: number | null; batchOf: number | null; fallback: boolean; error: string | null; school: string | null }
/** The latest messages handed to any provider, with what was reported about them. Numbers are partly hidden. */
export async function sendLog(limit = 50): Promise<SendLogRow[]> {
  await ensureCentralSmsSchema();
  const rows = await query(`SELECT id, provider_type, success, provider_message_id, recipient_phone, error_message, metadata_json, created_at FROM sms_provider_operations WHERE operation = 'send' ORDER BY id DESC LIMIT ?`, [limit]) as any[];
  if (!rows.length) return [];
  const meta = (r: any) => { try { return (typeof r.metadata_json === 'string' ? JSON.parse(r.metadata_json) : r.metadata_json) ?? {}; } catch { return {}; } };
  const ids = [...new Set(rows.map((r) => r.provider_message_id).filter(Boolean))]; const schoolIds = [...new Set(rows.map((r) => Number(meta(r).schoolId)).filter(Boolean))];
  const list = (n: unknown[]) => n.map(() => '?').join(',');
  const [reports, schools] = await Promise.all([
    ids.length ? query(`SELECT provider_message_id, recipient_phone, metadata_json FROM sms_provider_operations WHERE operation = 'delivery_report' AND id > ? AND provider_message_id IN (${list(ids)}) ORDER BY id`, [rows[rows.length - 1].id, ...ids]) as Promise<any[]> : [],
    schoolIds.length ? query(`SELECT id, name FROM schools WHERE id IN (${list(schoolIds)})`, schoolIds) as Promise<any[]> : [],
  ]);
  const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '').slice(-9);
  // Many numbers can share one message id, so a report counts for a number only when it names that number.
  const reported = new Map(reports.map((d) => [`${d.provider_message_id}:${digits(d.recipient_phone)}`, meta(d).state as string]));
  const names = new Map(schools.map((s) => [Number(s.id), s.name as string]));
  return rows.map((r) => {
    const m = meta(r); const state = reported.get(`${r.provider_message_id}:${digits(r.recipient_phone)}`); const phone = String(r.recipient_phone ?? '');
    return {
      id: Number(r.id), at: r.created_at, provider: SMS_PROVIDER_ADAPTERS[r.provider_type as SmsProviderType]?.displayName ?? r.provider_type, phone: phone.length > 7 ? `${phone.slice(0, -6)}•••${phone.slice(-3)}` : phone,
      result: Number(r.success) !== 1 ? (m.maybeSent ? 'unclear' : 'refused') : state === 'delivered' ? 'delivered' : state === 'failed' ? 'not_delivered' : 'accepted',
      cost: m.cost ?? null, parts: m.parts ?? null, batchOf: m.batchOf ?? null, fallback: !!m.fallbackFor, error: r.error_message, school: names.get(Number(m.schoolId)) ?? null,
    };
  });
}
