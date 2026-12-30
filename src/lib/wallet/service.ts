/**
 * Taking money out of the MarzPay account: withdrawals here, bills and airtime in purchases.ts. Both share this
 * ledger, its lock, the limits and the follow-up.
 *
 *  - Decisions are made one at a time: a lock is held while the balance is read fresh from MarzPay, the person's limits
 *    and what they already took are counted, and the withdrawal is written down. Two requests can never use the same money.
 *  - The withdrawal is recorded BEFORE MarzPay is asked to send it. If the answer is lost it stays open, keeps counting
 *    toward the limits, and is looked up later. It is never sent a second time.
 *  - Money goes only to phone numbers and bank accounts a super admin approved. Nobody changes their own limits.
 *  - Every attempt is kept, refused ones too, and the audit entry is written in the same transaction.
 */
import { randomUUID } from 'node:crypto';
import type { Connection } from 'mysql2/promise';
import { getConnection, query } from '@/lib/control/db';
import { controlAudit, reauthenticate, type ControlUser } from '@/lib/control/auth';
import { controlCan } from '@/lib/control/permissions';
import { checkBankAccount, checkPhone, findBankTransferId, findPayoutId, getBalance, getBankTransfer, getPayout, getPurchase, payoutCharge, sendMoney, sendToBank, type MarzPayout, type MarzPurchase } from '@/lib/payments/marzpay';
import { MIN_SECONDS_BETWEEN_CHECKS, nextCheckMinutes, ugNetwork } from '@/lib/payments/rules';
import { normalizeUgPhone } from '@/lib/sms/topup-math';
import {
  bankFeeUgx, canMoveWithdrawal, cleanAccountNumber, countsTowardLimits, effectiveLimit, isPurchase, isReserved, judgePayout, judgePurchase, sameOwner, kampalaPeriods, limitReason, payBalance, refuseSalary, refuseWithdrawal, validateLimits,
  phoneFeeUgx, MIN_BANK_UGX, MIN_WITHDRAWAL_UGX, type EffectiveLimit, type Limits, type Service, type SpendKind, type WithdrawalStatus,
} from './rules';
import { ensureWalletSchema } from './schema';

const isSuper = (u: { role: string }) => u.role === 'XHENVOLT_SUPER_ADMIN';
const REVIEW_AFTER_MINUTES = 30;

export interface Withdrawal {
  id: number; reference: string; userId: number; userName: string | null; payeeName: string | null; phone: string | null; bankName: string | null; accountNumber: string | null;
  amountUgx: number; chargeUgx: number | null; balanceUgx: number | null; limitUgx: number | null; status: WithdrawalStatus; reason: string | null;
  providerUuid: string | null; createdAt: string; ageMinutes: number;
  /** For a bill, airtime or data. `phone` is then the number bought for, or the contact number of a bill. */
  kind: SpendKind; service: Service | null; meterNumber: string | null; area: string | null; itemName: string | null; token: string | null; note: string | null;
}
const COLUMNS = `w.id, w.reference, w.user_id, w.payee_name, w.phone, w.bank_name, w.account_number, w.amount_ugx, w.charge_ugx, w.balance_ugx, w.limit_ugx, w.status, w.reason, w.provider_uuid, w.created_at,
  w.kind, w.service, w.meter_number, w.area, w.item_name, w.token, w.note,
  TIMESTAMPDIFF(MINUTE, w.created_at, NOW()) AS age_min`;
const num = (v: unknown): number | null => (v == null ? null : Number(v));
const toWithdrawal = (r: any): Withdrawal => ({
  id: Number(r.id), reference: r.reference, userId: Number(r.user_id), userName: r.user_name ?? null, payeeName: r.payee_name, phone: r.phone, bankName: r.bank_name, accountNumber: r.account_number,
  amountUgx: Number(r.amount_ugx), chargeUgx: num(r.charge_ugx), balanceUgx: num(r.balance_ugx), limitUgx: num(r.limit_ugx), status: r.status, reason: r.reason,
  providerUuid: r.provider_uuid, createdAt: r.created_at, ageMinutes: Number(r.age_min ?? 0),
  kind: r.kind, service: r.service, meterNumber: r.meter_number, area: r.area, itemName: r.item_name, token: r.token, note: r.note,
});

export async function getWithdrawal(reference: string): Promise<Withdrawal | null> {
  const r = (await query(`SELECT ${COLUMNS}, u.name AS user_name FROM wallet_withdrawals w LEFT JOIN control_users u ON u.id = w.user_id WHERE w.reference = ? LIMIT 1`, [reference]) as any[])[0];
  return r ? toWithdrawal(r) : null;
}

export async function listWithdrawals(what: 'withdrawals' | 'purchases' = 'withdrawals', limit = 50): Promise<Withdrawal[]> {
  await ensureWalletSchema();
  return (await query(`SELECT ${COLUMNS}, u.name AS user_name FROM wallet_withdrawals w LEFT JOIN control_users u ON u.id = w.user_id WHERE w.kind ${what === 'withdrawals' ? '' : 'NOT '}IN ('withdrawal','salary') ORDER BY w.id DESC LIMIT ?`, [limit]) as any[]).map(toWithdrawal);
}

