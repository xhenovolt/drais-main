/**
 * SMS top-ups: a school pays by mobile money (MarzPay); DRAIS adds the SMS to its allowance.
 *
 * New purchases go through the shared payment service (src/lib/payments). Everything below createTopup serves the
 * older sms_topups rows only: finishing the ones that were open at the change, and showing the history.
 *
 * Safety rules (each one is enforced here and tested):
 *  - Units and price are snapshotted when the purchase starts.
 *  - A payment is credited ONLY after an authenticated lookup with MarzPay says completed, live (not sandbox),
 *    UGX and the exact amount. A webhook body alone never credits anything.
 *  - Crediting happens once: status paid -> credited and the allowance increase share one transaction.
 *  - Adding SMS keeps the allowance's "since" baseline (updated_at) so earlier usage is not forgotten.
 */
import { getConnection, query } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getSmsPricing } from '@/lib/control/sms-economics';
import { getCollection } from '@/lib/payments/marzpay';
import { startPayment, syncPayment, listPayments, type StartResult } from '@/lib/payments/service';
import { isOpen, type PaymentStatus } from '@/lib/payments/rules';
import { sendCentralSMS } from '@/lib/sms/central';
import { getSmsPosition } from './usage';
import { buildTopupConfirmationSms, judgePayment, quoteTopup } from './topup-math';

export type TopupStatus = 'initiated' | 'processing' | 'paid' | 'credited' | 'failed' | 'expired' | 'review';
const FINAL: TopupStatus[] = ['credited', 'failed', 'review'];
const EXPIRE_AFTER_MIN = 30;

export async function getSchoolPrice(schoolId: number): Promise<{ priceUgx: number; topupEnabled: boolean; isOverride: boolean }> {
  const row = ((await query(`SELECT price_ugx, topup_enabled FROM sms_school_prices WHERE school_id = ? LIMIT 1`, [schoolId]).catch(() => [])) as any[])[0];
  const enabled = row ? Number(row.topup_enabled) === 1 : true;
  if (row && row.price_ugx != null && Number(row.price_ugx) > 0) return { priceUgx: Number(row.price_ugx), topupEnabled: enabled, isOverride: true };
  return { priceUgx: (await getSmsPricing()).retailPrice, topupEnabled: enabled, isOverride: false };
}

/** Start buying SMS. Everything about the money itself is in src/lib/payments/service.ts. */
export async function createTopup(p: {
  schoolId: number; userId: number | null; requestedUgx: number; phone: string; card?: string | null; clientKey?: string | null; callbackUrl: string | null;
}): Promise<StartResult> {
  const price = await getSchoolPrice(p.schoolId);
  if (!price.topupEnabled) return { ok: false, status: 400, error: 'Online SMS purchase is switched off for this school. Please contact Xhenvolt.' };
  const quote = quoteTopup(p.requestedUgx, price.priceUgx);
  if (quote.ok === false) return { ok: false, status: 400, error: quote.error };
  return startPayment({
    schoolId: p.schoolId, userId: p.userId, purpose: 'sms', amountUgx: quote.amountUgx, phone: p.phone, card: p.card,
    description: `DRAIS SMS top-up: ${quote.units.toLocaleString('en-US')} SMS`,
    item: { units: quote.units, priceUgx: quote.priceUgx }, clientKey: p.clientKey, callbackUrl: p.callbackUrl,
  });
}

