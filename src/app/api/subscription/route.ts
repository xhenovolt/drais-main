/**
 * GET  /api/subscription  this school's plan, dates and days left; for the people who run the school also prices and payments.
 * POST /api/subscription  { planCode, duration, expectedUgx, phone, clientKey } start paying: the payer gets a mobile money prompt.
 *
 * Works while the subscription is expired, because this is how a school gets out of that. The school comes from the
 * session, the price from the database. Progress is then followed on GET /api/payments/:reference.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { paymentCallbackUrl } from '@/lib/payments/callback-url';
import { cardsOn, payWith } from '@/lib/payments/cards';
import { marzConfigured } from '@/lib/payments/marzpay';
import { isOpen } from '@/lib/payments/rules';
import { listPayments, syncPayment } from '@/lib/payments/service';
import { mayPaySubscription } from '@/lib/subscriptions/access';
import { isDuration } from '@/lib/subscriptions/rules';
import { buySubscription, recordedPayments, subscriptionOverview } from '@/lib/subscriptions/service';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const s = await getSessionSchoolId(req);
  if (!s) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const canPay = await mayPaySubscription(s);
  if (canPay) {
    // First: a payment confirmed just now changes the dates below.
    const open = (await listPayments(s.schoolId, 'subscription', 5)).filter((p) => isOpen(p.status));
    await Promise.all(open.map((p) => syncPayment(p.reference, 'page').catch((e) => console.error('[subscription] check failed:', e?.message))));
  }
  const o = await subscriptionOverview(s.schoolId);
  if (!o) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!canPay) return NextResponse.json({ success: true, canPay, configured: marzConfigured(), ...o, plan: o.plan && { ...o.plan, offers: [], installationUgx: 0 }, plans: [], payments: [], recorded: [] });
  const [payments, recorded, cards] = await Promise.all([listPayments(s.schoolId, 'subscription', 50), recordedPayments(s.schoolId), cardsOn()]);
  return NextResponse.json({
    success: true, canPay, configured: marzConfigured(), cards, ...o, recorded,
    payments: payments.map((p) => ({ reference: p.reference, receiptNo: p.receiptNo, planName: p.item.planName ?? '', duration: p.item.duration ?? null, amountUgx: p.amountUgx, status: p.status, phone: p.phoneMasked, reason: p.failureReason, createdAt: p.createdAt, paidAt: p.paidAt })),
  });
}

export async function POST(req: NextRequest) {
  const s = await getSessionSchoolId(req);
  if (!s) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!(await mayPaySubscription(s))) return NextResponse.json({ error: 'Only the people who run the school can pay for the subscription' }, { status: 403 });
  const b = await req.json().catch(() => null) as any;
  if (typeof b?.planCode !== 'string' || !isDuration(b?.duration)) return NextResponse.json({ error: 'Choose a plan and how long to pay for' }, { status: 400 });
  const r = await buySubscription({
    schoolId: s.schoolId, userId: s.userId, planCode: b.planCode, duration: b.duration, expectedUgx: Number(b.expectedUgx),
    phone: typeof b.phone === 'string' ? b.phone : '', clientKey: typeof b.clientKey === 'string' ? b.clientKey : null, callbackUrl: paymentCallbackUrl(req), ...payWith(req, b),
  });
  if (r.ok === false) return NextResponse.json({ error: r.error, reference: r.reference }, { status: r.status });
  return NextResponse.json({ success: true, reference: r.payment.reference, amountUgx: r.payment.amountUgx, payUrl: r.payment.payUrl });
}