/** Money a person was paid: what they took out themselves, and what was sent to an account of theirs. */
export async function listWithdrawalsTo(userId: number, limit = 50): Promise<Withdrawal[]> {
  return (await query(`SELECT ${COLUMNS}, u.name AS user_name FROM wallet_withdrawals w LEFT JOIN control_users u ON u.id = w.user_id LEFT JOIN wallet_payees p ON p.id = w.payee_id
    WHERE (w.kind = 'salary' AND w.user_id = ?) OR (w.kind = 'withdrawal' AND w.status <> 'rejected' AND p.owner_user_id = ?) ORDER BY w.id DESC LIMIT ?`, [userId, userId, limit]) as any[]).map(toWithdrawal);
}

/* ── one transaction, holding the lock ────────────────────────────────── */

export async function locked<T>(work: (conn: Connection) => Promise<T>): Promise<T> {
  await ensureWalletSchema();
  const conn = await getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(`SELECT id FROM wallet_lock WHERE id = 1 FOR UPDATE`);
    const out = await work(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    throw e;
  } finally {
    await conn.end().catch(() => undefined);
  }
}

/** Unlike controlAudit this one must succeed: no record, no change. */
export const audit = (conn: Connection, userId: number | null, action: string, resource: string, metadata: Record<string, unknown>, ip: string | null) =>
  conn.query(`INSERT INTO control_audit_logs (user_id, action, resource, metadata, ip) VALUES (?, ?, ?, ?, ?)`, [userId, action, resource, JSON.stringify(metadata), ip]);

/* ── what a person may take right now ─────────────────────────────────── */

const toLimits = (r: any): Limits | null => (r ? { maxUgx: Number(r.max_ugx), maxPercent: Number(r.max_percent), dailyUgx: Number(r.daily_ugx), monthlyUgx: Number(r.monthly_ugx) } : null);

export interface Position { limits: Limits | null; usedTodayUgx: number; usedMonthUgx: number; reservedUgx: number; effective: EffectiveLimit }

/** With `conn` (holding the lock) the rows are read FOR UPDATE, which always sees the latest saved data. */
export async function position(user: { id: number; role: string }, availableUgx: number, conn?: Connection): Promise<Position> {
  const run = async (sql: string, p: unknown[]) => (conn ? ((await conn.query(`${sql} FOR UPDATE`, p)) as any)[0] : await query(sql, p)) as any[];
  const { dayStart, monthStart } = kampalaPeriods(Date.now());
  const limits = toLimits((await run(`SELECT max_ugx, max_percent, daily_ugx, monthly_ugx FROM wallet_limits WHERE user_id = ?`, [user.id]))[0]);
  const month = await run(`SELECT amount_ugx, status, created_at >= FROM_UNIXTIME(?) AS today FROM wallet_withdrawals WHERE user_id = ? AND kind <> 'salary' AND created_at >= FROM_UNIXTIME(?)`, [dayStart, user.id, monthStart]);
  const open = await run(`SELECT amount_ugx, charge_ugx, status FROM wallet_withdrawals WHERE status IN ('initiated','pending','review')`, []);
  const counted = month.filter((r) => countsTowardLimits(r.status));
  const sum = (rows: any[]) => rows.reduce((n, r) => n + Number(r.amount_ugx), 0);
  const usedMonthUgx = sum(counted);
  const usedTodayUgx = sum(counted.filter((r) => Number(r.today) === 1));
  // MarzPay may already have taken an open withdrawal off the balance. Counting it again is the safe side.
  const reservedUgx = open.filter((r) => isReserved(r.status)).reduce((n, r) => n + Number(r.amount_ugx) + Number(r.charge_ugx ?? 0), 0);
  return { limits, usedTodayUgx, usedMonthUgx, reservedUgx, effective: effectiveLimit({ availableUgx, reservedUgx, limits, unlimitedWithoutLimits: isSuper(user), usedTodayUgx, usedMonthUgx }) };
}

export async function myPosition(user: ControlUser, availableUgx: number): Promise<Position> {
  await ensureWalletSchema();
  return position(user, availableUgx);
}

/* ── withdrawing ──────────────────────────────────────────────────────── */

export interface WithdrawInput {
  /** An approved number or account. */
  payeeId: number | null;
  /** Or, for a super admin, any number. `name` is the registered name that was shown, or typed when it could not be checked. */
  custom?: { phone: string; name: string } | null;
  /** `salary`: the person takes out their own pay, to an account of their own. */
  kind?: 'withdrawal' | 'salary';
  /** Set when paying somebody: the account must be theirs. */
  forUserId?: number; note?: string | null;
  amountUgx: number; password: string; code: string; clientKey: string | null; ip: string | null; callbackUrl: string | null;
}
export type WithdrawResult = { ok: true; withdrawal: Withdrawal } | { ok: false; status: number; error: string };

const OWNER_CHANGED = (now: string, approved: string) => `The bank now says this account belongs to ${now}, but it was approved as ${approved}. Nothing was sent. A super admin must check the account and approve it again.`;

