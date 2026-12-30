/**
 * The one way DRAIS takes mobile money and card payments. SMS purchases, subscriptions and machine fees all come through here.
 *
 *  - Nothing is delivered until an authenticated lookup with MarzPay says completed, live, UGX and the exact amount.
 *    A callback or a browser can only make us look.
 *  - Marking a payment successful, delivering it and logging it share one transaction under a row lock, so repeated
 *    callbacks, polls and rechecks deliver exactly once.
 *  - A start that got no answer stays open. It is found again by our reference instead of being called failed.
 */
import { randomUUID } from 'node:crypto';
import type { Connection } from 'mysql2/promise';
import { getConnection, query } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { sendCentralSMS } from '@/lib/sms/central';
import { judgePayment, maskPhone, normalizeUgPhone, MAX_TOPUP_UGX, MIN_TOPUP_UGX } from '@/lib/sms/topup-math';
import { cardsOn } from './cards';
import { collectByCard, collectMoney, findCollectionId, getCollection, marzConfigured, type MarzTransaction } from './marzpay';
import { PURPOSES } from './purposes';
import { canMove, CARD, CARD_PAGE_MINUTES, EXPIRE_AFTER_MINUTES, isOpen, MIN_SECONDS_BETWEEN_CHECKS, nextCheckMinutes, PROMPT_HOLD_MINUTES, receiptNumber, STOP_CHECKING_HOURS, ugNetwork, type PaymentStatus } from './rules';
import { ensurePaymentSchema } from './schema';

export type PaymentSource = 'start' | 'callback' | 'page' | 'schedule' | 'control';

export interface Payment {
  id: number; reference: string; receiptNo: string; schoolId: number; userId: number | null;
  purpose: string; description: string; item: Record<string, unknown>; amountUgx: number;
  phoneMasked: string | null; network: string | null; /** MarzPay's card page, while the payment can still be made there. */ payUrl: string | null; status: PaymentStatus; failureReason: string | null;
  providerUuid: string | null; providerStatus: string | null; createdAt: string; paidAt: string | null; ageMinutes: number;
}

const COLUMNS = `id, reference, school_id, user_id, purpose, description, item, amount_ugx, phone_masked, network, pay_url, status, failure_reason,
  provider_uuid, provider_status, created_at, paid_at, TIMESTAMPDIFF(MINUTE, created_at, NOW()) AS age_min`;

function toPayment(r: any): Payment {
  return {
    id: Number(r.id), reference: r.reference, receiptNo: receiptNumber(Number(r.id)), schoolId: Number(r.school_id), userId: r.user_id == null ? null : Number(r.user_id),
    purpose: r.purpose, description: r.description, item: (typeof r.item === 'string' ? JSON.parse(r.item) : r.item) ?? {}, amountUgx: Number(r.amount_ugx),
    phoneMasked: r.phone_masked, network: r.network, status: r.status,
    payUrl: r.pay_url && (r.status === 'initiated' || r.status === 'pending') && Number(r.age_min ?? 0) < CARD_PAGE_MINUTES ? r.pay_url : null, failureReason: r.failure_reason,
    providerUuid: r.provider_uuid, providerStatus: r.provider_status, createdAt: r.created_at, paidAt: r.paid_at, ageMinutes: Number(r.age_min ?? 0),
  };
}

/** One payment, by reference; with schoolId, only if it belongs to that school. */
export async function getPayment(reference: string, schoolId?: number): Promise<Payment | null> {
  await ensurePaymentSchema();
  const rows = await query(`SELECT ${COLUMNS} FROM online_payments WHERE reference = ?${schoolId == null ? '' : ' AND school_id = ?'} LIMIT 1`, schoolId == null ? [reference] : [reference, schoolId]);
  return rows[0] ? toPayment(rows[0]) : null;
}

export async function listPayments(schoolId: number, purpose?: string, limit = 20): Promise<Payment[]> {
  await ensurePaymentSchema();
  const rows = await query(
    `SELECT ${COLUMNS} FROM online_payments WHERE school_id = ?${purpose ? ' AND purpose = ?' : ''} ORDER BY id DESC LIMIT ?`,
    [schoolId, ...(purpose ? [purpose] : []), Math.min(Math.max(limit, 1), 100)],
  );
  return rows.map(toPayment);
}

