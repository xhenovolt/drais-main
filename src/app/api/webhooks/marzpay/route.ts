/**
 * MarzPay callback: money in (collection.*), withdrawals (disbursement.*) and bills (bill_payment.*).
 * Airtime and data have no callback: they are looked up.
 *
 * A callback body is NEVER trusted to deliver anything. It is only a nudge: we find our payment by the reference
 * and then ask MarzPay directly (authenticated) what really happened (syncPayment). If a signing secret is
 * configured and a signature is present it must be valid, which also blocks junk. Returns 200 for anything
 * we handled or don't recognise so MarzPay stops retrying; 401 only for a bad signature.
 */
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { marzConfig, readPayout, readPurchase, readTransaction, verifyWebhookSignature } from '@/lib/payments/marzpay';
import { getPayment, syncPayment } from '@/lib/payments/service';
import { syncWithdrawal, withdrawalFor } from '@/lib/wallet/service';
import { syncTopup } from '@/lib/sms/topup';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const cfg = marzConfig();
  if (!cfg) return NextResponse.json({ error: 'Not configured' }, { status: 503 });

  const raw = await req.text();
  if (cfg.webhookSecret) {
    const v = verifyWebhookSignature(raw, req.headers.get('x-marzpay-signature'), cfg.webhookSecret, Date.now(), req.headers.get('x-marzpay-timestamp'));
    if (v === 'invalid') return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    // 'unsigned' is tolerated: safety comes from the authenticated lookup below, not from this header.
  }

  let body: any = null;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ success: true, ignored: 'not json' }); }
  const event = String(body?.event_type ?? '');
  if (event.startsWith('disbursement.') || event.startsWith('bill_payment.')) {
    const payout = event.startsWith('bill') ? readPurchase(body) : readPayout(body);
    const ours = await withdrawalFor(payout.uuid ? [...payout.refs, payout.uuid] : payout.refs);
    if (!ours) return NextResponse.json({ success: true, ignored: 'unknown withdrawal' });
    const w = await syncWithdrawal(ours, 'callback', { uuidHint: payout.uuid });
    return NextResponse.json({ success: true, status: w?.status });
  }
  const tx = readTransaction(body);
  const reference = tx.reference && /^[0-9a-fA-F-]{36}$/.test(tx.reference) ? tx.reference : null;
  if (!reference) return NextResponse.json({ success: true, ignored: 'no reference' });

  if (await getPayment(reference)) {
    // The id in the body is only a hint for payments whose start got no answer; MarzPay must confirm it is this payment.
    // An error here answers 500, so MarzPay tries again.
    const p = await syncPayment(reference, 'callback', { force: true, uuidHint: tx.uuid });
    return NextResponse.json({ success: true, status: p?.status });
  }

  // SMS purchases started before the shared payment service.
  const row = ((await query(`SELECT id FROM sms_topups WHERE reference = ? LIMIT 1`, [reference])) as any[])[0];
  if (!row) return NextResponse.json({ success: true, ignored: 'unknown reference' });

  const r = await syncTopup(Number(row.id));
  return NextResponse.json({ success: true, status: r.status });
}