/** Asks the bank who owns an approved account now, so it can be shown before anyone confirms a withdrawal. */
export async function payeeOwner(id: number): Promise<{ ok: true; accountName: string } | { ok: false; status: number; error: string }> {
  await ensureWalletSchema();
  const p = (await query(`SELECT name, bank_name, account_number FROM wallet_payees WHERE id = ? AND is_active = 1 AND account_number IS NOT NULL LIMIT 1`, [id]) as any[])[0];
  if (!p) return no(404, 'Choose an approved bank account');
  const owner = await checkBankAccount(p.bank_name, p.account_number);
  if (owner.ok === false) return no(502, owner.error);
  return sameOwner(owner.accountName, p.name) ? owner : no(409, OWNER_CHANGED(owner.accountName, p.name));
}

const NAME_KEPT_HOURS = 24;
type PhoneOwner = { result: 'found'; name: string } | { result: 'unknown' | 'unavailable'; error: string };
/** Whose number this is. An answer is kept for a day, because MarzPay charges for each question. */
export async function phoneOwner(phone: string): Promise<PhoneOwner> {
  await ensureWalletSchema();
  const kept = (await query(`SELECT name FROM wallet_phone_names WHERE phone = ? AND checked_at > DATE_SUB(NOW(), INTERVAL ? HOUR) LIMIT 1`, [phone, NAME_KEPT_HOURS]) as any[])[0];
  if (kept) return { result: 'found', name: kept.name };
  const r = await checkPhone(phone);
  if (r.result === 'found') await query(`INSERT INTO wallet_phone_names (phone, name, checked_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE name = VALUES(name), checked_at = VALUES(checked_at)`, [phone, r.name]);
  return r;
}

/** The name to use for a number: the registered one, which must be the one the person was shown, or theirs if MarzPay cannot be asked. */
async function confirmedName(phone: string, given: string): Promise<{ ok: true; name: string; checked: boolean } | { ok: false; status: number; error: string }> {
  const typed = given.trim().slice(0, 120);
  const o = await phoneOwner(phone);
  if (o.result === 'found') return sameOwner(o.name, typed) ? { ok: true, name: o.name, checked: true } : no(409, `This number is registered to ${o.name}. Check it and try again.`);
  if (o.result === 'unknown') return no(400, o.error);
  return typed.length >= 2 ? { ok: true, name: typed, checked: false } : no(400, "Enter the owner's name. MarzPay could not check it.");
}

/** What a person is still owed. With `conn` (holding the lock) it is safe to decide on. */
export async function owed(userId: number, conn?: Connection): Promise<number> {
  const run = async (sql: string) => (conn ? ((await conn.query(`${sql} FOR UPDATE`, [userId])) as any)[0] : await query(sql, [userId])) as any[];
  const added = await run(`SELECT amount_ugx FROM wallet_pay WHERE user_id = ? AND cancelled_at IS NULL`);
  const taken = await run(`SELECT amount_ugx, status FROM wallet_withdrawals WHERE user_id = ? AND kind = 'salary'`);
  return payBalance(added.map((r) => Number(r.amount_ugx)), taken.map((r) => ({ amountUgx: Number(r.amount_ugx), status: r.status })));
}