const EVENT = `INSERT INTO online_payment_events (payment_id, from_status, to_status, source, detail) VALUES (?, ?, ?, ?, ?)`;

/* ── starting ─────────────────────────────────────────────────────────── */

export interface StartInput {
  schoolId: number; userId: number | null; purpose: string;
  amountUgx: number; phone: string; description: string;
  /** Snapshot of what is bought; `fulfil` works from this, never from today's prices. */
  item: Record<string, unknown>;
  /** The page's own id for this attempt: the same id twice returns the first attempt. */
  clientKey?: string | null;
  callbackUrl: string | null;
  /** Set to pay by card instead of mobile money: where the browser comes back to (the reference is added). */
  card?: string | null;
}
export type StartResult = { ok: true; payment: Payment } | { ok: false; status: number; error: string; reference?: string };

const WAITING = 'A payment is already waiting for approval. Approve it on the phone, or wait a few minutes and try again.';

export async function startPayment(i: StartInput): Promise<StartResult> {
  if (!PURPOSES[i.purpose]) throw new Error(`Unknown payment purpose: ${i.purpose}`);
  if (!marzConfigured()) return { ok: false, status: 503, error: 'Online payment is not set up yet. Please contact Xhenvolt.' };
  const card = i.card || null;
  if (card && !(await cardsOn())) return { ok: false, status: 400, error: 'Card payment is not available. Pay with mobile money.' };
  if (!Number.isInteger(i.amountUgx) || i.amountUgx < MIN_TOPUP_UGX || i.amountUgx > MAX_TOPUP_UGX) {
    return { ok: false, status: 400, error: `Online payments must be between UGX ${MIN_TOPUP_UGX.toLocaleString('en-US')} and UGX ${MAX_TOPUP_UGX.toLocaleString('en-US')}` };
  }
  const phone = card ? null : normalizeUgPhone(i.phone);
  const network = card ? CARD : ugNetwork(phone);
  if (!card && (!phone || !network)) return { ok: false, status: 400, error: 'Enter a valid MTN or Airtel number, for example 0772 123 456' };

  await ensurePaymentSchema();
  const clientKey = i.clientKey && /^[\w-]{8,64}$/.test(i.clientKey) ? `${i.schoolId}:${i.clientKey}`.slice(0, 80) : null;
  const promptKey = `${i.schoolId}:${i.purpose}`;
  const openKey = card ? `${promptKey}:${CARD}` : promptKey;
  const reference = randomUUID();

  await query(`UPDATE online_payments SET open_key = NULL WHERE open_key = ? AND created_at < DATE_SUB(NOW(), INTERVAL ? MINUTE)`, [promptKey, PROMPT_HOLD_MINUTES]);
  if (card) {
    const prompt = (await query(`SELECT reference FROM online_payments WHERE open_key = ? LIMIT 1`, [promptKey]))[0];
    if (prompt) return { ok: false, status: 409, reference: prompt.reference, error: WAITING };
    // An unfinished card page holds nobody up: the same purchase gets the same page back, another one replaces it.
    const last = (await query(`SELECT reference FROM online_payments WHERE open_key = ? LIMIT 1`, [openKey]))[0];
    const p = last ? await syncPayment(last.reference, 'page').catch(() => getPayment(last.reference)) : null;
    if (p && p.amountUgx === i.amountUgx && p.description === i.description.slice(0, 255) && (p.payUrl || p.status === 'successful')) return { ok: true, payment: p };
    if (last) await query(`UPDATE online_payments SET open_key = NULL WHERE reference = ?`, [last.reference]);
  }
  try {
    await query(
      `INSERT INTO online_payments (reference, client_key, open_key, school_id, user_id, purpose, description, item, amount_ugx, phone_masked, notify_phone, network, next_check_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 1 MINUTE))`,
      [reference, clientKey, openKey, i.schoolId, i.userId, i.purpose, i.description.slice(0, 255), JSON.stringify(i.item), i.amountUgx, phone ? maskPhone(phone) : null, phone, network],
    );
  } catch (e: any) {
    if (e?.code !== 'ER_DUP_ENTRY') throw e;
    // The unique keys, not a check beforehand, are what stop a double click from sending two prompts.
    if (!(await getPayment(reference))) {
      const same = clientKey ? (await query(`SELECT reference FROM online_payments WHERE client_key = ? LIMIT 1`, [clientKey]))[0] : null;
      const first = same ? await getPayment(same.reference) : null;
      if (first) return { ok: true, payment: first };
      const open = (await query(`SELECT reference FROM online_payments WHERE open_key = ? LIMIT 1`, [openKey]))[0];
      return { ok: false, status: 409, reference: open?.reference, error: WAITING };
    }
  }
  const id = (await getPayment(reference))!.id;
  await query(EVENT, [id, null, 'initiated', 'start', phone ? `UGX ${i.amountUgx} from ${maskPhone(phone)} (${network})` : `UGX ${i.amountUgx} by card`]);

  if (card) {
    const c = await collectByCard({ amountUgx: i.amountUgx, reference, description: i.description, returnUrl: `${card}${reference}` });
    if (c.tx?.uuid) await query(`UPDATE online_payments SET provider_uuid = COALESCE(provider_uuid, ?), provider_status = COALESCE(provider_status, ?) WHERE id = ?`, [c.tx.uuid, c.tx.status, id]);
    if (c.ok === false) {
      await move(id, 'failed', 'start', { reason: c.error });
      return { ok: false, status: 502, reference, error: c.error };
    }
    await query(`UPDATE online_payments SET pay_url = ? WHERE id = ?`, [c.payUrl, id]);
    await move(id, 'pending', 'start');
    return { ok: true, payment: (await getPayment(reference))! };
  }

  const r = await collectMoney({
    amountUgx: i.amountUgx, phone: phone!, reference, description: i.description, callbackUrl: i.callbackUrl,
    metadata: [{ payment_id: String(id) }, { school_id: String(i.schoolId) }],
  });
  if (r.outcome === 'refused') {
    const reason = r.error || 'Could not start the payment';
    await move(id, 'failed', 'start', { reason });
    return { ok: false, status: 502, reference, error: reason };
  }
  if (r.tx?.uuid) {
    await query(`UPDATE online_payments SET provider_uuid = COALESCE(provider_uuid, ?), provider_status = COALESCE(provider_status, ?) WHERE id = ?`, [r.tx.uuid, r.tx.status, id]);
  }
  await move(id, 'pending', 'start', { detail: r.outcome === 'unknown' ? `No clear answer from MarzPay: ${r.error ?? 'no id'}` : null });
  return { ok: true, payment: (await getPayment(reference))! };
}

