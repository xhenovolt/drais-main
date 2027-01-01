/**
 * Control Center - the MarzPay account.
 *   GET                      balance (read live), recent MarzPay transactions, withdrawals, approved numbers, and what
 *                            the signed-in person may withdraw now. Super admins also get everyone's limits.
 *   GET ?fee=1&amount&payee  (or &phone, super admin) MarzPay's fee for an amount, to a phone and to a bank
 *   GET ?banks=1             banks MarzPay can send to (super admin)
 *   POST { action }          withdraw | recheck | not_sent | limits | check_number | add_number | check_account | check_payee |
 *                            add_account | set_owner | number_active
 * withdraw, and anything that lets money out more easily, needs the password, and an
 * authenticator code when a super admin switched that on.
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit, getTotpStatus, paymentCodeOn, reauthenticate } from '@/lib/control/auth';
import { requireControl } from '@/lib/control/guard';
import { controlCan } from '@/lib/control/permissions';
import { checkBankAccount, getBalance, listBanks, listMarzTransactions, marzConfigured } from '@/lib/payments/marzpay';
import { paymentCallbackUrl } from '@/lib/payments/callback-url';
import { isReference } from '@/lib/payments/rules';
import { cleanAccountNumber } from '@/lib/wallet/rules';
import { totalOwed } from '@/lib/wallet/pay';
import { normalizeUgPhone } from '@/lib/sms/topup-math';
import {
  addBankAccount, addPayee, limitReason, listOperatorLimits, listPayees, listWithdrawals, markNotSent, myPosition, payeeOwner, phoneOwner, setLimits, setPayeeActive, setPayeeOwner, syncWithdrawal, withdraw, withdrawalFees,
} from '@/lib/wallet/service';

export const runtime = 'nodejs';
export const maxDuration = 90;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const g = await requireControl(req, sp.get('fee') ? 'wallet.withdraw' : sp.get('banks') ? 'wallet.limits' : 'wallet.view');
  if (g.res) return g.res;
  const { user } = g;
  if (!marzConfigured()) return NextResponse.json({ success: true, configured: false });

  if (sp.get('banks')) {
    const r = await listBanks();
    return r.ok === true ? NextResponse.json({ success: true, banks: r.banks }) : NextResponse.json({ error: r.error }, { status: 502 });
  }
  if (sp.get('fee')) {
    const amount = Number(sp.get('amount'));
    if (!Number.isInteger(amount) || amount <= 0) return NextResponse.json({ error: 'Enter an amount' }, { status: 400 });
    return NextResponse.json({ success: true, fees: await withdrawalFees(amount, Number(sp.get('payee')) || null, controlCan(user, 'wallet.limits') ? normalizeUgPhone(sp.get('phone')) : null) });
  }

  const superAdmin = controlCan(user, 'wallet.limits'); const canWithdraw = controlCan(user, 'wallet.withdraw');
  let withdrawals = await listWithdrawals();
  const open = withdrawals.filter((w) => w.status === 'initiated' || w.status === 'pending').slice(0, 5);
  if (open.length) {
    await Promise.all(open.map((w) => syncWithdrawal(w.reference, 'page').catch((e) => console.error('[wallet] check failed:', e?.message))));
    withdrawals = await listWithdrawals();
  }
  const [bal, tx, payees, twofa, operators, askCode, owedToStaff] = await Promise.all([getBalance(), listMarzTransactions(), listPayees(), getTotpStatus(user.id), superAdmin ? listOperatorLimits() : null, paymentCodeOn(), superAdmin ? totalOwed() : null]);
  const pos = canWithdraw && bal.ok === true ? await myPosition(user, bal.balance.availableUgx) : null;
  return NextResponse.json({
    success: true, configured: true, readAt: new Date().toISOString(), meId: user.id,
    balance: bal.ok === true ? bal.balance : null, balanceError: bal.ok === false ? bal.error : null,
    transactions: tx.ok === true ? tx.rows : null, transactionsError: tx.ok === false ? tx.error : null,
    withdrawals, owedToStaff,
    // Somebody else's own account is not a place to withdraw to, except for a super admin.
    payees: superAdmin ? payees : payees.filter((p) => p.active && (p.ownerUserId === null || p.ownerUserId === user.id)), operators,
    mine: pos && { ...pos, reason: limitReason(pos.effective.by) }, askCode, twoFactorOn: twofa.enabled,
  });
}

export async function POST(req: NextRequest) {
  const body = await req.clone().json().catch(() => null) as any;
  const action = String(body?.action ?? '');
  const g = await requireControl(req, action === 'withdraw' || action === 'check_payee' ? 'wallet.withdraw' : action === 'recheck' ? 'wallet.view' : 'wallet.limits');
  if (g.res) return g.res;
  const { user } = g; const ip = clientIp(req);
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
  const password = String(body?.password ?? ''); const code = String(body?.code ?? '');

  if (action === 'withdraw') {
    if (!marzConfigured()) return bad('MarzPay is not set up', 503);
    const r = await withdraw(user, { payeeId: Number(body.payeeId) || null, custom: body.custom ? { phone: String(body.custom.phone ?? ''), name: String(body.custom.name ?? '') } : null, note: typeof body.note === 'string' ? body.note : null, amountUgx: Number(body.amount), password, code, clientKey: typeof body.clientKey === 'string' ? body.clientKey : null, ip, callbackUrl: paymentCallbackUrl(req) });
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

  // The registered name of a number. When MarzPay cannot be asked the person types it, and is told it was not checked.
  if (action === 'check_number') {
    const phone = normalizeUgPhone(String(body.phone ?? ''));
    if (!phone) return bad('Enter a valid Ugandan number');
    const o = await phoneOwner(phone);
    return o.result === 'unknown' ? bad(o.error) : NextResponse.json({ success: true, accountName: o.result === 'found' ? o.name : null, unchecked: o.result === 'found' ? null : o.error });
  }

  // Shows whose account it is before it is approved. Changes nothing.
  if (action === 'check_account') {
    const account = cleanAccountNumber(String(body.accountNumber ?? '')); const bank = String(body.bankName ?? '').trim();
    if (!account || !bank) return bad('Choose a bank and enter a valid account number');
    const r = await checkBankAccount(bank, account);
    return r.ok === true ? NextResponse.json({ success: true, accountName: r.accountName, accountNumber: account }) : bad(r.error);
  }

  // The same question for an account that is already approved, asked before a withdrawal is confirmed.
  if (action === 'check_payee') {
    const r = await payeeOwner(Number(body.payeeId));
    return r.ok === true ? NextResponse.json({ success: true, accountName: r.accountName }) : bad(r.error, r.status);
  }

  // Making it harder to take money out needs no second check; everything else does.
  const tightening = action === 'number_active' && body.active === false;
  if (!['not_sent', 'limits', 'add_number', 'add_account', 'set_owner', 'number_active'].includes(action)) return bad('Unknown action');
  if (!tightening) {
    const who = await reauthenticate(user, password, code, ip);
    if (who.ok === false) {
      await controlAudit(user.id, 'wallet_change_refused', 'wallet', { action, reason: who.reason }, ip);
      return bad(who.reason, who.status);
    }
  }
  const l = body.limits; const ownerId = Number(body.ownerId) || null;
  const r = action === 'not_sent' ? await markNotSent(user, body.reference, ip)
    : action === 'limits' ? await setLimits(user, Number(body.userId), l ? { maxUgx: Number(l.maxUgx), maxPercent: Number(l.maxPercent), dailyUgx: Number(l.dailyUgx), monthlyUgx: Number(l.monthlyUgx) } : null, ip)
    : action === 'add_number' ? await addPayee(user, String(body.name ?? ''), String(body.phone ?? ''), ip, ownerId)
    : action === 'set_owner' ? await setPayeeOwner(user, Number(body.id), ownerId, ip)
    : action === 'add_account' ? await addBankAccount(user, String(body.bankName ?? ''), String(body.accountNumber ?? ''), String(body.accountName ?? ''), ip, ownerId)
    : await setPayeeActive(user, Number(body.id), body.active === true, ip);
  return r.ok === true ? NextResponse.json({ success: true }) : bad(r.error, r.status);
}
