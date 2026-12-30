/**
 * Control Center - every online payment.
 *   GET  ?status&purpose&q&page        the log, with totals
 *   GET  ?reference=                   one payment with its full history
 *   POST { action: 'recheck', reference, providerId? }  ask MarzPay again. providerId is for a payment MarzPay never
 *        gave us an id for; it is used only if MarzPay says that transaction carries this payment's reference.
 *   POST { action: 'cards', on }  offer card payment to schools, or stop (super admin)
 * Nothing here can mark a payment as paid by hand.
 */
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/control/db';
import { controlAudit, clientIp } from '@/lib/control/auth';
import { denied, requireControl } from '@/lib/control/guard';
import { parsePageParams, totalPages } from '@/lib/control/pagination';
import { setSetting } from '@/lib/control/platform-settings';
import { CARD_SWITCH, cardsOn } from '@/lib/payments/cards';
import { ensurePaymentSchema } from '@/lib/payments/schema';
import { syncPayment } from '@/lib/payments/service';
import { isReference, PAYMENT_STATUSES, receiptNumber } from '@/lib/payments/rules';

export const runtime = 'nodejs';
export const maxDuration = 60;

const view = (r: any) => ({
  reference: r.reference, receiptNo: receiptNumber(Number(r.id)), schoolId: Number(r.school_id), school: r.school_name, purpose: r.purpose, description: r.description,
  amountUgx: Number(r.amount_ugx), phone: r.phone_masked, network: r.network, status: r.status, reason: r.failure_reason,
  providerId: r.provider_uuid, providerStatus: r.provider_status, createdAt: r.created_at, paidAt: r.paid_at, receiptSentAt: r.receipt_sent_at, receiptError: r.receipt_error,
});

export async function GET(req: NextRequest) {
  const g = await requireControl(req, 'payments.view');
  if (g.res) return g.res;
  await ensurePaymentSchema();
  const sp = req.nextUrl.searchParams;

  const one = sp.get('reference');
  if (one) {
    const row = (await query(`SELECT p.*, s.name AS school_name FROM online_payments p LEFT JOIN schools s ON s.id = p.school_id WHERE p.reference = ? LIMIT 1`, [one]) as any[])[0];
    if (!row) return NextResponse.json({ error: 'Payment not found' }, { status: 404 });
    const events = await query(`SELECT id, from_status, to_status, source, detail, created_at FROM online_payment_events WHERE payment_id = ? ORDER BY id`, [row.id]) as any[];
    return NextResponse.json({ success: true, payment: view(row), events: events.map((e) => ({ id: Number(e.id), from: e.from_status, to: e.to_status, source: e.source, detail: e.detail, at: e.created_at })) });
  }

  const { page, limit, offset } = parsePageParams(sp.get('page'), sp.get('limit'), { defaultLimit: 50, maxLimit: 200 });
  const cond = ['1 = 1']; const params: any[] = [];
  const status = sp.get('status'); const purpose = sp.get('purpose'); const q = sp.get('q')?.trim();
  if (status && (PAYMENT_STATUSES as readonly string[]).includes(status)) { cond.push('p.status = ?'); params.push(status); }
  if (purpose) { cond.push('p.purpose = ?'); params.push(purpose); }
  if (q) {
    const id = /^(?:DR-)?0*(\d+)$/i.exec(q)?.[1];
    cond.push(`(s.name LIKE ? OR p.reference = ? OR p.provider_uuid = ?${id ? ' OR p.id = ?' : ''})`);
    params.push(`%${q}%`, q, q, ...(id ? [id] : []));
  }
  const from = `FROM online_payments p LEFT JOIN schools s ON s.id = p.school_id WHERE ${cond.join(' AND ')}`;
  const [sum, rows] = await Promise.all([
    query(`SELECT COUNT(*) n, COALESCE(SUM(IF(p.status = 'successful', p.amount_ugx, 0)), 0) paid, COALESCE(SUM(p.status = 'review'), 0) review ${from}`, params) as Promise<any[]>,
    query(`SELECT p.*, s.name AS school_name ${from} ORDER BY p.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]) as Promise<any[]>,
  ]);
  const total = Number(sum[0].n);
  return NextResponse.json({ success: true, payments: rows.map(view), total, page, pages: totalPages(total, limit), paidUgx: Number(sum[0].paid), needReview: Number(sum[0].review), cards: await cardsOn(), superAdmin: g.user.role === 'XHENVOLT_SUPER_ADMIN' });
}

export async function POST(req: NextRequest) {
  const g = await requireControl(req, 'payments.recheck');
  if (g.res) return g.res;
  const body = await req.json().catch(() => null) as any;
  if (body?.action === 'cards') {
    if (g.user.role !== 'XHENVOLT_SUPER_ADMIN') return denied('payments.recheck');
    if (typeof body.on !== 'boolean') return NextResponse.json({ error: 'Choose on or off' }, { status: 400 });
    const old = await cardsOn();
    await setSetting(CARD_SWITCH, body.on ? 'on' : 'off');
    await controlAudit(g.user.id, 'card_payments_changed', `platform_settings:${CARD_SWITCH}`, { old, new: body.on }, clientIp(req));
    return NextResponse.json({ success: true, on: await cardsOn() });
  }
  if (body?.action !== 'recheck' || !isReference(body.reference)) return NextResponse.json({ error: 'Choose a payment to recheck' }, { status: 400 });
  const providerId = typeof body.providerId === 'string' ? body.providerId.trim() : '';
  if (providerId && !isReference(providerId)) return NextResponse.json({ error: 'That is not a MarzPay transaction ID' }, { status: 400 });
  const p = await syncPayment(body.reference, 'control', { force: true, uuidHint: providerId || null });
  if (!p) return NextResponse.json({ error: 'Payment not found' }, { status: 404 });
  await controlAudit(g.user.id, 'payment_rechecked', `online_payment:${p.id}`, { status: p.status, reason: p.failureReason, providerId: providerId || null }, clientIp(req));
  return NextResponse.json({ success: true, status: p.status, reason: p.failureReason, matched: !providerId || p.providerUuid === providerId });
}