export async function withdraw(user: ControlUser, i: WithdrawInput): Promise<WithdrawResult> {
  await ensureWalletSchema();
  const amount = Number.isSafeInteger(i.amountUgx) && i.amountUgx > 0 ? i.amountUgx : 0;
  const clientKey = i.clientKey && /^[\w-]{8,64}$/.test(i.clientKey) ? `${user.id}:${i.clientKey}` : null;
  const already = async () => {
    const r = clientKey ? (await query(`SELECT reference FROM wallet_withdrawals WHERE client_key = ? LIMIT 1`, [clientKey]) as any[])[0] : null;
    return r ? getWithdrawal(r.reference) : null;
  };
  const first = await already();
  if (first) return { ok: true, withdrawal: first };

  const kind = i.kind ?? 'withdrawal'; const note = i.note?.trim().slice(0, 160) || null;
  const customPhone = i.custom ? normalizeUgPhone(i.custom.phone) : null;
  const payee = i.custom ? { id: null, name: i.custom.name.trim().slice(0, 120) || null, phone: customPhone, bank_name: null, account_number: null, is_active: 1, owner_user_id: null }
    : (await query(`SELECT id, name, phone, bank_name, account_number, is_active, owner_user_id FROM wallet_payees WHERE id = ? LIMIT 1`, [i.payeeId]) as any[])[0];
  const toBank = !!payee?.account_number;
  const refuse = async (status: number, error: string, extra: Record<string, unknown> = {}): Promise<WithdrawResult> => {
    await query(
      `INSERT INTO wallet_withdrawals (reference, user_id, kind, note, payee_id, payee_name, phone, bank_name, account_number, amount_ugx, status, reason, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rejected', ?, ?)`,
      [randomUUID(), user.id, kind, note, payee?.id ?? null, payee?.name ?? null, payee?.phone ?? null, payee?.bank_name ?? null, payee?.account_number ?? null, amount, error.slice(0, 250), i.ip],
    );
    await controlAudit(user.id, `${kind}_rejected`, 'wallet', { amountUgx: amount, payee: payee?.name ?? null, reason: error, ...extra }, i.ip);
    return { ok: false, status, error };
  };

  const who = await reauthenticate(user, i.password, i.code, i.ip);
  if (who.ok === false) return refuse(who.status, who.reason);
  if (!payee || Number(payee.is_active) !== 1) return refuse(400, 'Choose an approved number or bank account');
  const owner = payee.owner_user_id == null ? null : Number(payee.owner_user_id);
  if (kind === 'salary' ? owner !== user.id : owner !== null && owner !== user.id && !isSuper(user)) return refuse(403, 'That account belongs to somebody else');
  if (i.forUserId != null && owner !== i.forUserId) return refuse(400, 'Choose an account that belongs to the person you are paying');
  let nameChecked: boolean | undefined;
  if (i.custom) {
    if (!isSuper(user)) return refuse(403, 'Only a super admin can send to a number that is not approved');
    if (!customPhone || !ugNetwork(customPhone)) return refuse(400, 'Enter a valid MTN or Airtel number');
    const blocked = (await query(`SELECT id FROM wallet_payees WHERE phone = ? AND is_active = 0 LIMIT 1`, [customPhone]) as any[]).length > 0;
    if (blocked) return refuse(400, 'This number is blocked. Allow it first.');
    const named = await confirmedName(customPhone, i.custom.name);
    if (named.ok === false) return refuse(named.status, named.error);
    payee.name = named.name; nameChecked = named.checked;
  }
  if (toBank && amount < MIN_BANK_UGX) return refuse(400, `The least you can send to a bank is UGX ${MIN_BANK_UGX.toLocaleString('en-US')}`);
  if (amount < MIN_WITHDRAWAL_UGX) return refuse(400, `The least you can withdraw is UGX ${MIN_WITHDRAWAL_UGX}`);
  if (toBank) {
    const owner = await checkBankAccount(payee.bank_name, payee.account_number);
    const same = owner.ok === true ? null : await already();
    if (same) return { ok: true, withdrawal: same };
    if (owner.ok === false) return refuse(502, `The bank did not confirm who owns this account, so nothing was sent. ${owner.error}`);
    if (!sameOwner(owner.accountName, payee.name)) return refuse(409, OWNER_CHANGED(owner.accountName, payee.name), { bankSays: owner.accountName });
  }
  const fee = toBank ? { ok: true as const, chargeUgx: bankFeeUgx(amount) } : await payoutCharge(amount, payee.phone);
  if (fee.ok === false) return refuse(502, `Could not get MarzPay's fee, so nothing was sent. ${fee.error}`);

  const reference = randomUUID();
  let no: { status: number; error: string } | null;
  try {
    no = await locked(async (conn) => {
      const got = await getBalance();
      if (got.ok === false) return { status: 502, error: `Could not read the balance, so nothing was sent. ${got.error}` };
      if (got.balance.frozen) return { status: 409, error: `The MarzPay account is frozen${got.balance.freezeReason ? `: ${got.balance.freezeReason}` : ''}` };
      if (payee.id !== null) {
        const [[p]]: any = await conn.query(`SELECT is_active, owner_user_id FROM wallet_payees WHERE id = ? FOR UPDATE`, [payee.id]);
        if (Number(p?.is_active) !== 1 || (p.owner_user_id == null ? null : Number(p.owner_user_id)) !== owner) return { status: 400, error: 'Choose an approved number or bank account' };
      }
      if (toBank) {
        // MarzPay marks sandbox phone payouts as such, but does not say what its sandbox does with bank transfers.
        if (got.balance.mode === 'sandbox') return { status: 409, error: 'MarzPay is in sandbox mode, so bank transfers are off' };
        const [busy]: any = await conn.query(`SELECT id FROM wallet_withdrawals WHERE status IN ('initiated','pending') AND account_number IS NOT NULL LIMIT 1 FOR UPDATE`);
        if (busy.length) return { status: 409, error: 'MarzPay sends one bank transfer at a time. Wait until the last one has finished.' };
      }
      const pos = await position(user, got.balance.availableUgx, conn);
      const why = kind === 'salary' ? refuseSalary(amount, fee.chargeUgx, await owed(user.id, conn), pos.effective.freeUgx) : refuseWithdrawal(amount, fee.chargeUgx, pos.effective);
      if (why) return { status: 409, error: why };
      await conn.query(
        `INSERT INTO wallet_withdrawals (reference, client_key, user_id, kind, note, payee_id, payee_name, phone, bank_name, account_number, amount_ugx, charge_ugx, balance_ugx, limit_ugx, limited_by, status, auth_step, ip, next_check_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'initiated', ?, ?, DATE_ADD(NOW(), INTERVAL 1 MINUTE))`,
        [reference, clientKey, user.id, kind, note, payee.id, payee.name, payee.phone, payee.bank_name, payee.account_number, amount, fee.chargeUgx, Math.floor(got.balance.availableUgx), kind === 'salary' ? null : pos.effective.maxUgx, kind === 'salary' ? 'pay' : pos.effective.by, who.step, i.ip],
      );
      await audit(conn, user.id, `${kind}_started`, `${kind}:${reference}`, {
        amountUgx: amount, feeUgx: fee.chargeUgx, payee: payee.name, ...destination(payee), note, nameChecked, paidToUser: i.forUserId, balanceUgx: got.balance.availableUgx, ...(kind === 'salary' ? {} : { mostAllowedUgx: pos.effective.maxUgx, decidedBy: pos.effective.by }),
      }, i.ip);
      return null;
    });
  } catch (e: any) {
    if (e?.code !== 'ER_DUP_ENTRY') throw e;
    const same = await already();
    if (same) return { ok: true, withdrawal: same };
    return refuse(409, 'That authenticator code was already used. Wait for the next one.');
  }
  if (no) {
    // A second click that lost the race is refused because of the first one: show that one instead.
    const same = await already();
    return same ? { ok: true, withdrawal: same } : refuse(no.status, no.error);
  }

  // From here on the withdrawal exists. Whatever happens, it is followed up, never sent again.
  if (toBank) {
    const b = await sendToBank({ amountUgx: amount, bankName: payee.bank_name, accountNumber: payee.account_number, accountName: payee.name, reference });
    if (b.outcome === 'refused') await move(reference, 'failed', user.id, { reason: b.error });
    else {
      if (b.payout?.uuid) await query(`UPDATE wallet_withdrawals SET provider_uuid = COALESCE(provider_uuid, ?) WHERE reference = ?`, [b.payout.uuid, reference]);
      await move(reference, 'pending', user.id, { payout: b.payout ?? undefined, reason: b.outcome === 'unknown' ? 'MarzPay gave no clear answer. Checking whether it was sent.' : null });
    }
    return { ok: true, withdrawal: (await syncWithdrawal(reference, 'page'))! };
  }
  const sent = await sendMoney({ amountUgx: amount, phone: payee.phone, reference, description: `DRAIS withdrawal to ${payee.name}`, callbackUrl: i.callbackUrl });
  if (sent.outcome === 'refused') await move(reference, 'failed', user.id, { reason: sent.error });
  else if (sent.sandbox) await move(reference, 'failed', user.id, { reason: 'MarzPay is in sandbox mode: no real money moved' });
  else {
    if (sent.uuid) await query(`UPDATE wallet_withdrawals SET provider_uuid = COALESCE(provider_uuid, ?) WHERE reference = ?`, [sent.uuid, reference]);
    await move(reference, 'pending', user.id, { reason: sent.outcome === 'unknown' ? 'MarzPay gave no clear answer. Checking whether it was sent.' : null });
  }
  return { ok: true, withdrawal: (await syncWithdrawal(reference, 'page'))! };
}

