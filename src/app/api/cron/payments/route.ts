/**
 * GET /api/cron/payments - check open mobile money payments and send receipts still owed.
 * For an outside scheduler (every few minutes). Needs CRON_SECRET, in the x-cron-secret header or as a Bearer token.
 * Without a scheduler the same check runs on machine heartbeats and in the daily job.
 */
import { NextRequest, NextResponse } from 'next/server';
import { reconcilePayments } from '@/lib/payments/service';
import { reconcileWithdrawals } from '@/lib/wallet/service';
import { subscriptionUpkeep } from '@/lib/subscriptions/service';
import { finishOldTopups } from '@/lib/sms/topup';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  const given = req.headers.get('x-cron-secret') || req.headers.get('authorization')?.replace(/^Bearer /, '');
  if (!expected || given !== expected) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const result = await reconcilePayments(50);
  await subscriptionUpkeep().catch((e) => console.error('[subscriptions] upkeep failed:', e?.message));
  return NextResponse.json({ success: true, ...result, withdrawalsChecked: await reconcileWithdrawals(), oldTopupsCredited: await finishOldTopups() });
}