/** Credit a confirmed payment. Returns true only for the call that actually added the SMS. */
export async function creditTopup(id: number): Promise<boolean> {
  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    const [rows]: any = await conn.query(`SELECT school_id, sms_units, amount_ugx FROM sms_topups WHERE id = ? AND status = 'paid' FOR UPDATE`, [id]);
    const row = rows?.[0];
    if (!row) { await conn.rollback(); return false; }
    const [upd]: any = await conn.query(`UPDATE sms_topups SET status = 'credited', credited_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'paid'`, [id]);
    if (!upd?.affectedRows) { await conn.rollback(); return false; }
    await conn.query(
      `INSERT INTO sms_allocations (school_id, quota_sms, note) VALUES (?, ?, 'Online top-up')
       ON DUPLICATE KEY UPDATE quota_sms = quota_sms + VALUES(quota_sms), updated_at = updated_at`,
      [row.school_id, row.sms_units],
    );
    await conn.commit();
    await logAudit({ schoolId: Number(row.school_id), userId: null, action: 'SMS_TOPUP_CREDITED', entityType: 'sms_topup', entityId: id, details: { sms: Number(row.sms_units), amountUgx: Number(row.amount_ugx) } }).catch(() => undefined);
    return true;
  } catch (e) {
    try { await conn.rollback(); } catch { /* ignore */ }
    throw e;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

const MAX_CONFIRM_ATTEMPTS = 3;

/**
 * Tell the payer their SMS were added. Sent from the platform SMS account, so it never uses up the school's own
 * SMS balance. At most once per purchase: a short database claim stops two requests sending together, the number is
 * cleared once the message is accepted (or after the last attempt), and it never throws into the payment flow.
 */
export async function sendTopupConfirmation(id: number): Promise<boolean> {
  try {
    const claim = (await query(
      `UPDATE sms_topups SET confirm_attempts = confirm_attempts + 1, confirm_claimed_at = UTC_TIMESTAMP()
        WHERE id = ? AND status = 'credited' AND notify_phone IS NOT NULL AND confirm_sent_at IS NULL AND confirm_attempts < ?
          AND (confirm_claimed_at IS NULL OR confirm_claimed_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 2 MINUTE))`,
      [id, MAX_CONFIRM_ATTEMPTS],
    )) as unknown as { affectedRows?: number };
    if (!claim?.affectedRows) return false;

    const row = ((await query(`SELECT school_id, amount_ugx, sms_units, notify_phone, confirm_attempts FROM sms_topups WHERE id = ? LIMIT 1`, [id])) as any[])[0];
    if (!row?.notify_phone) return false;
    const school = ((await query(`SELECT name FROM schools WHERE id = ? LIMIT 1`, [row.school_id]).catch(() => [])) as any[])[0];
    const position = await getSmsPosition(Number(row.school_id)).catch(() => null);
    const text = buildTopupConfirmationSms({
      school: String(school?.name ?? ''), amountUgx: Number(row.amount_ugx), units: Number(row.sms_units),
      remaining: position?.remaining ?? null, ref: id,
    });

    // No school credentials are passed on purpose: this is a platform message, not one of the school's own.
    const res = await sendCentralSMS(String(row.notify_phone), text, undefined, undefined);
    if (res.success) {
      await query(`UPDATE sms_topups SET confirm_sent_at = UTC_TIMESTAMP(), notify_phone = NULL, confirm_error = NULL WHERE id = ?`, [id]);
      return true;
    }
    const last = Number(row.confirm_attempts) >= MAX_CONFIRM_ATTEMPTS;
    await query(`UPDATE sms_topups SET confirm_error = ?, notify_phone = IF(?, NULL, notify_phone) WHERE id = ?`, [String(res.error || 'SMS not accepted').slice(0, 160), last ? 1 : 0, id]);
    return false;
  } catch (e: any) {
    console.error('[sms-topup] confirmation failed:', e?.message);
    return false;
  }
}

/**
 * Bring one purchase up to date with MarzPay and credit it if (and only if) it is truly paid.
 * Safe to call any number of times, from the webhook, the status poll and the operator's recheck button.
 */
export async function syncTopup(id: number, opts: { force?: boolean } = {}): Promise<{ status: TopupStatus; credited: boolean; failureReason: string | null }> {
  const row = ((await query(
    `SELECT id, status, provider_uuid, amount_ugx, sms_units, created_at, failure_reason FROM sms_topups WHERE id = ? LIMIT 1`, [id],
  )) as any[])[0];
  if (!row) return { status: 'failed', credited: false, failureReason: 'Not found' };
  let status = row.status as TopupStatus;
  if (status === 'paid') {                       // a previous credit attempt did not finish: finish it
    const credited = await creditTopup(id);
    if (credited) await sendTopupConfirmation(id);
    return { status: credited ? 'credited' : 'paid', credited, failureReason: null };
  }
  // Final states are left alone; a failed/review purchase is re-checked only when an operator forces it.
  if (status === 'credited') {
    await sendTopupConfirmation(id);             // no-op unless a confirmation is still owed (e.g. the provider was down)
    return { status, credited: false, failureReason: row.failure_reason };
  }
  if (FINAL.includes(status) && !(opts.force && (status === 'failed' || status === 'review') && row.provider_uuid)) {
    return { status, credited: false, failureReason: row.failure_reason };
  }

  if (!row.provider_uuid) {
    const ageMin = (Date.now() - new Date(row.created_at).getTime()) / 60_000;
    if (ageMin > 2) await query(`UPDATE sms_topups SET status = 'failed', failure_reason = 'The payment was never started' WHERE id = ? AND status = 'initiated'`, [id]);
    return { status: ageMin > 2 ? 'failed' : status, credited: false, failureReason: null };
  }

  const got = await getCollection(String(row.provider_uuid));
  if (!got.ok || !got.tx) return { status, credited: false, failureReason: null };   // provider unreachable: try again later

  const allowSandbox = process.env.NODE_ENV !== 'production' && process.env.MARZPAY_ALLOW_SANDBOX === '1';
  const verdict = judgePayment({
    providerStatus: got.tx.status, mode: got.tx.mode, currency: got.tx.currency, amountRaw: got.tx.amountRaw,
    expectedUgx: Number(row.amount_ugx), allowSandbox,
  });
  const sandbox = String(got.tx.status).toLowerCase() === 'sandbox' || String(got.tx.mode).toLowerCase() === 'sandbox' ? 1 : 0;

  if (verdict.kind === 'pay') {
    const moved = (await query(
      `UPDATE sms_topups SET status = 'paid', paid_at = UTC_TIMESTAMP(), provider_status = ?, provider_network = ?
        WHERE id = ? AND status IN ('initiated','processing','expired','failed','review')`,
      [got.tx.status, got.tx.provider, id],
    )) as unknown as { affectedRows?: number };
    void moved;
    const credited = await creditTopup(id);
    if (credited) await sendTopupConfirmation(id);
    return { status: credited ? 'credited' : 'paid', credited, failureReason: null };
  }
  if (verdict.kind === 'fail') {
    await query(`UPDATE sms_topups SET status = 'failed', provider_status = ?, is_sandbox = ?, failure_reason = ? WHERE id = ? AND status IN ('initiated','processing','expired')`,
      [got.tx.status, sandbox, verdict.reason.slice(0, 250), id]);
    return { status: 'failed', credited: false, failureReason: verdict.reason };
  }
  if (verdict.kind === 'review') {
    await query(`UPDATE sms_topups SET status = 'review', provider_status = ?, failure_reason = ? WHERE id = ? AND status IN ('initiated','processing','expired')`,
      [got.tx.status, verdict.reason.slice(0, 250), id]);
    return { status: 'review', credited: false, failureReason: verdict.reason };
  }
  // still waiting
  const ageMin = (Date.now() - new Date(row.created_at).getTime()) / 60_000;
  if (ageMin > EXPIRE_AFTER_MIN) {
    await query(`UPDATE sms_topups SET status = 'expired', provider_status = ?, failure_reason = 'Not approved in time' WHERE id = ? AND status IN ('initiated','processing')`, [got.tx.status, id]);
    return { status: 'expired', credited: false, failureReason: 'Not approved in time' };
  }
  await query(`UPDATE sms_topups SET provider_status = ? WHERE id = ? AND status IN ('initiated','processing')`, [got.tx.status, id]);
  return { status: 'processing', credited: false, failureReason: null };
}

/** Old status names in the words of the shared payment service. */
export const asPaymentStatus = (s: TopupStatus): PaymentStatus =>
  s === 'credited' ? 'successful' : s === 'processing' || s === 'paid' ? 'pending' : s;

export interface TopupView {
  /** The payment reference; null for a purchase made before the shared payment service. */
  reference: string | null; key: string; amountUgx: number; sms: number; status: PaymentStatus;
  phone: string | null; reason: string | null; createdAt: string; creditedAt: string | null;
}

/** A school's SMS purchases, newest first, old and new together. Open ones are first brought up to date with MarzPay. */
export async function listTopups(schoolId: number, limit = 20): Promise<TopupView[]> {
  const oldRows = async () => (await query(
    `SELECT id, amount_ugx, sms_units, phone_masked, status, failure_reason, created_at, credited_at
       FROM sms_topups WHERE school_id = ? ORDER BY id DESC LIMIT ?`, [schoolId, limit],
  ).catch(() => [])) as any[];
  const openOld = (await oldRows()).filter((t) => ['initiated', 'processing', 'paid', 'expired'].includes(t.status)).slice(0, 5);
  const openNew = (await listPayments(schoolId, 'sms', limit)).filter((p) => isOpen(p.status)).slice(0, 5);
  await Promise.all([...openOld.map((t) => syncTopup(Number(t.id))), ...openNew.map((p) => syncPayment(p.reference, 'page'))].map((x) => x.catch((e) => console.error('[sms-topup] check failed:', e?.message))));

  const [older, newer] = await Promise.all([oldRows(), listPayments(schoolId, 'sms', limit)]);
  return [
    ...newer.map((p): TopupView => ({ reference: p.reference, key: p.reference, amountUgx: p.amountUgx, sms: Number(p.item.units ?? 0), status: p.status, phone: p.phoneMasked, reason: p.failureReason, createdAt: p.createdAt, creditedAt: p.paidAt })),
    ...older.map((t): TopupView => ({ reference: null, key: `old-${t.id}`, amountUgx: Number(t.amount_ugx), sms: Number(t.sms_units), status: asPaymentStatus(t.status), phone: t.phone_masked, reason: t.failure_reason, createdAt: t.created_at, creditedAt: t.credited_at })),
  ].slice(0, limit);
}

/** Old purchases that were still open at the change and that nobody is looking at. */
export async function finishOldTopups(): Promise<number> {
  const rows = (await query(
    `SELECT id FROM sms_topups WHERE status IN ('initiated','processing','paid','expired') AND created_at > DATE_SUB(NOW(), INTERVAL 7 DAY) LIMIT 50`, [],
  ).catch(() => [])) as any[];
  let credited = 0;
  for (const r of rows) if ((await syncTopup(Number(r.id)).catch(() => null))?.credited) credited++;
  return credited;
}
