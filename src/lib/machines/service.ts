/**
 * Which attendance machines may count scans, adding one to a school, the extra machine fee, and bringing back scans
 * that were kept while a machine was stopped.
 *
 * `machineGate` is the one question every way in for scans asks. If it cannot be answered (database trouble), the
 * machine is let through: losing a school's attendance is worse than counting a day too many.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Connection } from 'mysql2/promise';
import { AuditAction, logAudit } from '@/lib/audit';
import { query } from '@/lib/control/db';
import { getSetting } from '@/lib/control/platform-settings';
import { listPlans } from '@/lib/control/subscriptions';
import { startPayment, type Payment, type StartResult } from '@/lib/payments/service';
import { dayOf, schoolState, today, type SchoolState } from '@/lib/subscriptions/rules';
import { fit } from '@/lib/subscriptions/service';
import {
  CLAIM_MINUTES, MAX_CLAIMS_PER_HOUR, MAX_PROOF_RECORDS, claimAnswer, cleanSerial, covered, feeEnd, keyAccepted, machineState, platformStop,
  type Machine, type MachineState, type Reason,
} from './rules';
import { ensureMachineSchema } from './schema';

/** Off until a super admin turns it on in Control Center > Devices > Licences. */
export const RULE_SWITCH = 'machine_subscription_rule';
export const FEE_SETTING = 'machine_fee_ugx';
export const ruleOn = async (): Promise<boolean> => (await getSetting(RULE_SWITCH)) === 'on';
/** What one machine beyond the plan costs, until the school's current subscription ends. null: not sold online. */
export async function machineFee(): Promise<number | null> {
  const n = Number(await getSetting(FEE_SETTING));
  return Number.isInteger(n) && n > 0 ? n : null;
}

const hash = (key: string) => createHash('sha256').update(key).digest('hex');

/* ── the state of every machine ───────────────────────────────────────── */

export interface License extends Machine {
  id: number; name: string | null; location: string | null; lastSeen: string | null; blockReason: string | null; schoolName: string | null;
  license: MachineState; keySet: boolean; keyUsed: boolean; school: SchoolState | null; limit: number | null;
}

/** Machines with the state the rule gives them, whether or not the rule is switched on. */
export async function licenses(schoolId?: number): Promise<License[]> {
  await ensureMachineSchema();
  const [rows, plans] = await Promise.all([
    query(
      `SELECT d.id, d.sn, d.school_id, d.device_name, d.location, d.status, d.deleted_at, d.last_seen, d.block_reason, d.allowed_until, d.fee_paid_until,
              d.access_key_hash IS NOT NULL AS key_set, d.access_key_used_at IS NOT NULL AS key_used,
              s.name AS school_name, s.subscription_plan, s.subscription_status, s.subscription_end_date, s.trial_end_date
         FROM devices d LEFT JOIN schools s ON s.id = d.school_id AND s.deleted_at IS NULL
        WHERE d.sn IS NOT NULL AND d.deleted_at IS NULL ${schoolId ? 'AND d.school_id = ?' : ''}
        ORDER BY COALESCE(d.linked_at, d.created_at), d.id`, schoolId ? [schoolId] : []) as Promise<any[]>,
    listPlans(),
  ]);
  const day = today();
  const bySchool = new Map<number | null, any[]>();
  for (const r of rows) { const k = r.school_id == null ? null : Number(r.school_id); bySchool.set(k, [...(bySchool.get(k) ?? []), r]); }
  const out: License[] = [];
  for (const [id, list] of bySchool) {
    const school = id != null && list[0].school_name != null ? schoolState(list[0], day) : null;
    // A school on no plan has no limit written down anywhere, so none is invented here.
    const limit = Number(plans.find((p) => p.code === list[0].subscription_plan)?.limits?.devices) || null;
    const machines = list.map((r): Machine => ({ sn: String(r.sn), status: r.status, deleted: !!r.deleted_at, schoolId: id, allowedUntil: dayOf(r.allowed_until), feePaidUntil: dayOf(r.fee_paid_until) }));
    const inPlan = covered(machines, limit, day);
    machines.forEach((m, i) => {
      const r = list[i];
      out.push({
        ...m, id: Number(r.id), name: r.device_name, location: r.location, lastSeen: r.last_seen ? new Date(r.last_seen).toISOString() : null, blockReason: r.block_reason, schoolName: r.school_name,
        license: machineState(m, school, inPlan.has(m.sn), day), keySet: Number(r.key_set) === 1, keyUsed: Number(r.key_used) === 1, school, limit,
      });
    });
  }
  return out;
}

