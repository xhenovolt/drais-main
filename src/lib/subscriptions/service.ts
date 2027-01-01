/**
 * A school's own subscription: what it has, renewing it by mobile money, plan changes that wait for the new period, and
 * reminders. The money itself is handled by src/lib/payments; `deliverSubscription` runs inside its transaction.
 */
import type { Connection } from 'mysql2/promise';
import { getConnection, query } from '@/lib/control/db';
import { ensureBillingSchema } from '@/lib/control/billing';
import { notifyTenantBilling } from '@/lib/control/dunning';
import { getSetting } from '@/lib/control/platform-settings';
import { getPlanByCode, listPlans, type SubscriptionPlan } from '@/lib/control/subscriptions';
import { startPayment, type Payment, type StartResult } from '@/lib/payments/service';
import { sendCentralSMS } from '@/lib/sms/central';
import { normalizeUgPhone } from '@/lib/sms/topup-math';
import { DURATIONS, noticeStage, planStartsNow, renewal, schoolState, today, type Duration, type NoticeStage, type SchoolState } from './rules';
import { ensureSubscriptionSchema } from './schema';

/** Switches on Control Center > Subscriptions. They start off, so nothing changes for schools until they are turned on. */
export const SWITCHES = ['subscription_sms_reminders', 'subscription_stop_expired_sms', 'subscription_sms_confirmation'] as const;
export type Switch = typeof SWITCHES[number];
export const switchOn = async (k: Switch): Promise<boolean> => (await getSetting(k)) === 'on';

const SCHOOL = `SELECT id, name, subscription_plan, subscription_status, subscription_type, subscription_start_date, subscription_end_date, trial_end_date FROM schools`;

/* ── what the school has ──────────────────────────────────────────────── */

export const priceOf = (p: SubscriptionPlan, d: Duration): number | null => ({ month: p.price_month_ugx, term: p.price_term_ugx, year: p.price_year_ugx })[d];

/**
 * The installation fee is charged once, to a school buying for the first time after its free trial. A school that
 * Xhenvolt already set up (it has an end date, a bill or a payment) is never charged it here.
 */
async function installationDue(row: any): Promise<boolean> {
  if (row.subscription_end_date) return false;
  const trialLike = String(row.subscription_status) === 'trial' || String(row.subscription_plan ?? 'trial').toLowerCase() === 'trial';
  if (!trialLike) return false;
  const [seen] = await query(
    `SELECT EXISTS(SELECT 1 FROM subscription_periods WHERE school_id = ?) + EXISTS(SELECT 1 FROM platform_invoices WHERE school_id = ? AND voided = 0) AS n`, [row.id, row.id]) as any[];
  return Number(seen.n) === 0;
}

export interface Offer { duration: Duration; priceUgx: number; startDate: string; endDate: string; planStartsNow: boolean }
export interface PlanView { code: string; name: string; includes: string[]; features: string[]; limits: SubscriptionPlan['limits']; installationUgx: number; offers: Offer[] }
export interface Overview {
  school: string; state: SchoolState; startDate: string | null; planCode: string | null; plan: PlanView | null;
  nextPlan: { name: string; startDate: string } | null; plans: PlanView[];
}

export async function subscriptionOverview(schoolId: number): Promise<Overview | null> {
  await Promise.all([ensureSubscriptionSchema(), ensureBillingSchema()]);
  const row = (await query(`${SCHOOL} WHERE id = ? AND deleted_at IS NULL LIMIT 1`, [schoolId]) as any[])[0];
  if (!row) return null;
  const day = today();
  const state = schoolState(row, day);
  const [plans, install, waiting] = await Promise.all([
    listPlans(), installationDue(row),
    query(`SELECT plan_code, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date FROM subscription_periods WHERE school_id = ? AND plan_applied = 0 ORDER BY id DESC LIMIT 1`, [schoolId]) as Promise<any[]>,
  ]);
  const view = (p: SubscriptionPlan): PlanView => ({
    code: p.code, name: p.name, includes: p.deliverables, features: p.features, limits: p.limits, installationUgx: install ? Math.round(p.installation_fee) : 0,
    offers: (Object.keys(DURATIONS) as Duration[]).flatMap((duration) => {
      const priceUgx = priceOf(p, duration); const time = renewal(state, DURATIONS[duration], day);
      return priceUgx && time ? [{ duration, priceUgx, ...time, planStartsNow: planStartsNow(state, row.subscription_plan, time.startDate, day) }] : [];
    }),
  });
  const own = plans.find((p) => p.code === row.subscription_plan);
  const next = waiting[0] && plans.find((p) => p.code === waiting[0].plan_code);
  return {
    school: row.name, state, startDate: row.subscription_start_date ? new Date(row.subscription_start_date).toISOString().slice(0, 10) : null,
    planCode: row.subscription_plan, plan: own ? view(own) : null,
    nextPlan: next && next.code !== row.subscription_plan ? { name: next.name, startDate: waiting[0].start_date } : null,
    plans: plans.filter((p) => p.is_active && p.currency === 'UGX').map(view).filter((p) => p.offers.length > 0),
  };
}

