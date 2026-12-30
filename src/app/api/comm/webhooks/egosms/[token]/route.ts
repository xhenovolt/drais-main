/**
 * EgoSMS delivery reports. EgoSMS does not sign them, so the address holds a secret token, as their docs advise.
 * Control Center -> SMS Providers shows the full address to paste into EgoSMS under Settings > API Settings.
 * Without the right token nothing is read or written.
 */
import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { query } from '@/lib/db';
import { providerWebhookToken } from '@/lib/sms/providers';
import { readEgoSmsReport } from '@/lib/sms/egosms';
import { applyDeliveryReport } from '@/lib/sms/delivery-report';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  const given = Buffer.from((await context.params).token); const expected = Buffer.from(providerWebhookToken('egosms'));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const raw = await req.text();
  let body: unknown = null;
  try { body = raw.length <= 10_000 ? JSON.parse(raw) : null; } catch { /* answered below */ }
  const report = readEgoSmsReport(body);
  if (!report) return NextResponse.json({ error: 'Not a delivery report' }, { status: 400 });

  const applied = await applyDeliveryReport({ messageId: report.messageId, state: report.state, provider: 'egosms', providerStatus: report.status, reason: report.state === 'failed' ? report.status : null });
  const provider = ((await query(`SELECT id FROM sms_provider_configs WHERE provider_type = 'egosms' LIMIT 1`, []).catch(() => [])) as any[])[0];
  await query(
    `INSERT INTO sms_provider_operations (provider_id, provider_type, operation, success, provider_message_id, recipient_phone, error_message, metadata_json) VALUES (?, 'egosms', 'delivery_report', ?, ?, ?, ?, ?)`,
    [provider?.id ?? null, report.state === 'delivered' ? 1 : 0, report.messageId, report.number, report.state === 'failed' ? report.status : null, JSON.stringify({ state: report.state, status: report.status, deliveredAt: report.at, updated: applied.updated })],
  ).catch(() => undefined);
  return NextResponse.json({ success: true });
}
