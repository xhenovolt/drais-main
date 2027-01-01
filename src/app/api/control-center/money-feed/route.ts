/**
 * Control Center - the money that moved through DRAIS, for the company's books in Jeton.
 *   GET ?from=YYYY-MM-DD&after=<next>&now=1
 *     { items, next }          movements since a day, 1000 of each kind at a time; `next` is null on the last page
 *     { sms, now } with now=1  SMS sent per month with our cost, and what MarzPay holds at this moment
 * Changes nothing. Needs every money permission, and is never given to an operator limited to some schools: half of the
 * money would look like a mistake in the books.
 */
import { NextRequest, NextResponse } from 'next/server';
import { denied, isScoped, requireControl } from '@/lib/control/guard';
import { controlCan } from '@/lib/control/permissions';
import { moneyFeed, moneyNow, readCursor, smsUsed } from '@/lib/control/money-feed';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const g = await requireControl(req, 'wallet.view');
  if (g.res) return g.res;
  for (const p of ['payments.view', 'billing.view']) if (!controlCan(g.user, p)) return denied(p);
  if (isScoped(g.user)) return NextResponse.json({ error: 'You may see only some schools, so DRAIS cannot give you all the money.' }, { status: 403 });
  const sp = req.nextUrl.searchParams; const from = sp.get('from') ?? ''; const after = readCursor(sp.get('after'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || Number.isNaN(Date.parse(from)) || !after) return NextResponse.json({ error: 'Choose the first day' }, { status: 400 });
  const [feed, sms, now] = await Promise.all([moneyFeed(from, after), sp.get('now') ? smsUsed(from) : null, sp.get('now') ? moneyNow() : null]);
  return NextResponse.json({ success: true, ...feed, sms, now });
}