const destination = (p: { phone?: string | null; bank_name?: string | null; account_number?: string | null }) => (p.account_number ? { bank: p.bank_name, account: p.account_number } : { phone: p.phone });

/** What a withdrawal of this amount costs each way. `exact` when MarzPay itself was asked; otherwise its published price. */
export async function withdrawalFees(amount: number, payeeId: number | null, phone: string | null = null): Promise<{ phone: { feeUgx: number; exact: boolean }; bank: { feeUgx: number; exact: boolean } }> {
  const phones = (await listPayees()).filter((p) => p.active && p.phone);
  const number = phone ?? (phones.find((p) => p.id === payeeId) ?? phones[0])?.phone;
  const live = number && amount >= MIN_WITHDRAWAL_UGX ? await payoutCharge(amount, number) : null;
  return { phone: live?.ok ? { feeUgx: live.chargeUgx, exact: true } : { feeUgx: phoneFeeUgx(amount), exact: false }, bank: { feeUgx: bankFeeUgx(amount), exact: false } };
}

/** Electricity that is paid but whose meter code has not come yet: keep asking. */
const awaitsToken = (w: { service: string | null; status: string; token: string | null }) => w.service === 'LIGHT' && w.status === 'completed' && !w.token;

export async function move(reference: string, to: WithdrawalStatus, by: number | null, o: { reason?: string | null; payout?: Pick<MarzPayout, 'status' | 'chargeUgx'>; ip?: string | null } = {}): Promise<boolean> {
  return locked(async (conn) => {
    const [[w]]: any = await conn.query(`SELECT id, status, amount_ugx, payee_name, kind, service, token FROM wallet_withdrawals WHERE reference = ? FOR UPDATE`, [reference]);
    if (!w || !canMoveWithdrawal(w.status, to)) return false;
    const open = to === 'pending';
    await conn.query(
      `UPDATE wallet_withdrawals SET status = ?, reason = ?, provider_status = COALESCE(?, provider_status), charge_ugx = COALESCE(?, charge_ugx), next_check_at = IF(?, next_check_at, NULL) WHERE id = ?`,
      [to, o.reason?.slice(0, 250) ?? null, o.payout?.status?.slice(0, 24) ?? null, o.payout?.chargeUgx ?? null, open || awaitsToken({ ...w, status: to }) ? 1 : 0, w.id],
    );
    if (!open) await audit(conn, by, `${w.kind}_${to}`, `${w.kind}:${reference}`, { from: w.status, to, amountUgx: Number(w.amount_ugx), payee: w.payee_name, reason: o.reason ?? null }, o.ip ?? null);
    return true;
  });
}

/* ── finding out what happened ────────────────────────────────────────── */

