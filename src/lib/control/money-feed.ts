/**
 * Every shilling that moved through DRAIS, for the company's books in Jeton. Read-only.
 *
 * One item per movement, each with a key that never changes, so the reader can book it once:
 *   op:<reference>  a school paid online (online_payments)        st:<reference>  the same, before the shared payment service (sms_topups)
 *   pp:<id>         an operator recorded a payment (platform_payments)
 *   ww:<reference>  money left the MarzPay account (wallet_withdrawals)
 * An online subscription payment is also written to platform_payments; that copy is left out here.
 * Only finished, real movements are listed. Days are Kampala days (the database keeps UTC).
 */
import { query } from '@/lib/control/db';
import { ensureBillingSchema } from '@/lib/control/billing';
import { getSetting } from '@/lib/control/platform-settings';
import { getBalance, listMarzTransactions, marzConfigured } from '@/lib/payments/marzpay';
import { ensurePaymentSchema } from '@/lib/payments/schema';
import { ensureWalletSchema } from '@/lib/wallet/schema';

export const PAGE = 1000;
const SOURCES = ['op', 'st', 'pp', 'ww'] as const;
type Source = (typeof SOURCES)[number];
export type Cursor = Record<Source, number>;

/** "op:12,st:0,pp:4,ww:9". Null when it is not one of ours. */
export function readCursor(text: string | null): Cursor | null {
  const c: Cursor = { op: 0, st: 0, pp: 0, ww: 0 };
  for (const part of text ? text.split(',') : []) {
    const m = /^(op|st|pp|ww):(\d{1,15})$/.exec(part);
    if (!m) return null;
    c[m[1] as Source] = Number(m[2]);
  }
  return c;
}
export const writeCursor = (c: Cursor) => SOURCES.map((s) => `${s}:${c[s]}`).join(',');

/** How much of a payment is the one-time installation. A part payment carries its share of it. */
export const installationShare = (paid: number, installation: number, whole: number) =>
  (installation > 0 && whole > 0 ? Math.min(paid, Math.round((paid * installation) / whole)) : 0);

const day = (column: string) => `DATE_FORMAT(CONVERT_TZ(${column}, '+00:00', '+03:00'), '%Y-%m-%d')`;
const date = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%d')`;
/** The start of a Kampala day, in UTC. */
const since = `CONVERT_TZ(?, '+03:00', '+00:00')`;
const num = (v: unknown) => (v == null ? null : Number(v));
/** A table that only older or newer databases have. */
const optional = async (sql: string, params: unknown[]) => {
  try { return (await query(sql, params as any[])) as any[]; } catch (e: any) { if (e?.code === 'ER_NO_SUCH_TABLE') return []; throw e; }
};

const toPayment = (r: any) => {
  const amount = Number(r.amount);
  return {
    schoolId: Number(r.school_id), school: r.school as string | null, amount, currency: r.currency ?? 'UGX',
    installation: r.purpose === 'subscription' ? installationShare(amount, Number(r.installation ?? 0), Number(r.whole ?? 0)) : 0,
    from: r.period_start ?? null, to: r.period_end ?? null,
  };
};

