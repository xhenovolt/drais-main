/**
 * School operations view (Control Center).
 * GET  → everything needed to answer "is this school operating normally?"
 * POST → { action: 'set_module', module_code, enabled } — feature management
 *        (super-admin only, reuses the existing school_modules registry).
 */
import { after, NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/control/db';
import { getControlSession, controlAudit, clientIp } from '@/lib/control/auth';
import { denied, schoolInScope, outOfScope } from '@/lib/control/guard';
import { fromJeton } from '@/lib/control/jeton';
import { controlCan } from '@/lib/control/permissions';
import { MODULE_CATALOG, isModuleCode, getSchoolModuleStatus, setSchoolModule } from '@/lib/school-modules';
import { dayOf } from '@/lib/subscriptions/rules';
import { getPlanByCode, assignPlanToSchool, changeSchoolSubscription, extendSchool, renewSchool, schoolUsage, usageAgainst } from '@/lib/control/subscriptions';
import { schoolFootprint, hardDeleteSchool } from '@/lib/control/school-hard-delete';
import { getSchoolEntitlements } from '@/lib/entitlements';
import { changeDetails, readDetails, schoolHistory } from '@/lib/control/school-record';
import { confirmAfterChange, confirmationOf, sendConfirmation } from '@/lib/subscriptions/confirmation';

export const runtime = 'nodejs';

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!controlCan(user, 'schools.view')) return denied('schools.view');
  const { id } = await ctx.params;
  const schoolId = Number(id);
  if (!schoolInScope(user, schoolId)) return outOfScope();

  const schools = (await query(
    // No deleted_at filter — an operator must be able to view a soft-deleted /
    // archived school in order to restore it.
    `SELECT id, name, short_code, status, subscription_plan, subscription_status,
            subscription_end_date, district, country, email, phone, created_at, deleted_at
       FROM schools WHERE id = ? LIMIT 1`, [schoolId],
  )) as any[];
  if (!schools[0]) return NextResponse.json({ error: 'School not found' }, { status: 404 });

  const list = async (sql: string, params: any[] = [schoolId]) =>
    (await query(sql, params).catch(() => [])) as any[];

  const entitlements = await getSchoolEntitlements(schoolId).catch(() => null);

  const [devices, punches24, todayCounts, clock, smsRecent, moduleRows, syncEvents, recentPunches] = await Promise.all([
    list(`SELECT sn, device_name, device_type, is_online, last_seen, lan_ip FROM devices WHERE school_id = ?`),
    list(`SELECT COUNT(*) n FROM attendance_raw_events WHERE school_id = ? AND punch_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)`),
    list(`SELECT role_type, status, COUNT(*) n FROM attendance_records WHERE school_id = ? AND attendance_date = CURDATE() GROUP BY role_type, status`),
    list(`SELECT device_sn, confidence, status, likely_cause FROM device_clock_health WHERE school_id = ? AND local_date = CURDATE()`),
    list(`SELECT status, COUNT(*) n FROM notification_outbox WHERE school_id = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 48 HOUR) GROUP BY status`),
    getSchoolModuleStatus(schoolId).catch(() => []),
    list(`SELECT source, COUNT(*) n, MAX(ingested_at) latest FROM attendance_raw_events
           WHERE school_id = ? AND ingested_at >= DATE_SUB(NOW(), INTERVAL 7 DAY) GROUP BY source`),
    // Recent activity — the last punches, with a resolved name where matched.
    // Read-only platform view: see a school operating WITHOUT impersonating it.
    list(`SELECT e.punch_at, e.role_type, e.device_sn, e.matched, e.device_user_id,
                 COALESCE(NULLIF(TRIM(CONCAT_WS(' ', p.first_name, p.last_name)), ''), NULL) AS who
            FROM attendance_raw_events e
            LEFT JOIN people p ON p.id = e.person_id
           WHERE e.school_id = ?
           ORDER BY e.punch_at DESC LIMIT 15`),
  ]);

  // Plan + usage (P5) — the school's plan limits vs its current usage.
  const plan = schools[0].subscription_plan ? await getPlanByCode(schools[0].subscription_plan).catch(() => null) : null;
  const usage = await schoolUsage(schoolId).catch(() => null);
  const planUsage = plan && usage ? usageAgainst(plan.limits, usage) : null;

  const quiet = <T,>(p: Promise<T>) => p.catch((e) => { console.error(`[control] school ${schoolId}:`, e?.message); return null; });
  const [confirmation, history] = await Promise.all([quiet(confirmationOf(schoolId)), quiet(schoolHistory(schoolId, controlCan(user, 'billing.view')))]);

  await controlAudit(user.id, 'viewed_school', `schools:${schoolId}`, { name: schools[0].name }, clientIp(req));
  return NextResponse.json({
    success: true,
    school: schools[0],
    plan,
    plan_usage: planUsage,
    confirmation,
    history,
    devices,
    punches_24h: Number(punches24[0]?.n || 0),
    attendance_today: todayCounts,
    clock_health_today: clock,
    sms_48h: smsRecent,
    sync_events_7d: syncEvents,
    // Names of learners stay in DRAIS.
    recent_punches: fromJeton(req) ? [] : recentPunches,
    modules: {
      catalog: MODULE_CATALOG.map(m => ({ code: m.code, label: m.label, description: m.description })),
      enabled: moduleRows,
    },
    // Phase 6 — plan, usage against limits, module state and the plan-feature
    // gap in one payload, so an operator can answer "what does this school
    // have, and what are they near?" without cross-referencing three screens.
    entitlements,
  });
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { id } = await ctx.params;
  const schoolId = Number(id);
  if (!schoolInScope(user, schoolId)) return outOfScope();
  const b = await req.json().catch(() => null);
  // RBAC (E-4): permanent delete needs its own permission; all other school
  // mutations need schools.manage (operator+).
  const need = b?.action === 'hard_delete' ? 'schools.hard_delete'
    : ['archive', 'soft_delete', 'restore'].includes(b?.action) ? 'schools.delete' : 'schools.edit';
  if (!controlCan(user, need)) return NextResponse.json({ error: 'You do not have permission for this action' }, { status: 403 });

  if (b?.action === 'set_module') {
    if (!isModuleCode(b.module_code)) return NextResponse.json({ error: 'Unknown module code' }, { status: 400 });
    await setSchoolModule({ schoolId, moduleCode: b.module_code, isEnabled: !!b.enabled });
    await controlAudit(user.id, 'feature_toggled', `schools:${schoolId}`,
      { module: b.module_code, enabled: !!b.enabled }, clientIp(req));
    return NextResponse.json({ success: true });
  }

  // ── The school's own details. Only what was sent is changed ──
  if (b?.action === 'set_details') {
    const r = readDetails(b);
    if (r.ok === false) return NextResponse.json({ error: r.reason }, { status: 400 });
    const saved = await changeDetails(schoolId, r.set, user.id, clientIp(req));
    return saved.ok === true ? NextResponse.json({ success: true, changed: saved.changed }) : NextResponse.json({ error: saved.reason }, { status: 404 });
  }

  // ── The SMS that confirms the subscription, sent or tried again by hand ──
  if (b?.action === 'send_confirmation') {
    const r = await sendConfirmation(schoolId, user.id, clientIp(req), true);
    return r.ok === true ? NextResponse.json({ success: true }) : NextResponse.json({ error: r.reason }, { status: 400 });
  }

  // ── Assign a catalog subscription plan to this school (P5) ──
  if (b?.action === 'assign_plan') {
    const code = String(b.plan_code || '').trim();
    if (!code) return NextResponse.json({ error: 'plan_code is required' }, { status: 400 });
    const res = await assignPlanToSchool(schoolId, code, user.id, clientIp(req));
    if (res.ok === false) return NextResponse.json({ error: res.reason }, { status: 400 });
    after(() => confirmAfterChange(schoolId, user.id, clientIp(req)));
    return NextResponse.json({ success: true, plan: res.plan, ends: (res as any).ends });
  }

  // ── Renew the current plan for another billing cycle (lifts auto-suspend) ──
  if (b?.action === 'renew') {
    const res = await renewSchool(schoolId, user.id, clientIp(req));
    if (res.ok === false) return NextResponse.json({ error: res.reason }, { status: 400 });
    after(() => confirmAfterChange(schoolId, user.id, clientIp(req)));
    return NextResponse.json({ success: true, ends: res.ends });
  }

  // ── Suspend / activate a school (operate without its credentials) ──
  if (b?.action === 'set_status') {
    const status = ['active', 'suspended'].includes(b.status) ? b.status : null;
    if (!status) return NextResponse.json({ error: "status must be 'active' or 'suspended'" }, { status: 400 });
    const before = ((await query(`SELECT status FROM schools WHERE id = ? LIMIT 1`, [schoolId])) as any[])[0]?.status ?? null;
    await query(`UPDATE schools SET status = ?, updated_at = NOW() WHERE id = ?`, [status, schoolId]);
    await controlAudit(user.id, status === 'suspended' ? 'school_suspended' : 'school_activated', `schools:${schoolId}`,
      { from: before, to: status, reason: b.reason ?? null }, clientIp(req));
    return NextResponse.json({ success: true, status });
  }

  // ── Lifecycle: archive / soft-delete / restore (data is never hard-deleted) ──
  if (b?.action === 'archive') {
    await query(`UPDATE schools SET status = 'archived', updated_at = NOW() WHERE id = ?`, [schoolId]);
    await controlAudit(user.id, 'school_archived', `schools:${schoolId}`, { reason: b.reason ?? null }, clientIp(req));
    return NextResponse.json({ success: true, status: 'archived' });
  }
  if (b?.action === 'soft_delete') {
    await query(`UPDATE schools SET deleted_at = NOW(), updated_at = NOW() WHERE id = ?`, [schoolId]);
    await controlAudit(user.id, 'school_deleted', `schools:${schoolId}`, { reason: b.reason ?? null }, clientIp(req));
    return NextResponse.json({ success: true, deleted: true });
  }
  if (b?.action === 'restore') {
    await query(`UPDATE schools SET deleted_at = NULL, status = 'active', updated_at = NOW() WHERE id = ?`, [schoolId]);
    await controlAudit(user.id, 'school_restored', `schools:${schoolId}`, null, clientIp(req));
    return NextResponse.json({ success: true, status: 'active' });
  }

  // ── Permanent (hard) delete — irreversible; heavily guarded ──
  if (b?.action === 'footprint') {
    return NextResponse.json({ success: true, footprint: await schoolFootprint(schoolId) });
  }
  if (b?.action === 'hard_delete') {
    const res = await hardDeleteSchool({
      schoolId, confirmName: String(b.confirm_name || ''), force: b.force === true,
      operatorId: user.id, ip: clientIp(req),
    });
    if (res.ok === false) return NextResponse.json({ error: res.reason }, { status: 400 });
    return NextResponse.json({ success: true, ...res });
  }

  // ── Subscription / license management ──
  if (b?.action === 'set_subscription') {
    const plan = b.plan ? String(b.plan).slice(0, 40) : null;
    const subStatus = b.subscription_status ? String(b.subscription_status).slice(0, 40) : null;
    const endDate = b.subscription_end_date ? String(b.subscription_end_date).slice(0, 10) : null;
    if (endDate && !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return NextResponse.json({ error: 'subscription_end_date must be YYYY-MM-DD' }, { status: 400 });
    if (endDate && Number.isNaN(Date.parse(endDate))) return NextResponse.json({ error: 'That date does not exist' }, { status: 400 });
    if (subStatus && !['trial', 'active', 'expired'].includes(subStatus)) return NextResponse.json({ error: 'Choose trial, active or expired' }, { status: 400 });
    if (plan && !(await getPlanByCode(plan)) && plan.toLowerCase() !== 'trial') return NextResponse.json({ error: 'Unknown plan' }, { status: 400 });
    const r = await changeSchoolSubscription(schoolId, 'subscription_updated', user.id, clientIp(req), (row, _s, day) => {
      const set: Record<string, string> = {};
      if (plan) set.subscription_plan = plan;
      if (endDate) set.subscription_end_date = endDate;
      if (subStatus) set.subscription_status = subStatus;
      // A new end date on an expired school means it may work again.
      if (endDate && endDate >= day && endDate !== dayOf(row.subscription_end_date) && row.subscription_status === 'expired' && (!subStatus || subStatus === 'expired')) set.subscription_status = 'active';
      return { set, cancelWaitingPlan: !!plan && plan !== row.subscription_plan };
    });
    return r.ok === true ? NextResponse.json({ success: true, ends: r.ends }) : NextResponse.json({ error: r.reason }, { status: 400 });
  }

  // ── Extend the trial/subscription by N days (quick action) ──
  if (b?.action === 'extend_days') {
    const days = Math.floor(Number(b.days));
    if (!(days >= 1 && days <= 3650)) return NextResponse.json({ error: 'days must be between 1 and 3650' }, { status: 400 });
    const r = await extendSchool(schoolId, days, user.id, clientIp(req));
    return r.ok === true ? NextResponse.json({ success: true, subscription_end_date: r.ends }) : NextResponse.json({ error: r.reason }, { status: 400 });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
