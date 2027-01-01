/**
 * Control Center - bills, airtime and data paid from the MarzPay balance.
 *   GET                     what was bought, and what the signed-in person may spend now
 *   GET ?areas=1            water areas            GET ?packages=DSTV|GOTV   TV packages and prices
 *   GET ?bundles=1&phone    the network of a number and its data bundles
 *   POST { action }         check (whose account) | pay | recheck | not_sent (super admin)
 * pay and not_sent need the password, and an authenticator code when a super admin switched that on.
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit, getTotpStatus, paymentCodeOn, reauthenticate } from '@/lib/control/auth';
import { requireControl } from '@/lib/control/guard';
import { controlCan } from '@/lib/control/permissions';
import { getBalance, marzConfigured, tvPackages, waterAreas } from '@/lib/payments/marzpay';
import { paymentCallbackUrl } from '@/lib/payments/callback-url';
import { isReference } from '@/lib/payments/rules';
import { BILL_CHARGE_UGX, isPurchase, isTv } from '@/lib/wallet/rules';
import { bundlesFor, lookUpBill, purchase } from '@/lib/wallet/purchases';
import { getWithdrawal, limitReason, listWithdrawals, markNotSent, myPosition, syncWithdrawal } from '@/lib/wallet/service';

export const runtime = 'nodejs';
export const maxDuration = 90;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const list = sp.get('areas') || sp.get('packages') || sp.get('bundles');
  const g = await requireControl(req, list ? 'bills.pay' : 'bills.view');
  if (g.res) return g.res;
  if (!marzConfigured()) return list ? bad('MarzPay is not set up', 503) : NextResponse.json({ success: true, configured: false });

  if (sp.get('areas')) { const r = await waterAreas(); return r.ok === true ? NextResponse.json({ success: true, areas: r.areas }) : bad(r.error, 502); }
  const tv = sp.get('packages');
  if (tv) {
    if (!isTv(tv)) return bad('Choose DStv or GOtv');
    const r = await tvPackages(tv as 'DSTV' | 'GOTV'); return r.ok === true ? NextResponse.json({ success: true, items: r.items }) : bad(r.error, 502);
  }
  if (sp.get('bundles')) { const r = await bundlesFor(sp.get('phone') ?? ''); return r.ok === true ? NextResponse.json({ success: true, network: r.network, items: r.items }) : bad(r.error, r.status); }

  let purchases = await listWithdrawals('purchases');
  const open = purchases.filter((w) => w.status === 'initiated' || w.status === 'pending' || (w.status === 'completed' && w.service === 'LIGHT' && !w.token && w.ageMinutes < 3 * 24 * 60)).slice(0, 5);
  if (open.length) {
    await Promise.all(open.map((w) => syncWithdrawal(w.reference, 'page').catch((e) => console.error('[bills] check failed:', e?.message))));
    purchases = await listWithdrawals('purchases');
  }
  const canPay = controlCan(g.user, 'bills.pay');
  const [bal, twofa, askCode] = await Promise.all([canPay ? getBalance() : null, getTotpStatus(g.user.id), paymentCodeOn()]);
  const pos = bal?.ok === true ? await myPosition(g.user, bal.balance.availableUgx) : null;
  return NextResponse.json({
    success: true, configured: true, purchases, askCode, twoFactorOn: twofa.enabled, billChargeUgx: BILL_CHARGE_UGX, balanceError: bal?.ok === false ? bal.error : null,
    mine: pos && { maxUgx: pos.effective.maxUgx, by: pos.effective.by, freeUgx: pos.effective.freeUgx, reason: limitReason(pos.effective.by) },
  });
}

export async function POST(req: NextRequest) {
  const body = await req.clone().json().catch(() => null) as any;
  const action = String(body?.action ?? '');
  const g = await requireControl(req, action === 'recheck' ? 'bills.view' : action === 'not_sent' ? 'wallet.limits' : 'bills.pay');
  if (g.res) return g.res;
  const { user } = g; const ip = clientIp(req); const str = (k: string) => String(body?.[k] ?? '');
  if (!marzConfigured()) return bad('MarzPay is not set up', 503);

  if (action === 'check') {
    const r = await lookUpBill(str('service'), str('meter'), str('area'));
    return r.ok === true ? NextResponse.json({ success: true, ...r.account }) : bad(r.error, r.status);
  }
  if (action === 'pay') {
    const r = await purchase(user, {
      service: str('service'), meter: str('meter'), area: str('area'), phone: str('phone'), itemCode: str('itemCode'), amountUgx: Number(body.amount), seenName: typeof body.seenName === 'string' ? body.seenName : null,
      password: str('password'), code: str('code'), clientKey: typeof body.clientKey === 'string' ? body.clientKey : null, ip, callbackUrl: paymentCallbackUrl(req),
    });
    return r.ok === true ? NextResponse.json({ success: true, purchase: r.purchase }) : bad(r.error, r.status);
  }

  if (action !== 'recheck' && action !== 'not_sent') return bad('Unknown action');
  const target = isReference(body.reference) ? await getWithdrawal(body.reference) : null;
  if (!target || !isPurchase(target.kind)) return bad('Payment not found', 404);
  if (action === 'recheck') {
    const w = await syncWithdrawal(target.reference, 'control', { by: user.id, ip });
    await controlAudit(user.id, `${target.kind}_rechecked`, `${target.kind}:${target.reference}`, { status: w?.status }, ip);
    return NextResponse.json({ success: true, purchase: w });
  }
  const who = await reauthenticate(user, str('password'), str('code'), ip);
  if (who.ok === false) {
    await controlAudit(user.id, 'wallet_change_refused', 'wallet', { action, reason: who.reason }, ip);
    return bad(who.reason, who.status);
  }
  const r = await markNotSent(user, target.reference, ip);
  return r.ok === true ? NextResponse.json({ success: true }) : bad(r.error, r.status);
}