/* ── the gate ─────────────────────────────────────────────────────────── */

export interface Gate { allowed: boolean; reason: Reason | null; schoolId: number | null }
const OPEN: Gate = { allowed: true, reason: null, schoolId: null };
type Known = { gate: Gate; keyHash: string | null; keyUsed: boolean; until: number };
// On globalThis because Next.js gives each route its own copy of a module.
const gates = ((globalThis as any).__draisMachineGates ??= new Map()) as Map<string, Known>;
/** After any change here. Other servers follow within half a minute. */
export const forgetGates = () => gates.clear();

/** May scans from this machine count, and may it be given commands? `key` is the secret part of the address it used. */
export async function machineGate(sn: string, key: string | null = null): Promise<Gate> {
  try {
    let hit = gates.get(sn);
    if (!hit || hit.until < Date.now()) {
      await ensureMachineSchema();
      const [row] = await query(`SELECT sn, school_id, status, deleted_at, access_key_hash, access_key_used_at FROM devices WHERE sn = ? LIMIT 1`, [sn]) as any[];
      const schoolId = row?.school_id == null ? null : Number(row.school_id);
      const stop = row ? platformStop({ status: row.status, deleted: false }) : null;
      let gate: Gate = { allowed: !stop, reason: stop, schoolId };
      if (!stop && await ruleOn()) {
        const mine = schoolId == null ? null : (await licenses(schoolId)).find((l) => l.sn === String(row.sn));
        // Removed by the school but still switched on: it comes back with its next heartbeat and is judged then.
        const s = schoolId == null ? { state: 'blocked', reason: 'unlinked' } as MachineState : mine?.license;
        if (s && s.state !== 'active') gate = { allowed: false, reason: s.reason, schoolId };
      }
      if (gates.size > 5000) gates.clear();
      hit = { gate, keyHash: row?.access_key_hash ?? null, keyUsed: !!row?.access_key_used_at, until: Date.now() + 30_000 };
      gates.set(sn, hit);
    }
    const given = key ? hash(key) : null;
    if (!keyAccepted(hit, given)) return { ...hit.gate, allowed: false, reason: 'wrong_key' };
    if (given && !hit.keyUsed) {
      await query(`UPDATE devices SET access_key_used_at = UTC_TIMESTAMP() WHERE sn = ? AND access_key_hash = ? AND access_key_used_at IS NULL`, [sn, given]);
      hit.keyUsed = true;
    }
    return hit.gate;
  } catch (e: any) {
    console.error(`[machines] could not check ${sn}, letting it through:`, e?.message);
    return OPEN;
  }
}

/** What to tell someone in the school who tries to use a stopped machine. */
export const STOPPED_MESSAGE: Record<Reason, string> = {
  retired: 'This machine has been retired. Contact Xhenvolt.', released: 'This machine is no longer linked to your school.', suspended: 'Xhenvolt has blocked this machine. Contact Xhenvolt.',
  wrong_key: 'This machine is not using its secret address.', unlinked: 'This machine is not linked to your school. Add it under Devices first.',
  expired: "Your school's subscription has expired. Renew it to use this machine.", fee: 'Your plan does not cover this machine. Pay the machine fee under Devices to use it.', allowed: '',
};

