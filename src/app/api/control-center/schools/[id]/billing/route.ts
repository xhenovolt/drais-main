/**
 * Control Center — a school's billing ledger (Phase 11 / E-6).
 *   GET                                   → invoices (+ paid/outstanding/status) + payments
 *   POST { action:'generate_invoice', plan_code? }
 *   POST { action:'subscribe', plan_code, payment?: { amount?, method?, reference? } }   a plan, its invoice and, when given, the payment
 *   POST { action:'record_payment', invoice_id, amount, method?, reference?, note? }
 *   POST { action:'void_invoice', invoice_id }
 * Read = control session; mutations = billing.manage. Audited.
 */
import { after, NextRequest, NextResponse } from 'next/server';
import { getControlSession, clientIp } from '@/lib/control/auth';
import { denied, schoolInScope, outOfScope } from '@/lib/control/guard';
import { controlCan } from '@/lib/control/permissions';
import { schoolBilling, generateInvoice, recordPayment, subscribeSchool, voidInvoice } from '@/lib/control/billing';
import { query } from '@/lib/control/db';
import { confirmAfterChange } from '@/lib/subscriptions/confirmation';

export const runtime = 'nodejs';

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!controlCan(user, 'billing.view')) return denied('billing.view');
  const { id } = await ctx.params;
  if (!schoolInScope(user, Number(id))) return outOfScope();
  return NextResponse.json({ success: true, ...(await schoolBilling(Number(id))) });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!controlCan(user, 'billing.manage')) return NextResponse.json({ error: 'You do not have permission to manage billing' }, { status: 403 });
  const { id } = await ctx.params;
  if (!schoolInScope(user, Number(id))) return outOfScope();
  const schoolId = Number(id);
  const b = await req.json().catch(() => null);
  const ip = clientIp(req);

  // The invoice is named by the caller, so it must be this school's.
  if (b?.invoice_id != null) {
    const own = await query(`SELECT 1 FROM platform_invoices WHERE id = ? AND school_id = ? LIMIT 1`, [Number(b.invoice_id) || 0, schoolId]).catch(() => []) as any[];
    if (!own.length) return NextResponse.json({ error: 'This school has no such invoice' }, { status: 404 });
  }
  const confirmSms = () => after(() => confirmAfterChange(schoolId, user.id, ip));

  try {
    if (b?.action === 'generate_invoice') {
      const res = await generateInvoice({ schoolId, planCode: b.plan_code ?? null, operatorId: user.id, ip });
      if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 400 });
      return NextResponse.json({ success: true, invoice_id: res.invoiceId });
    }
    if (b?.action === 'record_payment') {
      const res = await recordPayment({
        invoiceId: Number(b.invoice_id), amount: Number(b.amount),
        method: b.method, reference: b.reference, note: b.note, operatorId: user.id, ip,
      });
      if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 400 });
      if (res.newEnd) confirmSms();
      return NextResponse.json({ success: true, paid_in_full: res.paidInFull, new_end: res.newEnd });
    }
    if (b?.action === 'subscribe') {
      if (!controlCan(user, 'schools.edit')) return denied('schools.edit');
      const p = b.payment && typeof b.payment === 'object' ? b.payment : null;
      if (p?.amount != null && !(Number(p.amount) > 0)) return NextResponse.json({ error: 'The amount must be more than zero' }, { status: 400 });
      const res = await subscribeSchool({ schoolId, planCode: String(b.plan_code || '').trim(), payment: p, operatorId: user.id, ip });
      if (res.ok === false) return NextResponse.json({ error: res.reason }, { status: 400 });
      if (res.newEnd) confirmSms();
      return NextResponse.json({ success: true, invoice_id: res.invoiceId, amount: res.amount, paid_in_full: res.paidInFull, new_end: res.newEnd, plan_from: res.planFrom ?? null, warning: res.warning ?? null });
    }
    if (b?.action === 'void_invoice') {
      const res = await voidInvoice(Number(b.invoice_id), user.id, ip);
      if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 400 });
      return NextResponse.json({ success: true });
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Billing action failed' }, { status: 500 });
  }
}