/** Money received for this school outside the app (cash, bank), recorded by Xhenvolt. */
export async function recordedPayments(schoolId: number): Promise<Array<{ id: number; amountUgx: number; method: string | null; reference: string | null; paidAt: string }>> {
  await ensureBillingSchema();
  return (await query(`SELECT id, amount, method, reference, received_at FROM platform_payments WHERE school_id = ? AND provider_ref IS NULL ORDER BY id DESC LIMIT 20`, [schoolId]) as any[])
    .map((r) => ({ id: Number(r.id), amountUgx: Number(r.amount), method: r.method, reference: r.reference, paidAt: r.received_at }));
}

/* ── buying ───────────────────────────────────────────────────────────── */

export async function buySubscription(i: {
  schoolId: number; userId: number; planCode: string; duration: Duration; expectedUgx: number; phone: string; card?: string | null; clientKey: string | null; callbackUrl: string | null;
}): Promise<StartResult> {
  const o = await subscriptionOverview(i.schoolId);
  const plan = o?.plans.find((p) => p.code === i.planCode);
  const offer = plan?.offers.find((x) => x.duration === i.duration);
  if (!plan || !offer) return { ok: false, status: 400, error: 'That plan is not on sale. Refresh the page and choose again.' };
  const amountUgx = offer.priceUgx + plan.installationUgx;
  if (i.expectedUgx !== amountUgx) return { ok: false, status: 409, error: 'The price has changed. Refresh the page to see the new price.' };
  return startPayment({
    schoolId: i.schoolId, userId: i.userId, purpose: 'subscription', amountUgx, phone: i.phone, card: i.card, clientKey: i.clientKey, callbackUrl: i.callbackUrl,
    description: `DRAIS ${plan.name}, 1 ${i.duration}${plan.installationUgx ? ' and installation' : ''}`,
    item: { planCode: plan.code, planName: plan.name, duration: i.duration, priceUgx: offer.priceUgx, installationUgx: plan.installationUgx },
  });
}

