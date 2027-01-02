/**
 * Control Center - every school's subscription.
 *   GET   state, end date, plan, waiting plan, what it last paid; and the switches
 *   POST  { switch, on }  super admin only: SMS reminders, stopping the SMS of expired schools, and the SMS that confirms a subscription
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit } from '@/lib/control/auth';
import { ensureBillingSchema } from '@/lib/control/billing';
import { query } from '@/lib/control/db';
import { denied, requireControl, schoolInScope } from '@/lib/control/guard';
import { setSetting } from '@/lib/control/platform-settings';
import { ensurePaymentSchema } from '@/lib/payments/schema';
import { billingBySchool, perMonth, schoolState, today, LONG_EXPIRED_DAYS } from '@/lib/subscriptions/rules';
import { ensureSubscriptionSchema } from '@/lib/subscriptions/schema';
import { SWITCHES, switchOn, type Switch } from '@/lib/subscriptions/service';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const g = await requireControl(req, 'plans.view');
  if (g.res) return g.res;
  await Promise.all([ensureSubscriptionSchema(), ensurePaymentSchema(), ensureBillingSchema()]);
  const rows = await query(
    `SELECT s.id, s.name, s.subscription_plan, s.subscription_status, s.subscription_end_date, s.trial_end_date, p.name AS plan_name, IF(p.currency = 'UGX', p.price, NULL) AS price, p.billing_cycle,
            b.billed, b.period_start AS billed_from, b.period_end AS billed_to,
            (SELECT MAX(o.paid_at) FROM online_payments o WHERE o.school_id = s.id AND o.purpose = 'subscription' AND o.status = 'successful') AS last_paid,
            (SELECT w.plan_code FROM subscription_periods w WHERE w.school_id = s.id AND w.plan_applied = 0 ORDER BY w.id DESC LIMIT 1) AS next_plan
       FROM schools s LEFT JOIN subscription_plans p ON p.code = s.subscription_plan
       LEFT JOIN (SELECT i.school_id, i.plan_code, i.period_start, i.period_end, IF(i.subscription_amount > 0, i.subscription_amount, GREATEST(0, i.amount - COALESCE(i.installation_amount, 0))) AS billed
                    FROM platform_invoices i JOIN (SELECT school_id, MAX(id) AS id FROM platform_invoices WHERE voided = 0 AND currency = 'UGX' AND period_end IS NOT NULL GROUP BY school_id) n ON n.id = i.id) b ON b.school_id = s.id AND b.plan_code = s.subscription_plan
      WHERE s.deleted_at IS NULL AND (s.status IS NULL OR s.status <> 'archived') ORDER BY s.name`, []) as any[];
  // What each school paid for and still owes, for the company reports in Jeton.
  const billing = billingBySchool(await query(
    `SELECT i.id, i.school_id, i.period_start, i.period_end, i.amount, i.due_date, i.paid_at, COALESCE(p.paid, 0) AS paid
       FROM platform_invoices i LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM platform_payments GROUP BY invoice_id) p ON p.invoice_id = i.id
      WHERE i.voided = 0 AND i.currency = 'UGX' ORDER BY i.id`, []) as any[]);
  const day = today();
  const on = await Promise.all(SWITCHES.map(switchOn));
  return NextResponse.json({
    success: true, switches: Object.fromEntries(SWITCHES.map((k, i) => [k, on[i]])),
    schools: rows.filter((r) => schoolInScope(g.user, r.id)).map((r) => {
      const s = schoolState(r, day);
      return {
        id: Number(r.id), name: r.name, plan: r.plan_name ?? r.subscription_plan, nextPlan: r.next_plan && r.next_plan !== r.subscription_plan ? r.next_plan : null, lastPaid: r.last_paid, perMonth: perMonth(r), ...(billing.get(Number(r.id)) ?? { periods: [], paid: 0, owes: [] }), ...s,
        longExpired: s.state === 'expired' && s.daysLeft != null && -s.daysLeft >= LONG_EXPIRED_DAYS,
      };
    }),
  });
}

export async function POST(req: NextRequest) {
  const g = await requireControl(req, 'plans.view');
  if (g.res) return g.res;
  if (g.user.role !== 'XHENVOLT_SUPER_ADMIN') return denied('plans.edit');
  const b = await req.json().catch(() => null) as any;
  if (!SWITCHES.includes(b?.switch) || typeof b.on !== 'boolean') return NextResponse.json({ error: 'Unknown switch' }, { status: 400 });
  const key = b.switch as Switch; const old = await switchOn(key);
  await setSetting(key, b.on ? 'on' : 'off');
  await controlAudit(g.user.id, 'subscription_switch_changed', `platform_settings:${key}`, { old, new: b.on }, clientIp(req));
  return NextResponse.json({ success: true, on: await switchOn(key) });
}
