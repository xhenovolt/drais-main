/**
 * Control Center - staff pay.
 *   GET                       my own pay: what I am owed, my accounts, what was sent. Super admins also get everybody else's.
 *   GET ?fee=1&amount&account MarzPay's fee for one of my accounts (paid by the company)
 *   POST { action }
 *     withdraw | recheck      anybody signed in, for their own pay only
 *     add | send | cancel     super admin: add to what somebody is owed, send it straight away, or undo an addition
 * withdraw, add and send need the password, and an authenticator code when a super admin switched that on.
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit, getTotpStatus, paymentCodeOn } from '@/lib/control/auth';
import { requireControl } from '@/lib/control/guard';
import { controlCan } from '@/lib/control/permissions';
import { marzConfigured } from '@/lib/payments/marzpay';
import { paymentCallbackUrl } from '@/lib/payments/callback-url';
import { isReference } from '@/lib/payments/rules';
import { addPay, cancelPay, listStaff, payRecord } from '@/lib/wallet/pay';
import { getWithdrawal, listPayees, syncWithdrawal, withdraw, withdrawalFees } from '@/lib/wallet/service';

export const runtime = 'nodejs';
export const maxDuration = 90;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const g = await requireControl(req);
  if (g.res) return g.res;
  const { user } = g; const sp = req.nextUrl.searchParams;
  if (sp.get('fee')) {
    const amount = Number(sp.get('amount')); const superAdmin = controlCan(user, 'wallet.limits');
    const account = (await listPayees()).find((p) => p.id === Number(sp.get('account')) && p.active && p.ownerUserId !== null && (superAdmin || p.ownerUserId === user.id));
    if (!account || !Number.isInteger(amount) || amount <= 0) return bad('Choose an account and enter an amount');
    const fees = await withdrawalFees(amount, null, account.phone);
    return NextResponse.json({ success: true, ...(account.accountNumber ? fees.bank : fees.phone) });
  }
  let mine = await payRecord(user.id);
  const open = mine.sent.filter((w) => w.status === 'initiated' || w.status === 'pending').slice(0, 5);
  if (open.length) {
    await Promise.all(open.map((w) => syncWithdrawal(w.reference, 'page').catch((e) => console.error('[pay] check failed:', e?.message))));
    mine = await payRecord(user.id);
  }
  const [twofa, askCode, staff] = await Promise.all([getTotpStatus(user.id), paymentCodeOn(), controlCan(user, 'wallet.limits') ? listStaff(user.id) : null]);
  return NextResponse.json({ success: true, configured: marzConfigured(), mine, staff, askCode, twoFactorOn: twofa.enabled });
}

export async function POST(req: NextRequest) {
  const body = await req.clone().json().catch(() => null) as any;
  const action = String(body?.action ?? '');
  const g = await requireControl(req, ['withdraw', 'recheck'].includes(action) ? undefined : 'wallet.limits');
  if (g.res) return g.res;
  const { user } = g; const ip = clientIp(req); const str = (k: string) => String(body?.[k] ?? '');
  const proof = { password: str('password'), code: str('code'), clientKey: typeof body?.clientKey === 'string' ? body.clientKey : null, ip };

  if (action === 'withdraw' || action === 'send') {
    if (!marzConfigured()) return bad('MarzPay is not set up', 503);
    const send = action === 'send' ? { forUserId: Number(body.userId) || 0, note: str('note') || 'Pay' } : { kind: 'salary' as const };
    const r = await withdraw(user, { payeeId: Number(body.accountId) || null, amountUgx: Number(body.amount), callbackUrl: paymentCallbackUrl(req), ...send, ...proof });
    return r.ok === true ? NextResponse.json({ success: true, withdrawal: r.withdrawal }) : bad(r.error, r.status);
  }
  if (action === 'recheck') {
    const w = isReference(body.reference) ? await getWithdrawal(body.reference) : null;
    if (!w || w.kind !== 'salary' || w.userId !== user.id) return bad('Payment not found', 404);
    const now = await syncWithdrawal(w.reference, 'control', { by: user.id, ip });
    await controlAudit(user.id, 'salary_rechecked', `salary:${w.reference}`, { status: now?.status }, ip);
    return NextResponse.json({ success: true, withdrawal: now });
  }
  if (action !== 'add' && action !== 'cancel') return bad('Unknown action');
  const r = action === 'add' ? await addPay(user, { userId: Number(body.userId), amountUgx: Number(body.amount), note: str('note'), ...proof }) : await cancelPay(user, Number(body.id), ip);
  return r.ok === true ? NextResponse.json({ success: true }) : bad(r.error, r.status);
}