/** Add the paid time. On the payment's own connection: the money and the time are saved together or not at all. */
export async function deliverSubscription(conn: Connection, p: Payment): Promise<void> {
  const { planCode, duration, priceUgx, installationUgx } = p.item as { planCode: string; duration: Duration; priceUgx: number; installationUgx: number };
  const months = DURATIONS[duration];
  if (!planCode || !months) throw new Error('The purchase has no plan or duration');
  const [rows]: any = await conn.query(`${SCHOOL} WHERE id = ? FOR UPDATE`, [p.schoolId]);
  if (!rows[0]) throw new Error(`School ${p.schoolId} no longer exists`);
  const day = today();
  const now = schoolState(rows[0], day);
  // Made open-ended after the payment started: count the paid time from today rather than lose the money.
  const time = renewal(now, months, day) ?? { startDate: day, endDate: null };
  const planNow = planStartsNow(now, rows[0].subscription_plan, time.startDate, day);
  const end = time.endDate ?? '9999-12-31';
  await conn.query(
    `INSERT INTO subscription_periods (school_id, payment_id, plan_code, duration, start_date, end_date, old_end_date, plan_applied) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.schoolId, p.id, planCode, duration, time.startDate, end, now.endDate, planNow || rows[0].subscription_plan === planCode ? 1 : 0],
  );
  // subscription_type 'none' and not 'monthly': elsewhere in DRAIS "monthly" means a free trial.
  await conn.query(
    `UPDATE schools SET subscription_status = 'active', subscription_type = 'none', subscription_plan = IF(?, ?, subscription_plan),
            subscription_start_date = IF(?, ?, COALESCE(subscription_start_date, ?)), subscription_end_date = ?, updated_at = NOW() WHERE id = ?`,
    [planNow ? 1 : 0, planCode, now.state === 'expired' || now.trial ? 1 : 0, day, day, time.endDate, p.schoolId],
  );
  // The same books the operators use, so revenue and "has this school paid before" agree.
  const [inv]: any = await conn.query(
    `INSERT INTO platform_invoices (school_id, plan_code, period_start, period_end, amount, installation_amount, subscription_amount, currency, due_date, paid_at, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'UGX', ?, NOW(), 'Paid online')`,
    [p.schoolId, planCode, time.startDate, time.endDate, p.amountUgx, installationUgx, priceUgx, day],
  );
  await conn.query(
    `INSERT INTO platform_payments (invoice_id, school_id, amount, currency, method, reference, provider_ref) VALUES (?, ?, ?, 'UGX', 'mobile money', ?, ?)`,
    [inv.insertId, p.schoolId, p.amountUgx, p.receiptNo, p.reference],
  );
}

export async function subscriptionReceiptSms(p: Payment, school: string): Promise<string> {
  const row = (await query(`SELECT DATE_FORMAT(end_date, '%d/%m/%Y') AS end_date FROM subscription_periods WHERE payment_id = ? LIMIT 1`, [p.id]) as any[])[0];
  return fit(school, (name) => `${name}: UGX ${p.amountUgx.toLocaleString('en-US')} received. DRAIS ${p.item.planName} is paid until ${row?.end_date ?? 'the new end date'}. Ref ${p.receiptNo}. Thank you - DRAIS`);
}

/** One plain SMS (160 characters): a long school name is cut, the message is not. */
export function fit(school: string, build: (name: string) => string): string {
  let name = school.replace(/[^\x20-\x7E]/g, '').replace(/\s+/g, ' ').trim() || 'Your school';
  while (build(name).length > 160 && name.length > 8) name = name.slice(0, -1).trim();
  return build(name).slice(0, 160);
}

/* ── plans that start with the new period ─────────────────────────────── */

export async function applyDuePlans(): Promise<number> {
  await ensureSubscriptionSchema();
  const due = await query(`SELECT id, school_id, plan_code FROM subscription_periods WHERE plan_applied = 0 AND start_date <= ? ORDER BY id LIMIT 50`, [today()]) as any[];
  let changed = 0;
  for (const d of due) {
    const conn = await getConnection();
    try {
      await conn.beginTransaction();
      const [r]: any = await conn.query(`UPDATE subscription_periods SET plan_applied = 1 WHERE id = ? AND plan_applied = 0`, [d.id]);
      if (r.affectedRows) {
        await conn.query(`UPDATE schools SET subscription_plan = ?, updated_at = NOW() WHERE id = ?`, [d.plan_code, d.school_id]);
        await conn.query(`INSERT INTO control_audit_logs (user_id, action, resource, metadata, ip) VALUES (NULL, 'plan_started', ?, ?, NULL)`, [`schools:${d.school_id}`, JSON.stringify({ plan: d.plan_code, period: Number(d.id) })]);
        changed++;
      }
      await conn.commit();
    } catch (e: any) {
      await conn.rollback().catch(() => undefined);
      console.error(`[subscriptions] could not start plan for school ${d.school_id}:`, e?.message);
    } finally { await conn.end().catch(() => undefined); }
  }
  return changed;
}

/* ── reminders ────────────────────────────────────────────────────────── */

const show = (day: string) => day.split('-').reverse().join('/');
export function noticeText(stage: NoticeStage, s: SchoolState): { title: string; message: string; sms: string } {
  const what = s.trial ? 'free trial' : 'subscription'; const end = show(s.endDate!); const d = s.daysLeft!;
  const left = d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`;
  if (stage === 'ended') return {
    title: `Your DRAIS ${what} has ended`, message: `It ended on ${end}. Everything keeps working for ${s.graceDaysLeft} more day(s). Renew now so that nothing stops.`,
    sms: `your DRAIS ${what} ended on ${end}. Everything works for ${s.graceDaysLeft} more day(s). Sign in to renew.` };
  if (stage === 'expired') return {
    title: 'DRAIS is now read-only for your school', message: `Your ${what} ended on ${end}. You can look at and download your records, but not change them, until you renew.`,
    sms: `your DRAIS ${what} ended on ${end} and changes are now stopped. Your records are safe. Sign in to renew.` };
  if (stage === 'long_expired') return {
    title: 'Your DRAIS account has been inactive for a long time', message: `Your ${what} ended on ${end}. Your records are still kept. Renew, or contact Xhenvolt if you no longer need them.`,
    sms: `your DRAIS ${what} ended on ${end}. Your records are still kept. Sign in to renew or contact Xhenvolt.` };
  return { title: `Your DRAIS ${what} ends ${left}`, message: `It ends on ${end}. Renew early: the new time is added after that date.`,
    sms: `your DRAIS ${what} ends ${left} (${end}). Sign in to renew. The new time is added after that date.` };
}

/** The school's own number, then its administrators', at most three. */
export async function adminPhones(schoolId: number): Promise<string[]> {
  const rows = await query(
    `SELECT phone FROM (SELECT phone, 0 AS o FROM schools WHERE id = ?
       UNION ALL SELECT u.phone, 1 FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.is_active = 1 JOIN roles r ON r.id = ur.role_id
         WHERE u.school_id = ? AND u.deleted_at IS NULL AND u.is_active = 1 AND (r.name LIKE '%admin%' OR r.name LIKE '%head%teacher%' OR r.name LIKE '%director%')) x ORDER BY o`, [schoolId, schoolId]) as any[];
  return [...new Set(rows.map((r) => normalizeUgPhone(r.phone)).filter((p): p is string => !!p))].slice(0, 3);
}

/** Send each reminder that is due, once per end date. Daytime only, because it can send SMS. */
export async function sendDueNotices(nowMs = Date.now()): Promise<{ schools: number; sms: number }> {
  const hour = new Date(nowMs + 3 * 3_600_000).getUTCHours();
  if (hour < 8 || hour >= 20) return { schools: 0, sms: 0 };
  await ensureSubscriptionSchema();
  const bySms = await switchOn('subscription_sms_reminders');
  const rows = await query(`${SCHOOL} WHERE deleted_at IS NULL AND status = 'active'`, []) as any[];
  let schools = 0; let sms = 0;
  for (const row of rows) {
    const s = schoolState(row, today(nowMs)); const stage = noticeStage(s);
    if (!stage) continue;
    try {
      const claim: any = await query(`INSERT IGNORE INTO subscription_notices (school_id, end_date, stage) VALUES (?, ?, ?)`, [row.id, s.endDate, stage]);
      if (!claim?.affectedRows) continue;
      schools++;
      const text = noticeText(stage, s);
      await notifyTenantBilling(Number(row.id), `billing_${stage}`, text.title, text.message, stage === 'in_14' || stage === 'in_7' ? 'medium' : 'high');
      if (!bySms) continue;
      let sent = 0;
      const body = fit(String(row.name ?? ''), (name) => `${name}: ${text.sms}`);
      for (const phone of await adminPhones(Number(row.id))) if ((await sendCentralSMS(phone, body)).success) sent++;
      sms += sent;
      if (sent) await query(`UPDATE subscription_notices SET sms_sent = ? WHERE school_id = ? AND end_date = ? AND stage = ?`, [sent, row.id, s.endDate, stage]);
    } catch (e: any) { console.error(`[subscriptions] reminder failed for school ${row.id}:`, e?.message); }
  }
  return { schools, sms };
}

let noticesAt = 0;
/** For ordinary traffic: plans that are due on every call, reminders at most every half hour. */
export async function subscriptionUpkeep(): Promise<void> {
  await applyDuePlans();
  if (Date.now() - noticesAt < 30 * 60_000) return;
  noticesAt = Date.now();
  await sendDueNotices();
}

/* ── SMS of an expired school ─────────────────────────────────────────── */

const smsStop = new Map<number, { stopped: boolean; until: number }>();
/** Should this school's own messages be held because its subscription expired? On any doubt the message goes out. */
export async function smsStoppedFor(schoolId: number): Promise<boolean> {
  const hit = smsStop.get(schoolId);
  if (hit && hit.until > Date.now()) return hit.stopped;
  try {
    const row = (await switchOn('subscription_stop_expired_sms')) ? (await query(`${SCHOOL} WHERE id = ? LIMIT 1`, [schoolId]) as any[])[0] : null;
    const stopped = !!row && schoolState(row, today()).state === 'expired';
    if (smsStop.size > 5000) smsStop.clear();
    smsStop.set(schoolId, { stopped, until: Date.now() + 60_000 });
    return stopped;
  } catch { return false; }
}

export { getPlanByCode };