/* ── changing status ──────────────────────────────────────────────────── */

/**
 * Move a payment under a row lock. Returns the payment if this call moved it, null if it was not allowed to.
 * Moving to `successful` also delivers what was bought; if that fails, everything is undone.
 */
async function move(id: number, to: PaymentStatus, source: PaymentSource, o: { reason?: string | null; detail?: string | null; tx?: MarzTransaction } = {}): Promise<Payment | null> {
  const conn: Connection = await getConnection();
  try {
    await conn.beginTransaction();
    const [rows]: any = await conn.query(`SELECT ${COLUMNS} FROM online_payments WHERE id = ? FOR UPDATE`, [id]);
    const p = rows?.[0] ? toPayment(rows[0]) : null;
    if (!p || !canMove(p.status, to)) { await conn.rollback(); return null; }
    if (to === 'successful') await PURPOSES[p.purpose].fulfil(conn, p);
    const sandbox = o.tx && [o.tx.status, o.tx.mode].some((v) => String(v).toLowerCase() === 'sandbox') ? 1 : 0;
    const done = to === 'successful' || to === 'failed' || to === 'review';
    await conn.query(
      `UPDATE online_payments SET status = ?, failure_reason = ?, provider_status = COALESCE(?, provider_status), is_sandbox = GREATEST(is_sandbox, ?),
              open_key = IF(?, NULL, open_key), next_check_at = IF(?, NULL, next_check_at), paid_at = IF(?, UTC_TIMESTAMP(), paid_at)
        WHERE id = ?`,
      [to, o.reason?.slice(0, 250) ?? null, o.tx?.status?.slice(0, 24) ?? null, sandbox, done || to === 'expired' ? 1 : 0, done ? 1 : 0, to === 'successful' ? 1 : 0, id],
    );
    await conn.query(EVENT, [id, p.status, to, source, (o.reason ?? o.detail ?? null)?.slice(0, 250) ?? null]);
    await conn.commit();
    return p;
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    throw e;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

/* ── finding out what really happened ─────────────────────────────────── */

/**
 * Bring one payment up to date with MarzPay. Safe to call any number of times, from anywhere.
 *  - uuidHint: a MarzPay id somebody gave us (callback, superadmin). It is used only if MarzPay itself says that
 *    transaction carries our reference, so another payment's id can never settle this one.
 *  - force: look again at one that was already called failed or needs review.
 */
export async function syncPayment(reference: string, source: PaymentSource, o: { uuidHint?: string | null; force?: boolean } = {}): Promise<Payment | null> {
  const p = await getPayment(reference);
  if (!p) return null;
  if (p.status === 'successful') { await sendReceipt(p.id); return p; }
  if (!isOpen(p.status) && !o.force) return p;

  if (source === 'page') {
    const turn: any = await query(`UPDATE online_payments SET updated_at = NOW() WHERE id = ? AND updated_at <= DATE_SUB(NOW(), INTERVAL ? SECOND)`, [p.id, MIN_SECONDS_BETWEEN_CHECKS]);
    if (!turn?.affectedRows) return p;
  }

  let uuid = p.providerUuid;
  if (!uuid) {
    const candidate = o.uuidHint || (p.ageMinutes >= 1 || o.force ? await findCollectionId(reference) : null);
    const seen = candidate ? await getCollection(candidate) : null;
    if (candidate && seen?.tx?.reference === reference) {
      uuid = candidate;
      await query(`UPDATE online_payments SET provider_uuid = ? WHERE id = ? AND provider_uuid IS NULL`, [uuid, p.id]);
    }
  }
  const got = uuid ? await getCollection(uuid) : null;
  const tx = got?.ok ? got.tx : null;
  if (tx) {
    const verdict = judgePayment({
      providerStatus: tx.status, mode: tx.mode, currency: tx.currency, amountRaw: tx.amountRaw, expectedUgx: p.amountUgx,
      allowSandbox: process.env.NODE_ENV !== 'production' && process.env.MARZPAY_ALLOW_SANDBOX === '1',
    });
    if (verdict.kind === 'pay') {
      const moved = await move(p.id, 'successful', source, { tx });
      if (moved) {
        await logAudit({ schoolId: p.schoolId, userId: p.userId, action: 'ONLINE_PAYMENT_SUCCESSFUL', entityType: 'online_payment', entityId: p.id, details: { purpose: p.purpose, amountUgx: p.amountUgx, item: p.item, reference } });
        await sendReceipt(p.id);
      }
      return getPayment(reference);
    }
    if (verdict.kind === 'fail') { await move(p.id, 'failed', source, { reason: verdict.reason, tx }); return getPayment(reference); }
    if (verdict.kind === 'review') { await move(p.id, 'review', source, { reason: verdict.reason, tx }); return getPayment(reference); }
  }
  if (p.ageMinutes >= EXPIRE_AFTER_MINUTES) await move(p.id, 'expired', source, { reason: p.network === CARD ? 'Not paid in time' : 'Not approved in time', tx: tx ?? undefined });
  return getPayment(reference);
}

/** Check every payment that is due. Overlapping runs do not repeat each other's work, and would be harmless if they did. */
export async function reconcilePayments(limit = 20): Promise<{ checked: number; successful: number; receipts: number }> {
  await ensurePaymentSchema();
  const due = await query(
    `SELECT id, reference, TIMESTAMPDIFF(MINUTE, created_at, NOW()) AS age_min FROM online_payments
      WHERE status IN ('initiated','pending','expired') AND next_check_at <= NOW() ORDER BY next_check_at LIMIT ?`, [limit],
  );
  // Full numbers are kept only as long as a receipt could still be sent to them.
  await query(`UPDATE online_payments SET notify_phone = NULL WHERE notify_phone IS NOT NULL AND created_at < DATE_SUB(NOW(), INTERVAL ? HOUR)`, [2 * STOP_CHECKING_HOURS]);
  let checked = 0; let successful = 0; let receipts = 0;
  for (const r of due) {
    const wait = nextCheckMinutes(Number(r.age_min));
    const claim: any = await query(
      `UPDATE online_payments SET next_check_at = IF(?, DATE_ADD(NOW(), INTERVAL ? MINUTE), NULL) WHERE id = ? AND next_check_at <= NOW()`,
      [wait == null ? 0 : 1, wait ?? 0, r.id],
    );
    if (!claim?.affectedRows) continue;
    checked++;
    // One payment that cannot be delivered must not hold up the others; it is tried again at its next check.
    await syncPayment(r.reference, 'schedule').then((p) => { if (p?.status === 'successful') successful++; })
      .catch((e) => console.error(`[payments] check failed for payment ${r.id}:`, e?.message));
  }
  const owed = await query(
    `SELECT id FROM online_payments WHERE status = 'successful' AND receipt_sent_at IS NULL AND notify_phone IS NOT NULL AND receipt_attempts < ? AND paid_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? HOUR) LIMIT ?`,
    [MAX_RECEIPT_ATTEMPTS, STOP_CHECKING_HOURS, limit],
  );
  for (const r of owed) if (await sendReceipt(Number(r.id))) receipts++;
  return { checked, successful, receipts };
}

const EVERY_MS = 60_000;
let lastRun = 0;
/** Called on ordinary traffic (machine heartbeats), because the hosting plan runs scheduled jobs only once a day. */
export async function reconcileOpportunistically(also?: () => Promise<void>): Promise<void> {
  if (Date.now() - lastRun < EVERY_MS) return;
  lastRun = Date.now();
  for (const job of [reconcilePayments, also]) await job?.().catch((e: any) => console.warn('[payments] reconcile failed:', e?.message));
}

/* ── receipt by SMS ───────────────────────────────────────────────────── */

const MAX_RECEIPT_ATTEMPTS = 3;

/** Text the payer once, from the platform account so it never uses the school's own SMS. Never throws. */
export async function sendReceipt(id: number): Promise<boolean> {
  try {
    const claim: any = await query(
      `UPDATE online_payments SET receipt_attempts = receipt_attempts + 1, receipt_claimed_at = UTC_TIMESTAMP()
        WHERE id = ? AND status = 'successful' AND notify_phone IS NOT NULL AND receipt_sent_at IS NULL AND receipt_attempts < ?
          AND (receipt_claimed_at IS NULL OR receipt_claimed_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 2 MINUTE))`,
      [id, MAX_RECEIPT_ATTEMPTS],
    );
    if (!claim?.affectedRows) return false;
    const row = (await query(`SELECT ${COLUMNS}, notify_phone, receipt_attempts FROM online_payments WHERE id = ?`, [id]))[0];
    const p = toPayment(row);
    const school = (await query(`SELECT name FROM schools WHERE id = ? LIMIT 1`, [p.schoolId]))[0];
    const res = await sendCentralSMS(String(row.notify_phone), await PURPOSES[p.purpose].receiptSms(p, String(school?.name ?? '')), undefined, undefined);
    // The full number is kept only until the receipt is sent or given up on.
    const finished = res.success || Number(row.receipt_attempts) >= MAX_RECEIPT_ATTEMPTS;
    await query(
      `UPDATE online_payments SET receipt_sent_at = IF(?, UTC_TIMESTAMP(), NULL), receipt_error = ?, notify_phone = IF(?, NULL, notify_phone) WHERE id = ?`,
      [res.success ? 1 : 0, res.success ? null : String(res.error || 'SMS not accepted').slice(0, 160), finished ? 1 : 0, id],
    );
    return !!res.success;
  } catch (e: any) {
    console.error('[payments] receipt failed:', e?.message);
    return false;
  }
}
