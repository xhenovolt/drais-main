/**
 * One SMS that tells a school its subscription is active, after an operator started or renewed it.
 * (A school that pays online gets the receipt SMS of its payment instead, from src/lib/payments.)
 *
 * Sent at most once for each plan and end date: the row in `subscription_confirmations` is claimed before sending.
 * A failed message never touches the subscription. It is kept with its reason, and a person can try it again.
 */
import { query } from '@/lib/control/db';
import { controlAudit } from '@/lib/control/auth';
import { sendCentralSMS } from '@/lib/sms/central';
import { adminPhones, fit, switchOn } from './service';
import { dayOf, schoolState, today } from './rules';
import { ensureSubscriptionSchema } from './schema';

/** Keep in step with database/migrations/tidb/076_subscription_confirmations.sql (checked by a test). */
export const CONFIRMATION_TABLE = `CREATE TABLE IF NOT EXISTS subscription_confirmations (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  school_id BIGINT NOT NULL,
  plan_code VARCHAR(40) NOT NULL,
  end_date DATE NOT NULL,
  status VARCHAR(10) NOT NULL,
  attempts INT NOT NULL DEFAULT 1,
  sent_to VARCHAR(20) DEFAULT NULL,
  error VARCHAR(200) DEFAULT NULL,
  claimed_at DATETIME NOT NULL,
  sent_at DATETIME DEFAULT NULL,
  UNIQUE KEY uk_sc_once (school_id, plan_code, end_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;
let ready: Promise<void> | null = null;
const ensure = () => (ready ??= (async () => { await ensureSubscriptionSchema(); await query(CONFIRMATION_TABLE, []); })().catch((e) => { ready = null; throw e; }));

/** A plan without an end date. */
const NO_END = '9999-12-31';

export interface Confirmation {
  /** none: not sent. unknown: sending was interrupted, so it may have arrived. */
  state: 'none' | 'sending' | 'unknown' | 'sent' | 'failed';
  canSend: boolean; why: string | null; error: string | null; sentTo: string | null; at: string | null;
}

export const confirmationText = (school: string, plan: string | null, end: string | null) => fit(school, (name) =>
  `${name}: your DRAIS ${plan ? `${plan} ` : ''}subscription is active${end ? ` until ${end.split('-').reverse().join('/')}` : ''}. Thank you - DRAIS`);

async function look(schoolId: number) {
  await ensure();
  const s = (await query(
    `SELECT s.id, s.name, s.status, s.deleted_at, s.subscription_plan, s.subscription_status, s.subscription_end_date, s.trial_end_date, p.name AS plan_name
       FROM schools s LEFT JOIN subscription_plans p ON p.code = s.subscription_plan WHERE s.id = ? LIMIT 1`, [schoolId]) as any[])[0];
  if (!s) return null;
  const state = schoolState(s, today()); const end = dayOf(s.subscription_end_date); const plan = String(s.subscription_plan ?? '').slice(0, 40);
  const [row, period] = await Promise.all([
    query(`SELECT id, status, error, sent_to, sent_at, claimed_at, claimed_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 2 MINUTE) AS stale FROM subscription_confirmations WHERE school_id = ? AND plan_code = ? AND end_date = ?`, [schoolId, plan, end ?? NO_END]) as Promise<any[]>,
    query(`SELECT payment_id, plan_applied FROM subscription_periods WHERE school_id = ? AND (end_date = ? OR plan_applied = 0)`, [schoolId, end ?? NO_END]) as Promise<any[]>,
  ]);
  const why = s.deleted_at || (s.status && s.status !== 'active') ? 'The school is not active.'
    : state.trial || !plan ? 'The school has no subscription yet, only a trial.'
      : state.state !== 'active' ? 'The subscription is not active.'
        : period.some((p) => Number(p.payment_id) > 0) ? 'The school paid online and gets a receipt by SMS.' : null;
  // While a new plan waits for its first day, naming the old plan would be confusing.
  const planName = period.some((p) => !Number(p.plan_applied)) ? null : s.plan_name ?? null;
  return { name: String(s.name ?? ''), plan, planName, end, why, row: row[0] ?? null };
}

export async function confirmationOf(schoolId: number): Promise<Confirmation | null> {
  const l = await look(schoolId);
  if (!l) return null;
  const r = l.row; const state = !r ? 'none' : r.status === 'sending' && Number(r.stale) ? 'unknown' : r.status;
  return { state, canSend: !l.why && ['none', 'failed', 'unknown'].includes(state), why: l.why, error: r?.error ?? null, sentTo: r?.sent_to ?? null, at: r ? (r.sent_at ?? r.claimed_at) : null };
}

/** Send it, unless it was already sent. `byPerson` may also try a failed or interrupted one again. */
export async function sendConfirmation(schoolId: number, operatorId: number | null, ip: string | null, byPerson: boolean): Promise<{ ok: true } | { ok: false; reason: string }> {
  const l = await look(schoolId);
  if (!l) return { ok: false, reason: 'School not found' };
  if (l.why) return { ok: false, reason: l.why };
  const key = [schoolId, l.plan, l.end ?? NO_END];
  let claim: any = await query(`INSERT IGNORE INTO subscription_confirmations (school_id, plan_code, end_date, status, claimed_at) VALUES (?, ?, ?, 'sending', UTC_TIMESTAMP())`, key);
  if (!claim?.affectedRows && byPerson) {
    claim = await query(
      `UPDATE subscription_confirmations SET status = 'sending', attempts = attempts + 1, error = NULL, claimed_at = UTC_TIMESTAMP()
        WHERE school_id = ? AND plan_code = ? AND end_date = ? AND (status = 'failed' OR (status = 'sending' AND claimed_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 2 MINUTE)))`, key);
  }
  if (!claim?.affectedRows) return { ok: false, reason: 'This message was already sent for this subscription.' };
  let phone: string | null = null; let error: string | null = null;
  try {
    // One number only, so that a second try can never reach somebody who already has it.
    phone = (await adminPhones(schoolId))[0] ?? null;
    if (!phone) error = 'The school and its administrators have no usable phone number.';
    else { const r = await sendCentralSMS(phone, confirmationText(l.name, l.planName, l.end)); if (!r.success) error = String(r.error || 'The SMS was not accepted.'); }
  } catch (e: any) { console.error(`[subscriptions] confirmation for school ${schoolId}:`, e?.message); error = 'The SMS could not be sent.'; }
  await query(
    `UPDATE subscription_confirmations SET status = ?, sent_to = ?, error = ?, sent_at = IF(?, UTC_TIMESTAMP(), NULL) WHERE school_id = ? AND plan_code = ? AND end_date = ?`,
    [error ? 'failed' : 'sent', phone && `...${phone.slice(-3)}`, error?.slice(0, 200) ?? null, error ? 0 : 1, ...key]);
  await controlAudit(operatorId, error ? 'confirmation_sms_failed' : 'confirmation_sms_sent', `schools:${schoolId}`, { plan: l.plan, until: l.end, error }, ip);
  return error ? { ok: false, reason: error } : { ok: true };
}

/** After an operator started or renewed a subscription. Does nothing until the switch is on, and never throws. */
export async function confirmAfterChange(schoolId: number, operatorId: number | null, ip: string | null): Promise<void> {
  try { if (await switchOn('subscription_sms_confirmation')) await sendConfirmation(schoolId, operatorId, ip, false); }
  catch (e: any) { console.error(`[subscriptions] confirmation for school ${schoolId}:`, e?.message); }
}
