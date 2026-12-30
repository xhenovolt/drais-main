/**
 * A school's attendance machines and what lets them work.
 *   GET   each machine with its state and reason, claims waiting for a scan, the plan's number of machines, and the fee
 *   POST  { action: 'add' | 'cancel', serial }                 add a machine; a scan on it within 10 minutes links it
 *         { action: 'new_key' | 'drop_key', sn }               its secret address (shown once)
 *         { action: 'pay', sn, expectedUgx, phone | method: 'card', clientKey } the fee for a machine beyond the plan
 * The school comes from the session. Paying is for the people who run the school, the rest for whoever manages machines.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { MACHINE_PATH, feeEnd, type MachineState } from '@/lib/machines/rules';
import { buyMachine, cancelClaim, dropKey, licenses, machineFee, newKey, openClaims, ruleOn, startClaim } from '@/lib/machines/service';
import { paymentCallbackUrl } from '@/lib/payments/callback-url';
import { cardsOn, payWith } from '@/lib/payments/cards';
import { marzConfigured } from '@/lib/payments/marzpay';
import { isOpen } from '@/lib/payments/rules';
import { listPayments, syncPayment } from '@/lib/payments/service';
import { canAny } from '@/lib/rbac/fallback';
import { mayPaySubscription } from '@/lib/subscriptions/access';

export const runtime = 'nodejs';
export const maxDuration = 60;

const mayManage = (s: Parameters<typeof canAny>[0]) => canAny(s, ['attendance.devices.manage'], ['admin']);

export async function GET(req: NextRequest) {
  const s = await getSessionSchoolId(req);
  if (!s) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const [manage, pay] = await Promise.all([mayManage(s), mayPaySubscription(s)]);
  if (!manage && !pay && !(await canAny(s, ['attendance.devices.view'], ['admin']))) return NextResponse.json({ error: 'You do not have access to the machines' }, { status: 403 });
  // First: a fee confirmed just now changes the list below.
  const open = (await listPayments(s.schoolId, 'machine', 5)).filter((p) => isOpen(p.status));
  await Promise.all(open.map((p) => syncPayment(p.reference, 'page').catch((e) => console.error('[machines] payment check failed:', e?.message))));
  const [list, claims, fee, on, cards] = await Promise.all([licenses(s.schoolId), openClaims(s.schoolId), machineFee(), ruleOn(), cardsOn()]);
  // While the rule is off a machine beyond the plan works like any other, so nothing is said or asked about it.
  const shown = (l: MachineState): MachineState => (!on && (l.reason === 'expired' || l.reason === 'fee') ? { state: 'active', reason: null } : l);
  return NextResponse.json({
    success: true, ruleOn: on, canManage: manage, canPay: pay && marzConfigured(), cards, claims, limit: list[0]?.limit ?? null, feeUgx: fee,
    feeUntil: list[0]?.school ? feeEnd(list[0].school) : null,
    machines: list.map((m) => ({ sn: m.sn, name: m.name, location: m.location, lastSeen: m.lastSeen, ...shown(m.license), blockReason: m.license.reason === 'suspended' ? m.blockReason : null, keySet: m.keySet, keyUsed: m.keyUsed, feePaidUntil: m.feePaidUntil })),
  });
}

export async function POST(req: NextRequest) {
  const s = await getSessionSchoolId(req);
  if (!s) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const b = await req.json().catch(() => null) as any;
  const action = String(b?.action ?? '');
  const bad = (error: string, status: number, more: object = {}) => NextResponse.json({ error, ...more }, { status });

  if (action === 'pay') {
    if (!(await mayPaySubscription(s))) return bad('Only the people who run the school can pay for a machine', 403);
    const r = await buyMachine({
      schoolId: s.schoolId, userId: s.userId, sn: b.sn, expectedUgx: Number(b.expectedUgx), phone: typeof b.phone === 'string' ? b.phone : '',
      clientKey: typeof b.clientKey === 'string' ? b.clientKey : null, callbackUrl: paymentCallbackUrl(req), ...payWith(req, b),
    });
    return r.ok === true ? NextResponse.json({ success: true, reference: r.payment.reference, amountUgx: r.payment.amountUgx, payUrl: r.payment.payUrl }) : bad(r.error, r.status, { reference: r.reference });
  }
  if (!['add', 'cancel', 'new_key', 'drop_key'].includes(action)) return bad('Unknown action', 400);
  if (!(await mayManage(s))) return bad('You do not have permission to manage machines', 403);
  const who = { schoolId: s.schoolId, userId: s.userId, ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null };
  if (action === 'cancel') { await cancelClaim(s.schoolId, b.serial); return NextResponse.json({ success: true }); }
  if (action === 'new_key') {
    const r = await newKey({ ...who, sn: b.sn });
    if (r.ok === false) return bad(r.error, r.status);
    return NextResponse.json({ success: true, path: MACHINE_PATH(r.key) }, { headers: { 'cache-control': 'no-store' } });
  }
  const r = action === 'add' ? await startClaim({ ...who, serial: b.serial }) : await dropKey({ ...who, sn: b.sn });
  return r.ok === true ? NextResponse.json({ success: true }) : bad(r.error, r.status);
}
