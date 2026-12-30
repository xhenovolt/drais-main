/**
 * GET /api/payments/:reference - one online payment of this school. While it is open this asks MarzPay for the
 * truth and delivers what was bought if it was really paid, so the page works even when the callback cannot reach us.
 * A school sees only its own payments; any other looks like "not found".
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { canAny } from '@/lib/rbac/fallback';
import { mayPaySubscription } from '@/lib/subscriptions/access';
import { query } from '@/lib/db';
import { getPayment, syncPayment } from '@/lib/payments/service';
import { isReference } from '@/lib/payments/rules';

export const runtime = 'nodejs';
export const maxDuration = 60;
type Ctx = { params: Promise<{ reference: string }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const s = await getSessionSchoolId(req);
  if (!s) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { reference } = await ctx.params;
  const own = isReference(reference) ? await getPayment(reference, s.schoolId) : null;
  if (!own) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const may = own.purpose === 'subscription' || own.purpose === 'machine' ? await mayPaySubscription(s) : await canAny(s, ['comm.settings.manage', 'comm.dispatch.send'], ['admin']);
  if (!may) return NextResponse.json({ error: 'Only a school administrator can view payments' }, { status: 403 });

  // If the check fails, show what we know; the scheduled check tries again.
  const p = (await syncPayment(reference, 'page').catch((e) => { console.error('[payments] check failed:', e?.message); return null; })) ?? own;
  const school = (await query(`SELECT name FROM schools WHERE id = ? LIMIT 1`, [s.schoolId]))[0];
  return NextResponse.json({
    success: true, reference: p.reference, status: p.status, purpose: p.purpose, description: p.description, item: p.item,
    amountUgx: p.amountUgx, phone: p.phoneMasked, network: p.network, payUrl: p.payUrl, reason: p.failureReason,
    createdAt: p.createdAt, paidAt: p.paidAt, receiptNo: p.receiptNo, providerId: p.providerUuid, school: school?.name ?? '',
  });
}