/** Keep what a stopped machine sent, so its scans can be brought back later. */
export async function holdUpload(i: { sn: string; schoolId: number | null; rawLogId: number | null; reason: Reason; records: number; body: string }): Promise<void> {
  if (!i.records) return;
  await ensureMachineSchema();
  await query(`INSERT INTO machine_held_uploads (school_id, device_sn, raw_log_id, reason, records, body, received_at) VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
    [i.schoolId, i.sn, i.rawLogId, i.reason, i.records, i.body]);
}

/** Were scans of this school kept aside between these moments? Then nobody may be marked absent for that time. */
export async function heldBetween(schoolId: number, from: Date, to: Date): Promise<boolean> {
  try {
    const [r] = await query(`SELECT 1 AS n FROM machine_held_uploads WHERE school_id = ? AND recovered_at IS NULL AND received_at >= ? AND received_at < ? LIMIT 1`, [schoolId, from, to]) as any[];
    return !!r;
  } catch { return false; }   // the table does not exist yet: nothing was ever held
}

/* ── adding a machine ─────────────────────────────────────────────────── */

type No = { ok: false; status: number; error: string };
const no = (status: number, error: string): No => ({ ok: false, status, error });
export const TAKEN = 'This machine cannot be added here. If it is yours, contact Xhenvolt with its serial number.';

export interface Claim { sn: string; expiresAt: string; connected: boolean }
export async function openClaims(schoolId: number): Promise<Claim[]> {
  await ensureMachineSchema();
  return (await query(
    `SELECT c.device_sn, c.expires_at, (SELECT COUNT(*) FROM devices d WHERE UPPER(d.sn) = c.device_sn AND d.last_seen > DATE_SUB(NOW(), INTERVAL 3 MINUTE)) AS connected
       FROM machine_claims c WHERE c.school_id = ? AND c.status = 'waiting' AND c.expires_at > UTC_TIMESTAMP() ORDER BY c.id DESC`, [schoolId]) as any[])
    .map((r) => ({ sn: r.device_sn, expiresAt: new Date(r.expires_at).toISOString(), connected: Number(r.connected) > 0 }));
}

/** Ask to add a machine. It is linked only once somebody scans on it, which shows that the school has it. */
export async function startClaim(i: { schoolId: number; userId: number; serial: unknown; ip: string | null }): Promise<{ ok: true } | No> {
  const sn = cleanSerial(i.serial);
  if (!sn) return no(400, 'Enter the serial number printed on the machine');
  await ensureMachineSchema();
  const audit = (event: string) => logAudit({ schoolId: i.schoolId, userId: i.userId, action: AuditAction.DEVICE_CONFIG_CHANGED, entityType: 'device', entityId: sn, details: { event, serial: sn }, ip: i.ip });
  await query(`UPDATE machine_claims SET status = 'expired', open_key = NULL WHERE status = 'waiting' AND expires_at <= UTC_TIMESTAMP()`, []);
  const [recent] = await query(`SELECT COUNT(*) AS n FROM machine_claims WHERE school_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)`, [i.schoolId]) as any[];
  if (Number(recent.n) >= MAX_CLAIMS_PER_HOUR) return no(429, 'Too many tries. Wait an hour, or contact Xhenvolt.');
  const [d] = await query(`SELECT school_id, status, deleted_at FROM devices WHERE UPPER(sn) = ? LIMIT 1`, [sn]) as any[];
  const answer = claimAnswer(d ? { schoolId: d.school_id == null ? null : Number(d.school_id), status: d.status, deleted: !!d.deleted_at } : null, i.schoolId);
  if (answer === 'yours') return no(409, d.deleted_at ? 'This machine was removed from your list. It comes back by itself when it connects.' : 'This machine is already on your list');
  if (answer === 'contact_support') {
    // Counted like any other try, so serial numbers cannot be tested one after another.
    await query(`INSERT INTO machine_claims (school_id, device_sn, user_id, status, expires_at) VALUES (?, ?, ?, 'refused', UTC_TIMESTAMP())`, [i.schoolId, sn, i.userId]);
    await audit('machine_claim_refused');
    return no(409, TAKEN);
  }
  try {
    await query(`INSERT INTO machine_claims (school_id, device_sn, user_id, open_key, expires_at) VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${CLAIM_MINUTES} MINUTE))`, [i.schoolId, sn, i.userId, sn]);
  } catch (e: any) {
    if (e?.code !== 'ER_DUP_ENTRY') throw e;
    const mine = (await openClaims(i.schoolId)).some((c) => c.sn === sn);
    return mine ? { ok: true } : no(409, TAKEN);
  }
  await audit('machine_claimed');
  return { ok: true };
}

export async function cancelClaim(schoolId: number, serial: unknown): Promise<void> {
  await query(`UPDATE machine_claims SET status = 'cancelled', open_key = NULL WHERE school_id = ? AND device_sn = ? AND status = 'waiting'`, [schoolId, cleanSerial(serial)]);
}

/** Scans arrived from a machine nobody owns. If a school is waiting for exactly this machine, it is now theirs. */
export async function proveClaim(sn: string, records: number): Promise<number | null> {
  if (records < 1 || records > MAX_PROOF_RECORDS) return null;
  try {
    await ensureMachineSchema();
    const [c] = await query(`SELECT id, school_id, user_id FROM machine_claims WHERE open_key = ? AND status = 'waiting' AND expires_at > UTC_TIMESTAMP() LIMIT 1`, [sn.toUpperCase()]) as any[];
    if (!c) return null;
    const [d] = await query(`SELECT school_id, status, deleted_at FROM devices WHERE sn = ? LIMIT 1`, [sn]) as any[];
    const schoolId = Number(c.school_id);
    if (claimAnswer(d ? { schoolId: d.school_id == null ? null : Number(d.school_id), status: d.status, deleted: !!d.deleted_at } : null, schoolId) !== 'scan') return null;
    const turn: any = await query(`UPDATE machine_claims SET status = 'proved', open_key = NULL WHERE id = ? AND status = 'waiting'`, [c.id]);
    if (!turn?.affectedRows) return null;
    const actor = { userId: Number(c.user_id) || null, schoolId, ip: null, userAgent: null, fromSuperAdmin: false };
    if (String(d?.status).toLowerCase() === 'released' && Number(d.school_id) !== schoolId) {
      await (await import('@/lib/devices/transfer-service')).acquireDevice(sn, schoolId, actor, 'added by the school, proved by a scan');
    } else {
      await query(`INSERT INTO devices (sn, school_id, status, last_seen, linked_at) VALUES (?, ?, 'active', NOW(), UTC_TIMESTAMP())
                   ON DUPLICATE KEY UPDATE school_id = VALUES(school_id), status = 'active', deleted_at = NULL, linked_at = VALUES(linked_at)`, [sn, schoolId]);
      await logAudit({ schoolId, userId: actor.userId, action: AuditAction.DEVICE_ACQUIRED, entityType: 'device', entityId: sn, details: { serial: sn, via: 'claim proved by a scan', claim: Number(c.id) } });
    }
    forgetGates();
    return schoolId;
  } catch (e: any) { console.error(`[machines] could not finish the claim of ${sn}:`, e?.message); return null; }
}

/* ── the secret address ───────────────────────────────────────────────── */

const own = async (schoolId: number, sn: unknown) => (await licenses(schoolId)).find((m) => m.sn === String(sn ?? '')) ?? null;

/** Make (or replace) the secret part of a machine's address. It is returned once; only its fingerprint is stored. */
export async function newKey(i: { schoolId: number; userId: number; sn: unknown; ip: string | null }): Promise<{ ok: true; key: string } | No> {
  const m = await own(i.schoolId, i.sn);
  if (!m) return no(404, 'Machine not found');
  const key = randomBytes(16).toString('hex');
  await query(`UPDATE devices SET access_key_hash = ?, access_key_at = UTC_TIMESTAMP() WHERE id = ? AND school_id = ?`, [hash(key), m.id, i.schoolId]);
  forgetGates();
  await logAudit({ schoolId: i.schoolId, userId: i.userId, action: AuditAction.DEVICE_CONFIG_CHANGED, entityType: 'device', entityId: m.id, details: { event: m.keySet ? 'secret_address_replaced' : 'secret_address_made', serial: m.sn }, ip: i.ip });
  return { ok: true, key };
}

export async function dropKey(i: { schoolId: number; userId: number; sn: unknown; ip: string | null }): Promise<{ ok: true } | No> {
  const m = await own(i.schoolId, i.sn);
  if (!m) return no(404, 'Machine not found');
  await query(`UPDATE devices SET access_key_hash = NULL, access_key_at = NULL, access_key_used_at = NULL WHERE id = ? AND school_id = ?`, [m.id, i.schoolId]);
  forgetGates();
  await logAudit({ schoolId: i.schoolId, userId: i.userId, action: AuditAction.DEVICE_CONFIG_CHANGED, entityType: 'device', entityId: m.id, details: { event: 'secret_address_removed', serial: m.sn }, ip: i.ip });
  return { ok: true };
}

/* ── the extra machine fee ────────────────────────────────────────────── */

export async function buyMachine(i: { schoolId: number; userId: number; sn: unknown; expectedUgx: number; phone: string; card?: string | null; clientKey: string | null; callbackUrl: string | null }): Promise<StartResult> {
  const [m, fee] = await Promise.all([own(i.schoolId, i.sn), machineFee()]);
  if (!m) return { ok: false, status: 404, error: 'Machine not found' };
  if (!fee) return { ok: false, status: 400, error: 'The machine fee cannot be paid online yet. Contact Xhenvolt.' };
  if (m.license.state !== 'pending') return { ok: false, status: 409, error: 'This machine does not need a payment. Refresh the page.' };
  const until = m.school && feeEnd(m.school);
  if (!until) return { ok: false, status: 409, error: 'Renew your subscription first. The machine fee covers the machine until the subscription ends.' };
  if (i.expectedUgx !== fee) return { ok: false, status: 409, error: 'The price has changed. Refresh the page to see the new price.' };
  return startPayment({
    schoolId: i.schoolId, userId: i.userId, purpose: 'machine', amountUgx: fee, phone: i.phone, card: i.card, clientKey: i.clientKey, callbackUrl: i.callbackUrl,
    description: `DRAIS machine ${m.sn}`.slice(0, 120), item: { sn: m.sn, deviceId: m.id, until },
  });
}

/** On the payment's own connection: the money and the machine are saved together or not at all. */
export async function deliverMachineFee(conn: Connection, p: Payment): Promise<void> {
  const { sn, deviceId, until } = p.item as { sn: string; deviceId: number; until: string };
  const [[d]]: any = await conn.query(`SELECT id, school_id, fee_paid_until FROM devices WHERE id = ? AND sn = ? FOR UPDATE`, [deviceId, sn]);
  if (!d || Number(d.school_id) !== p.schoolId || !dayOf(until)) throw new Error(`Machine ${sn} is no longer linked to school ${p.schoolId}`);
  const had = dayOf(d.fee_paid_until);
  await conn.query(`UPDATE devices SET fee_paid_until = ? WHERE id = ?`, [had && had > until ? had : until, d.id]);
  await conn.query(`INSERT INTO control_audit_logs (user_id, action, resource, metadata, ip) VALUES (NULL, 'machine_fee_paid', ?, ?, NULL)`,
    [`devices:${sn}`, JSON.stringify({ schoolId: p.schoolId, amountUgx: p.amountUgx, receipt: p.receiptNo, old: had, new: until })]);
  forgetGates();
}

export const machineReceiptSms = async (p: Payment, school: string): Promise<string> =>
  fit(school, (name) => `${name}: UGX ${p.amountUgx.toLocaleString('en-US')} received. Machine ${p.item.sn} is active${String(p.item.until).startsWith('9999') ? '' : ` until ${String(p.item.until).split('-').reverse().join('/')}`}. Ref ${p.receiptNo}. Thank you - DRAIS`);

export async function setAllowedUntil(sn: string, day: string | null): Promise<string | null> {
  await ensureMachineSchema();
  const [d] = await query(`SELECT allowed_until FROM devices WHERE sn = ? LIMIT 1`, [sn]) as any[];
  await query(`UPDATE devices SET allowed_until = ? WHERE sn = ?`, [day, sn]);
  forgetGates();
  return dayOf(d?.allowed_until);
}
