/**
 * Control Center - the MarzPay account.
 *   GET                      balance (read live), recent MarzPay transactions, withdrawals, approved numbers, and what
 *                            the signed-in person may withdraw now. Super admins also get everyone's limits.
 *   GET ?fee=1&amount&payee  MarzPay's fee for an amount
 *   POST { action }          withdraw | recheck | not_sent | limits | add_number | number_active
 * withdraw, and anything that lets money out more easily, needs the password and an authenticator code.
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit, getTotpStatus, reauthenticate } from '@/lib/control/auth';
import { requireControl } from '@/lib/control/guard';
import { controlCan } from '@/lib/control/permissions';
import { getBalance, listMarzTransactions, marzConfigured, payoutCharge } from '@/lib/payments/marzpay';
import { paymentCallbackUrl } from '@/lib/payments/callback-url';
import { isReference } from '@/lib/payments/rules';
import {
  addPayee, limitReason, listOperatorLimits, listPayees, listWithdrawals, markNotSent, myPosition, setLimits, setPayeeActive, syncWithdrawal, withdraw,
} from '@/lib/wallet/service';

export const runtime = 'nodejs';
export const maxDuration = 90;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const g = await requireControl(req, sp.get('fee') ? 'wallet.withdraw' : 'wallet.view');
  if (g.res) return g.res;
  const { user } = g;
  if (!marzConfigured()) return NextResponse.json({ success: true, configured: false });

  if (sp.get('fee')) {
    const amount = Number(sp.get('amount')); const payee = (await listPayees()).find((p) => p.id === Number(sp.get('payee')) && p.active);
    if (!payee || !Number.isInteger(amount) || amount <= 0) return NextResponse.json({ error: 'Choose a number and an amount' }, { status: 400 });
    const fee = await payoutCharge(amount, payee.phone);
    return fee.ok === true ? NextResponse.json({ success: true, feeUgx: fee.chargeUgx }) : NextResponse.json({ error: fee.error }, { status: 502 });
  }

  const superAdmin = controlCan(user, 'wallet.limits'); const canWithdraw = controlCan(user, 'wallet.withdraw');
  let withdrawals = await listWithdrawals();
  const open = withdrawals.filter((w) => w.status === 'initiated' || w.status === 'pending').slice(0, 5);
  if (open.length) {
    await Promise.all(open.map((w) => syncWithdrawal(w.reference, 'page').catch((e) => console.error('[wallet] check failed:', e?.message))));
    withdrawals = await listWithdrawals();
  }
  const [bal, tx, payees, twofa, operators] = await Promise.all([getBalance(), listMarzTransactions(), listPayees(), getTotpStatus(user.id), superAdmin ? listOperatorLimits() : null]);
  const pos = canWithdraw && bal.ok === true ? await myPosition(user, bal.balance.availableUgx) : null;
  return NextResponse.json({
    success: true, configured: true, readAt: new Date().toISOString(), meId: user.id,
    balance: bal.ok === true ? bal.balance : null, balanceError: bal.ok === false ? bal.error : null,
    transactions: tx.ok === true ? tx.rows : null, transactionsError: tx.ok === false ? tx.error : null,
    withdrawals, payees: superAdmin ? payees : payees.filter((p) => p.active), operators,
    mine: pos && { ...pos, reason: limitReason(pos.effective.by) }, twoFactorOn: twofa.enabled,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null) as any;
  const action = String(body?.action ?? '');
  const g = await requireControl(req, action === 'withdraw' ? 'wallet.withdraw' : action === 'recheck' ? 'wallet.view' : 'wallet.limits');
  if (g.res) return g.res;
  const { user } = g; const ip = clientIp(req);
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
  const password = String(body?.password ?? ''); const code = String(body?.code ?? '');

  if (action === 'withdraw') {
    if (!marzConfigured()) return bad('MarzPay is not set up', 503);
    const r = await withdraw(user, { payeeId: Number(body.payeeId), amountUgx: Number(body.amount), password, code, clientKey: typeof body.clientKey === 'string' ? body.clientKey : null, ip, callbackUrl: paymentCallbackUrl(req) });
    return r.ok === true ? NextResponse.json({ success: true, withdrawal: r.withdrawal }) : bad(r.error, r.status);
  }
  if (action === 'recheck' || action === 'not_sent') {
    if (!isReference(body.reference)) return bad('Choose a withdrawal');
    if (body.providerId && !isReference(body.providerId)) return bad('That is not a MarzPay transaction ID');
  }
  if (action === 'recheck') {
    const w = await syncWithdrawal(body.reference, 'control', { uuidHint: body.providerId || null, by: user.id, ip });
    if (!w) return bad('Withdrawal not found', 404);
    await controlAudit(user.id, 'withdrawal_rechecked', `withdrawal:${w.reference}`, { status: w.status }, ip);
    return NextResponse.json({ success: true, withdrawal: w });
  }

  // Making it harder to take money out needs no second check; everything else does.
  const tightening = action === 'number_active' && body.active === false;
  if (!['not_sent', 'limits', 'add_number', 'number_active'].includes(action)) return bad('Unknown action');
  if (!tightening) {
    const who = await reauthenticate(user, password, code, ip);
    if (who.ok === false) {
      await controlAudit(user.id, 'wallet_change_refused', 'wallet', { action, reason: who.reason }, ip);
      return bad(who.reason, who.status);
    }
  }
  const l = body.limits;
  const r = action === 'not_sent' ? await markNotSent(user, body.reference, ip)
    : action === 'limits' ? await setLimits(user, Number(body.userId), l ? { maxUgx: Number(l.maxUgx), maxPercent: Number(l.maxPercent), dailyUgx: Number(l.dailyUgx), monthlyUgx: Number(l.monthlyUgx) } : null, ip)
    : action === 'add_number' ? await addPayee(user, String(body.name ?? ''), String(body.phone ?? ''), ip)
    : await setPayeeActive(user, Number(body.id), body.active === true, ip);
  return r.ok === true ? NextResponse.json({ success: true }) : bad(r.error, r.status);
}