/** Bring one withdrawal up to date with MarzPay. An id from outside counts only if MarzPay ties it to our reference. */
export async function syncWithdrawal(reference: string, source: 'page' | 'callback' | 'schedule' | 'control', o: { uuidHint?: string | null; by?: number; ip?: string | null } = {}): Promise<Withdrawal | null> {
  await ensureWalletSchema();
  const w = await getWithdrawal(reference);
  if (!w || w.status === 'rejected' || (w.status === 'completed' && !awaitsToken(w))) return w;
  if (!['initiated', 'pending', 'completed'].includes(w.status) && source !== 'callback' && source !== 'control') return w;
  if (source === 'page') {
    const turn: any = await query(`UPDATE wallet_withdrawals SET updated_at = NOW() WHERE id = ? AND updated_at <= DATE_SUB(NOW(), INTERVAL ? SECOND)`, [w.id, MIN_SECONDS_BETWEEN_CHECKS]);
    if (!turn?.affectedRows) return w;
  }
  // Only something still open. Hearing nothing about one that was settled as not sent changes nothing.
  const overdue = (w.status === 'initiated' || w.status === 'pending') && !w.providerUuid && w.ageMinutes >= REVIEW_AFTER_MINUTES;
  if (isPurchase(w.kind)) {
    const p = await getPurchase(w.kind, reference);
    if (p) await recordPurchase(w, p, o);
    else if (overdue) await move(reference, 'review', o.by ?? null, { reason: 'MarzPay has not confirmed this purchase. Look for it in the MarzPay dashboard.' });
    return getWithdrawal(reference);
  }
  let uuid = w.providerUuid;
  const [find, get] = w.accountNumber ? [findBankTransferId, getBankTransfer] : [findPayoutId, getPayout];
  if (!uuid) {
    const candidate = o.uuidHint || (await find(reference));
    if (candidate && (await get(candidate))?.refs.includes(reference)) {
      uuid = candidate;
      await query(`UPDATE wallet_withdrawals SET provider_uuid = ? WHERE id = ? AND provider_uuid IS NULL`, [uuid, w.id]);
    }
  }
  const payout = uuid ? await get(uuid) : null;
  const verdict = payout ? judgePayout({ ...payout, expectedUgx: w.amountUgx }) : { kind: 'wait' as const };
  if (verdict.kind === 'completed') await move(reference, 'completed', o.by ?? null, { payout: payout!, ip: o.ip });
  else if (verdict.kind === 'failed' || verdict.kind === 'review') await move(reference, verdict.kind, o.by ?? null, { reason: verdict.reason, payout: payout!, ip: o.ip });
  else if (!uuid && overdue) await move(reference, 'review', o.by ?? null, { reason: 'MarzPay has not confirmed this withdrawal. Look for it in the MarzPay dashboard.' });
  return getWithdrawal(reference);
}

/** Bring a bill or airtime purchase in line with what MarzPay itself answered. */
export async function recordPurchase(w: Withdrawal, p: MarzPurchase, o: { by?: number | null; ip?: string | null } = {}): Promise<void> {
  if (p.uuid && !w.providerUuid) await query(`UPDATE wallet_withdrawals SET provider_uuid = ? WHERE id = ? AND provider_uuid IS NULL`, [p.uuid.slice(0, 64), w.id]);
  const verdict = judgePurchase({ ...p, expectedUgx: w.amountUgx });
  if (verdict.kind === 'completed' && p.token) await query(`UPDATE wallet_withdrawals SET token = ?, next_check_at = NULL WHERE id = ? AND token IS NULL`, [p.token, w.id]);
  if (verdict.kind !== 'wait' && w.status !== verdict.kind) await move(w.reference, verdict.kind, o.by ?? null, { reason: verdict.reason, payout: p, ip: o.ip });
}

/** Which of our withdrawals or purchases a MarzPay callback is about. */
export async function withdrawalFor(refs: string[]): Promise<string | null> {
  const ours = refs.filter((r) => /^[0-9a-f-]{36}$/i.test(r));
  if (!ours.length) return null;
  await ensureWalletSchema();
  return (await query(`SELECT reference FROM wallet_withdrawals WHERE reference IN (${ours.map(() => '?').join(',')}) OR provider_uuid IN (${ours.map(() => '?').join(',')}) LIMIT 1`, [...ours, ...ours]) as any[])[0]?.reference ?? null;
}

export async function reconcileWithdrawals(limit = 20): Promise<number> {
  await ensureWalletSchema();
  const due = await query(`SELECT id, reference, status, TIMESTAMPDIFF(MINUTE, created_at, NOW()) AS age_min FROM wallet_withdrawals WHERE status IN ('initiated','pending','completed') AND next_check_at <= NOW() ORDER BY next_check_at LIMIT ?`, [limit]) as any[];
  for (const r of due) {
    // Unlike a payment, money that left is never given up on: after three days it is still checked every few hours.
    // Only a missing electricity code is: that purchase is already settled.
    const claim: any = await query(`UPDATE wallet_withdrawals SET next_check_at = DATE_ADD(NOW(), INTERVAL ? MINUTE) WHERE id = ? AND next_check_at <= NOW()`, [nextCheckMinutes(Number(r.age_min)) ?? (r.status === 'completed' ? null : 180), r.id]);
    if (claim?.affectedRows) await syncWithdrawal(r.reference, 'schedule').catch((e) => console.error(`[wallet] check failed for withdrawal ${r.id}:`, e?.message));
  }
  return due.length;
}

/* ── super admin: settling, limits, approved numbers ──────────────────── */

type Done = { ok: true } | { ok: false; status: number; error: string };
const no = (status: number, error: string): { ok: false; status: number; error: string } => ({ ok: false, status, error });

