/**
 * Staff pay. A super admin adds an amount to what someone is owed, and that person withdraws it themselves to an account
 * a super admin set up for them (or the super admin sends it straight away: a normal withdrawal, service.ts).
 * Nobody can add pay for themselves, so a super admin with withdrawal limits cannot get around them this way.
 */
import { query } from '@/lib/control/db';
import { controlAudit, reauthenticate, type ControlUser } from '@/lib/control/auth';
import { audit, listPayees, locked, owed, type Payee, type Withdrawal, listWithdrawalsTo } from './service';
import { MAX_PAY_UGX } from './rules';
import { ensureWalletSchema } from './schema';

type Done = { ok: true } | { ok: false; status: number; error: string };
const no = (status: number, error: string): Done => ({ ok: false, status, error });

export interface PayEntry { id: number; amountUgx: number; note: string | null; createdAt: string; cancelled: boolean }
export interface PayRecord { owedUgx: number; accounts: Payee[]; added: PayEntry[]; sent: Withdrawal[] }

export async function payRecord(userId: number): Promise<PayRecord> {
  await ensureWalletSchema();
  const [owedUgx, payees, added, sent] = await Promise.all([
    owed(userId), listPayees(),
    query(`SELECT id, amount_ugx, note, created_at, cancelled_at FROM wallet_pay WHERE user_id = ? ORDER BY id DESC LIMIT 50`, [userId]) as Promise<any[]>,
    listWithdrawalsTo(userId),
  ]);
  return {
    owedUgx, accounts: payees.filter((p) => p.ownerUserId === userId), sent,
    added: added.map((r) => ({ id: Number(r.id), amountUgx: Number(r.amount_ugx), note: r.note, createdAt: r.created_at, cancelled: r.cancelled_at != null })),
  };
}

export interface StaffMember extends PayRecord { userId: number; name: string; email: string }
/** Everybody who can sign in, except the person asking. */
export async function listStaff(exceptId: number): Promise<StaffMember[]> {
  await ensureWalletSchema();
  const people = await query(`SELECT id, name, email FROM control_users WHERE status = 'active' AND id <> ? ORDER BY name`, [exceptId]) as any[];
  return Promise.all(people.map(async (p) => ({ userId: Number(p.id), name: p.name, email: p.email, ...(await payRecord(Number(p.id))) })));
}

export async function addPay(user: ControlUser, i: { userId: number; amountUgx: number; note: string; password: string; code: string; clientKey: string | null; ip: string | null }): Promise<Done> {
  await ensureWalletSchema();
  const who = await reauthenticate(user, i.password, i.code, i.ip);
  if (who.ok === false) { await controlAudit(user.id, 'pay_refused', `control_users:${i.userId}`, { amountUgx: i.amountUgx, reason: who.reason }, i.ip); return no(who.status, who.reason); }
  if (i.userId === user.id) return no(403, 'You cannot add pay for yourself. Another super admin must do it.');
  if (!Number.isSafeInteger(i.amountUgx) || i.amountUgx <= 0 || i.amountUgx > MAX_PAY_UGX) return no(400, `Enter an amount up to UGX ${MAX_PAY_UGX.toLocaleString('en-US')}`);
  if (!i.clientKey || !/^[\w-]{8,64}$/.test(i.clientKey)) return no(400, 'Refresh the page and try again');
  const key = `${user.id}:${i.clientKey}`; const note = i.note.trim().slice(0, 160) || null;
  return locked(async (conn) => {
    const [[target]]: any = await conn.query(`SELECT id, name FROM control_users WHERE id = ? AND status = 'active'`, [i.userId]);
    if (!target) return no(404, 'Operator not found');
    const [same]: any = await conn.query(`SELECT id FROM wallet_pay WHERE client_key = ? FOR UPDATE`, [key]);
    if (same.length) return { ok: true } as Done;
    await conn.query(`INSERT INTO wallet_pay (client_key, user_id, amount_ugx, note, created_by) VALUES (?, ?, ?, ?, ?)`, [key, i.userId, i.amountUgx, note, user.id]);
    await audit(conn, user.id, 'pay_added', `control_users:${i.userId}`, { person: target.name, amountUgx: i.amountUgx, note }, i.ip);
    return { ok: true } as Done;
  });
}

/** Undo pay that was added by mistake, as long as it has not been taken out. */
export async function cancelPay(user: ControlUser, id: number, ip: string | null): Promise<Done> {
  return locked(async (conn) => {
    const [[p]]: any = await conn.query(`SELECT user_id, amount_ugx, note, cancelled_at FROM wallet_pay WHERE id = ? FOR UPDATE`, [id]);
    if (!p) return no(404, 'Not found');
    if (p.cancelled_at) return { ok: true } as Done;
    const left = await owed(Number(p.user_id), conn);
    if (Number(p.amount_ugx) > left) return no(409, `This cannot be removed: only UGX ${left.toLocaleString('en-US')} has not been withdrawn yet.`);
    await conn.query(`UPDATE wallet_pay SET cancelled_at = NOW(), cancelled_by = ? WHERE id = ?`, [user.id, id]);
    await audit(conn, user.id, 'pay_cancelled', `control_users:${p.user_id}`, { amountUgx: Number(p.amount_ugx), note: p.note }, ip);
    return { ok: true } as Done;
  });
}

/** Everything owed to staff that has not been withdrawn. */
export async function totalOwed(): Promise<number> {
  await ensureWalletSchema();
  const r = (await query(
    `SELECT (SELECT COALESCE(SUM(amount_ugx), 0) FROM wallet_pay WHERE cancelled_at IS NULL)
          - (SELECT COALESCE(SUM(amount_ugx), 0) FROM wallet_withdrawals WHERE kind = 'salary' AND status NOT IN ('rejected','failed')) AS n`, []) as any[])[0];
  return Number(r?.n ?? 0);
}