export async function moneyFeed(from: string, after: Cursor) {
  await Promise.all([ensurePaymentSchema(), ensureWalletSchema(), ensureBillingSchema()]);
  const start = `${from} 00:00:00`; const take = `LIMIT ${PAGE}`;
  const invoice = `COALESCE(i.installation_amount, 0) AS installation, i.amount AS whole, ${date('i.period_start')} AS period_start, ${date('i.period_end')} AS period_end`;
  const [op, st, pp, ww] = await Promise.all([
    query(
      `SELECT p.id, p.reference, p.provider_uuid, p.purpose, p.description, p.school_id, s.name AS school, p.amount_ugx AS amount, ${day('p.paid_at')} AS day, ${invoice}
         FROM online_payments p LEFT JOIN schools s ON s.id = p.school_id
         LEFT JOIN platform_payments b ON p.purpose = 'subscription' AND b.provider_ref = p.reference LEFT JOIN platform_invoices i ON i.id = b.invoice_id
        WHERE p.status = 'successful' AND p.is_sandbox = 0 AND p.paid_at >= ${since} AND p.id > ? ORDER BY p.id ${take}`, [start, after.op]),
    optional(
      `SELECT t.id, t.reference, t.provider_uuid, t.sms_units, t.school_id, s.name AS school, t.amount_ugx AS amount, ${day('COALESCE(t.paid_at, t.credited_at)')} AS day
         FROM sms_topups t LEFT JOIN schools s ON s.id = t.school_id
        WHERE t.status IN ('paid', 'credited') AND t.is_sandbox = 0 AND COALESCE(t.paid_at, t.credited_at) >= ${since} AND t.id > ? ORDER BY t.id ${take}`, [start, after.st]),
    query(
      `SELECT b.id, b.method, b.reference, b.note, b.school_id, s.name AS school, b.amount, b.currency, i.plan_code, ${day('b.received_at')} AS day, ${invoice}
         FROM platform_payments b LEFT JOIN schools s ON s.id = b.school_id LEFT JOIN platform_invoices i ON i.id = b.invoice_id
         LEFT JOIN online_payments p ON p.reference = b.provider_ref
        WHERE p.id IS NULL AND b.amount > 0 AND b.received_at >= ${since} AND b.id > ? ORDER BY b.id ${take}`, [start, after.pp]),
    query(
      `SELECT w.id, w.reference, w.provider_uuid, w.kind, w.service, w.item_name, w.payee_id, w.payee_name, w.phone, w.bank_name, w.account_number, w.amount_ugx, w.charge_ugx, w.note, u.name AS by_name, ${day('w.created_at')} AS day
         FROM wallet_withdrawals w LEFT JOIN control_users u ON u.id = w.user_id
        WHERE w.status = 'completed' AND w.created_at >= ${since} AND w.id > ? ORDER BY w.id ${take}`, [start, after.ww]),
  ]) as any[][];

  const items = [
    ...op.map((r) => ({ key: `op:${r.reference}`, kind: 'online', purpose: r.purpose, day: r.day, uuid: r.provider_uuid, text: r.description, ...toPayment(r) })),
    ...st.map((r) => ({ key: `st:${r.reference}`, kind: 'online', purpose: 'sms', day: r.day, uuid: r.provider_uuid, text: `DRAIS SMS top-up: ${Number(r.sms_units).toLocaleString('en-US')} SMS`, ...toPayment(r) })),
    ...pp.map((r) => ({
      key: `pp:${r.id}`, kind: 'recorded', purpose: 'subscription', day: r.day, uuid: null, method: String(r.method ?? '').trim().toLowerCase() || 'not said',
      text: `DRAIS ${r.plan_code ?? 'subscription'}${r.reference ? `, ${r.reference}` : ''}`, ...toPayment({ ...r, purpose: 'subscription' }),
    })),
    ...ww.map((r) => ({
      key: `ww:${r.reference}`, kind: 'out', purpose: r.kind, day: r.day, uuid: r.provider_uuid, amount: Number(r.amount_ugx), currency: 'UGX', charge: num(r.charge_ugx),
      // Where it went. Only the last digits leave DRAIS: enough to tell two accounts apart.
      payeeId: num(r.payee_id), payee: r.payee_name, place: r.bank_name ? `${r.bank_name} ...${String(r.account_number ?? '').slice(-4)}` : r.phone ? `...${String(r.phone).slice(-4)}` : null,
      service: r.service, text: r.item_name ?? r.note ?? null, by: r.by_name,
    })),
  ];
  const last = (rows: any[], was: number) => (rows.length ? Number(rows[rows.length - 1].id) : was);
  const full = [op, st, pp, ww].some((rows) => rows.length === PAGE);
  return { items, next: full ? writeCursor({ op: last(op, after.op), st: last(st, after.st), pp: last(pp, after.pp), ww: last(ww, after.ww) }) : null };
}

/** SMS sent per month, and what one costs us. The cost is null until somebody has entered it: a guess must not reach the books. */
export async function smsUsed(from: string) {
  const [rows, set] = await Promise.all([
    optional(`SELECT DATE_FORMAT(CONVERT_TZ(created_at, '+00:00', '+03:00'), '%Y-%m') AS month, COALESCE(SUM(segments), 0) AS units
      FROM sms_usage_events WHERE success = 1 AND created_at >= ${since} GROUP BY 1 ORDER BY 1`, [`${from} 00:00:00`]),
    getSetting('sms_internal_cost_ugx'),
  ]);
  const cost = Number(set ?? process.env.SMS_UNIT_COST_UGX);
  return { months: rows.map((r) => ({ month: r.month as string, units: Number(r.units) })), costUgx: cost > 0 ? cost : null };
}

/** What MarzPay holds now, its fee on each recent payment, and the movements that are not finished. */
export async function moneyNow() {
  const [open] = (await query(
    `SELECT (SELECT COUNT(*) FROM online_payments WHERE status = 'review' AND is_sandbox = 0) AS payments_review,
            (SELECT COUNT(*) FROM wallet_withdrawals WHERE status IN ('initiated', 'pending', 'review')) AS going_out,
            (SELECT COALESCE(SUM(amount_ugx + COALESCE(charge_ugx, 0)), 0) FROM wallet_withdrawals WHERE status IN ('initiated', 'pending', 'review')) AS going_out_ugx`)) as any[];
  const [balance, recent] = marzConfigured() ? await Promise.all([getBalance(), listMarzTransactions(100)]) : [null, null];
  // The balance itself needs this server's address on MarzPay's list; the one that comes with the transactions does not.
  const held = balance?.ok === true ? balance.balance.totalUgx ?? balance.balance.availableUgx : recent?.ok === true ? recent.balanceUgx : null;
  return {
    review: Number(open.payments_review), goingOut: Number(open.going_out), goingOutUgx: Number(open.going_out_ugx),
    balanceUgx: held, balanceError: held != null ? null : balance === null ? 'MarzPay is not set up in DRAIS' : balance.ok === false ? balance.error : null,
    charges: recent?.ok === true ? recent.rows.filter((t) => t.chargeUgx != null).map((t) => ({ uuid: t.uuid, reference: t.reference, charge: t.chargeUgx })) : [],
  };
}