/** A withdrawal MarzPay never confirmed, which the super admin has checked in the dashboard and which was not sent. */
export async function markNotSent(user: ControlUser, reference: string, ip: string | null): Promise<Done> {
  const w = await syncWithdrawal(reference, 'control', { by: user.id, ip });
  if (!w) return no(404, 'Withdrawal not found');
  if (w.status !== 'review' || w.providerUuid) return no(409, 'Only a withdrawal that needs review and is unknown to MarzPay can be marked as not sent');
  return (await move(reference, 'failed', user.id, { reason: `Marked as not sent by ${user.name}`, ip })) ? { ok: true } : no(409, 'It changed in the meantime. Refresh the page.');
}

export interface OperatorLimits { userId: number; name: string; email: string; isSuperAdmin: boolean; canWithdraw: boolean; canPayBills: boolean; limits: Limits | null }
export async function listOperatorLimits(): Promise<OperatorLimits[]> {
  await ensureWalletSchema();
  const rows = await query(
    `SELECT u.id, u.name, u.email, u.role, u.permissions, u.school_scope, l.max_ugx, l.max_percent, l.daily_ugx, l.monthly_ugx
       FROM control_users u LEFT JOIN wallet_limits l ON l.user_id = u.id WHERE u.status = 'active' ORDER BY u.name`, []) as any[];
  const list = (v: any) => (typeof v === 'string' ? JSON.parse(v) : v) ?? null;
  const may = (r: any, permission: string) => controlCan({ role: r.role, permissions: list(r.permissions), schoolScope: list(r.school_scope) }, permission);
  return rows.map((r) => ({
    userId: Number(r.id), name: r.name, email: r.email, isSuperAdmin: isSuper(r), canWithdraw: may(r, 'wallet.withdraw'), canPayBills: may(r, 'bills.pay'),
    limits: r.max_ugx == null ? null : toLimits(r),
  }));
}

/** Set (or with null, remove) somebody else's limits. */
export async function setLimits(user: ControlUser, targetId: number, limits: Limits | null, ip: string | null): Promise<Done> {
  if (!isSuper(user)) return no(403, 'Only a super admin can set withdrawal limits');
  if (targetId === user.id) return no(403, 'You cannot set your own limits. Another super admin must do it.');
  const wrong = limits && validateLimits(limits);
  if (wrong) return no(400, wrong);
  return locked(async (conn) => {
    const [[target]]: any = await conn.query(`SELECT id, name FROM control_users WHERE id = ?`, [targetId]);
    if (!target) return no(404, 'Operator not found');
    const [[old]]: any = await conn.query(`SELECT max_ugx, max_percent, daily_ugx, monthly_ugx FROM wallet_limits WHERE user_id = ? FOR UPDATE`, [targetId]);
    if (limits) {
      await conn.query(
        `INSERT INTO wallet_limits (user_id, max_ugx, max_percent, daily_ugx, monthly_ugx, updated_by) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE max_ugx = VALUES(max_ugx), max_percent = VALUES(max_percent), daily_ugx = VALUES(daily_ugx), monthly_ugx = VALUES(monthly_ugx), updated_by = VALUES(updated_by)`,
        [targetId, limits.maxUgx, limits.maxPercent, limits.dailyUgx, limits.monthlyUgx, user.id]);
    } else await conn.query(`DELETE FROM wallet_limits WHERE user_id = ?`, [targetId]);
    await audit(conn, user.id, 'withdrawal_limits_changed', `control_users:${targetId}`, { operator: target.name, old: toLimits(old), new: limits }, ip);
    return { ok: true } as Done;
  });
}

/** An approved phone number, or an approved bank account (then `phone` is null). */
export interface Payee { id: number; name: string; phone: string | null; network: string; bankName: string | null; accountNumber: string | null; active: boolean; ownerUserId: number | null }
export async function listPayees(): Promise<Payee[]> {
  await ensureWalletSchema();
  return (await query(`SELECT id, name, phone, network, bank_name, account_number, is_active, owner_user_id FROM wallet_payees ORDER BY name`, []) as any[]).map((r) => ({ id: Number(r.id), name: r.name, phone: r.phone, network: r.network, bankName: r.bank_name, accountNumber: r.account_number, active: Number(r.is_active) === 1, ownerUserId: num(r.owner_user_id) }));
}

/** Give an account to a Control Center user, or take it back with null. Nobody arranges their own pay account. */
async function giveTo(conn: Connection, user: ControlUser, payee: { id: number; name: string }, ownerId: number | null, ip: string | null): Promise<Done> {
  if (ownerId === user.id) return no(403, 'You cannot set up your own pay account. Another super admin must do it.');
  if (ownerId !== null) {
    const [[o]]: any = await conn.query(`SELECT id FROM control_users WHERE id = ? AND status = 'active'`, [ownerId]);
    if (!o) return no(404, 'Operator not found');
  }
  await conn.query(`UPDATE wallet_payees SET owner_user_id = ?, updated_by = ? WHERE id = ?`, [ownerId, user.id, payee.id]);
  await audit(conn, user.id, 'payout_account_owner_changed', `wallet_payee:${payee.id}`, { name: payee.name, owner: ownerId }, ip);
  return { ok: true };
}
export async function setPayeeOwner(user: ControlUser, id: number, ownerId: number | null, ip: string | null): Promise<Done> {
  return locked(async (conn) => {
    const [[p]]: any = await conn.query(`SELECT id, name FROM wallet_payees WHERE id = ? FOR UPDATE`, [id]);
    return p ? giveTo(conn, user, p, ownerId, ip) : no(404, 'Account not found');
  });
}

