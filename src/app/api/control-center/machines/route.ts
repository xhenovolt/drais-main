/**
 * Control Center - machine licences.
 *   GET   every linked machine with the state the subscription rule gives it (also while the rule is off), scans being
 *         kept for stopped machines, the switch and the fee
 *   POST  { action: 'rule', on } | { action: 'fee', amount }    super admin
 *         { action: 'allow', sn, days } | { action: 'recover', sn }   super admin
 * Blocking and unblocking a machine is on /api/control-center/devices (suspend, activate).
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit } from '@/lib/control/auth';
import { query } from '@/lib/control/db';
import { denied, isScoped, requireControl, schoolInScope } from '@/lib/control/guard';
import { getSetting, setSetting } from '@/lib/control/platform-settings';
import { recoverHeld } from '@/lib/machines/recover';
import { FEE_SETTING, RULE_SWITCH, forgetGates, licenses, machineFee, machineGate, ruleOn, setAllowedUntil } from '@/lib/machines/service';
import { MAX_TOPUP_UGX, MIN_TOPUP_UGX } from '@/lib/sms/topup-math';
import { addDays, today } from '@/lib/subscriptions/rules';

export const runtime = 'nodejs';
export const maxDuration = 90;

export async function GET(req: NextRequest) {
  const g = await requireControl(req, 'devices.view');
  if (g.res) return g.res;
  const [list, on, fee] = await Promise.all([licenses(), ruleOn(), machineFee()]);
  const held = await query(`SELECT device_sn, school_id, SUM(records) AS scans, MIN(received_at) AS since FROM machine_held_uploads WHERE recovered_at IS NULL AND school_id IS NOT NULL GROUP BY device_sn, school_id`, []) as any[];
  const kept = new Map(held.map((h) => [`${h.device_sn}|${h.school_id}`, { scans: Number(h.scans), since: h.since }]));
  return NextResponse.json({
    success: true, ruleOn: on, feeUgx: fee, superAdmin: g.user.role === 'XHENVOLT_SUPER_ADMIN',
    machines: list.filter((m) => (isScoped(g.user) ? m.schoolId != null && schoolInScope(g.user, m.schoolId) : true)).map((m) => ({
      sn: m.sn, name: m.name, schoolId: m.schoolId, school: m.schoolName, lastSeen: m.lastSeen, ...m.license, blockReason: m.blockReason, allowedUntil: m.allowedUntil, feePaidUntil: m.feePaidUntil,
      limit: m.limit, held: kept.get(`${m.sn}|${m.schoolId}`) ?? null,
    })),
  });
}

export async function POST(req: NextRequest) {
  const g = await requireControl(req, 'devices.manage');
  if (g.res) return g.res;
  if (g.user.role !== 'XHENVOLT_SUPER_ADMIN') return denied('devices.manage');
  const b = await req.json().catch(() => null) as any; const ip = clientIp(req);
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
  const audit = (action: string, resource: string, meta: Record<string, unknown>) => controlAudit(g.user.id, action, resource, meta, ip);

  if (b?.action === 'rule') {
    if (typeof b.on !== 'boolean') return bad('Choose on or off');
    const old = await ruleOn();
    await setSetting(RULE_SWITCH, b.on ? 'on' : 'off');
    forgetGates();
    await audit('machine_rule_changed', `platform_settings:${RULE_SWITCH}`, { old, new: b.on });
    return NextResponse.json({ success: true, on: await ruleOn() });
  }
  if (b?.action === 'fee') {
    const n = b.amount === null ? null : Number(b.amount);
    if (n !== null && (!Number.isInteger(n) || n < MIN_TOPUP_UGX || n > MAX_TOPUP_UGX)) return bad(`The fee must be between UGX ${MIN_TOPUP_UGX.toLocaleString('en-US')} and UGX ${MAX_TOPUP_UGX.toLocaleString('en-US')}`);
    const old = await getSetting(FEE_SETTING);
    await setSetting(FEE_SETTING, n === null ? null : String(n));
    await audit('machine_fee_changed', `platform_settings:${FEE_SETTING}`, { old: Number(old) || null, new: n });
    return NextResponse.json({ success: true, feeUgx: await machineFee() });
  }

  const m = (await licenses()).find((x) => x.sn === String(b?.sn ?? ''));
  if (!m) return bad('Machine not found', 404);
  if (b.action === 'allow') {
    const days = Number(b.days);
    if (!Number.isInteger(days) || days < 0 || days > 365) return bad('Choose between 1 and 365 days, or 0 to stop allowing it');
    if (m.schoolId == null) return bad('Assign this machine to a school first', 409);
    const until = days ? addDays(today(), days) : null;
    const old = await setAllowedUntil(m.sn, until);
    await audit(days ? 'machine_allowed' : 'machine_allowance_ended', `devices:${m.sn}`, { schoolId: m.schoolId, old, new: until, reason: typeof b.reason === 'string' ? b.reason.slice(0, 255) : null });
    return NextResponse.json({ success: true, until });
  }
  if (b.action === 'recover') {
    if (m.schoolId == null) return bad('Assign this machine to a school first', 409);
    if (!(await machineGate(m.sn)).allowed && m.license.state !== 'active') return bad('This machine is still stopped. Its scans can be brought back once it is active again.', 409);
    const r = await recoverHeld(m.schoolId, m.sn, g.user.id);
    await audit('machine_scans_recovered', `devices:${m.sn}`, { schoolId: m.schoolId, ...r });
    return NextResponse.json({ success: true, ...r });
  }
  return bad('Unknown action');
}