/** A new account that cannot be given to its owner is not added at all: the error rolls the transaction back. */
class Undo extends Error { constructor(readonly answer: Done) { super('undo'); } }
async function giveOrUndo(...a: Parameters<typeof giveTo>): Promise<Done> {
  const r = await giveTo(...a);
  if (r.ok === false) throw new Undo(r);
  return r;
}
const undoable = (work: () => Promise<Done>): Promise<Done> => work().catch((e) => { if (e instanceof Undo) return e.answer; throw e; });

/** Approve a phone number. The name is the registered one whenever MarzPay can be asked. */
export async function addPayee(user: ControlUser, name: string, phoneRaw: string, ip: string | null, ownerId: number | null = null): Promise<Done> {
  const phone = normalizeUgPhone(phoneRaw); const network = ugNetwork(phone);
  if (!phone || !network) return no(400, 'Enter a valid MTN or Airtel number');
  await ensureWalletSchema();
  if ((await query(`SELECT id FROM wallet_payees WHERE phone = ? LIMIT 1`, [phone]) as any[]).length) return no(409, 'That number is already on the list');
  const named = await confirmedName(phone, name);
  if (named.ok === false) return named;
  const label = named.name;
  try {
    return await undoable(() => locked(async (conn) => {
      const [made]: any = await conn.query(`INSERT INTO wallet_payees (name, phone, network, updated_by) VALUES (?, ?, ?, ?)`, [label, phone, network, user.id]);
      await audit(conn, user.id, 'withdrawal_number_added', `wallet_payee:${phone}`, { name: label, phone, network, nameChecked: named.checked }, ip);
      return ownerId === null ? { ok: true } as Done : giveOrUndo(conn, user, { id: Number(made.insertId), name: label }, ownerId, ip);
    }));
  } catch (e: any) {
    if (e?.code === 'ER_DUP_ENTRY') return no(409, 'That number is already on the list');
    throw e;
  }
}

/**
 * Approve a bank account. The bank is asked again here, and the name on file is the bank's, not what was typed.
 * `seenName` is the name the person approving was shown: if the bank has since answered differently, nothing is saved.
 * An account already on the list is refused, unless the bank now names another owner: then this approves the new name.
 */
export async function addBankAccount(user: ControlUser, bankName: string, accountRaw: string, seenName: string, ip: string | null, ownerId: number | null = null): Promise<Done> {
  const bank = bankName.trim().slice(0, 80); const account = cleanAccountNumber(accountRaw);
  if (!bank) return no(400, 'Choose a bank');
  if (!account) return no(400, 'Enter a valid account number');
  const owner = await checkBankAccount(bank, account);
  if (owner.ok === false) return no(400, owner.error);
  if (!sameOwner(owner.accountName, seenName)) return no(409, `The bank now says this account belongs to ${owner.accountName}. Check it and try again.`);
  return undoable(() => locked(async (conn) => {
    const [same]: any = await conn.query(`SELECT id, name FROM wallet_payees WHERE bank_name = ? AND account_number = ? FOR UPDATE`, [bank, account]);
    if (same.length) {
      if (sameOwner(same[0].name, owner.accountName)) return no(409, 'That account is already on the list');
      await conn.query(`UPDATE wallet_payees SET name = ?, is_active = 1, updated_by = ? WHERE id = ?`, [owner.accountName, user.id, same[0].id]);
      await audit(conn, user.id, 'withdrawal_account_owner_changed', `wallet_payee:${account}`, { old: same[0].name, new: owner.accountName, bank, account }, ip);
      return { ok: true } as Done;
    }
    const [made]: any = await conn.query(`INSERT INTO wallet_payees (name, phone, network, bank_name, account_number, updated_by) VALUES (?, NULL, 'bank', ?, ?, ?)`, [owner.accountName, bank, account, user.id]);
    await audit(conn, user.id, 'withdrawal_account_added', `wallet_payee:${account}`, { name: owner.accountName, bank, account }, ip);
    return ownerId === null ? { ok: true } as Done : giveOrUndo(conn, user, { id: Number(made.insertId), name: owner.accountName }, ownerId, ip);
  }));
}

export async function setPayeeActive(user: ControlUser, id: number, active: boolean, ip: string | null): Promise<Done> {
  return locked(async (conn) => {
    const [[p]]: any = await conn.query(`SELECT name, phone, bank_name, account_number, is_active FROM wallet_payees WHERE id = ? FOR UPDATE`, [id]);
    if (!p) return no(404, 'Number not found');
    await conn.query(`UPDATE wallet_payees SET is_active = ?, updated_by = ? WHERE id = ?`, [active ? 1 : 0, user.id, id]);
    await audit(conn, user.id, active ? 'withdrawal_number_allowed' : 'withdrawal_number_blocked', `wallet_payee:${p.account_number ?? p.phone}`, { name: p.name, ...destination(p), old: Number(p.is_active) === 1, new: active }, ip);
    return { ok: true } as Done;
  });
}

export { limitReason };
