/**
 * Bring back scans a machine sent while it was stopped. Each upload is turned into attendance exactly once, at the time
 * the scans really happened, and nobody gets a text message about days that have passed.
 */
import { query } from '@/lib/db';
import { normalizeDeviceDateTime, parseZKBody } from '@/lib/attendance/adms-protocol';
import { decidePunchTime, getDeviceTimeContext, measureBatchOffsetSeconds, resolveTimePolicy } from '@/lib/attendance/device-clock';
import { evaluateDay, recordRawEvent } from '@/lib/attendance/engine';
import { resolveIdentity } from '@/lib/biometric/identity/resolve';
import { ensureMachineSchema } from './schema';

const PER_CALL = 100;
export interface Recovered { uploads: number; scans: number; people: number; failed: number; left: number }

export async function recoverHeld(schoolId: number, sn: string, by: number): Promise<Recovered> {
  await ensureMachineSchema();
  const held = await query(`SELECT id, body, raw_log_id, received_at FROM machine_held_uploads WHERE device_sn = ? AND school_id = ? AND recovered_at IS NULL ORDER BY id LIMIT ${PER_CALL}`, [sn, schoolId]) as any[];
  const [policy, device] = await Promise.all([resolveTimePolicy(schoolId), getDeviceTimeContext(sn)]);
  const zone = device.tzOffsetMinutes ?? policy.offsetMinutes;
  const days = new Map<string, { personId: number; role: 'student' | 'staff'; day: string }>();
  const out: Recovered = { uploads: 0, scans: 0, people: 0, failed: 0, left: 0 };
  for (const h of held) {
    const turn: any = await query(`UPDATE machine_held_uploads SET recovered_at = UTC_TIMESTAMP(), recovered_by = ? WHERE id = ? AND recovered_at IS NULL`, [by, h.id]);
    if (!turn?.affectedRows) continue;   // somebody else is bringing this one back
    try {
      // The clock is judged against the moment the upload arrived, not against now.
      const receivedMs = new Date(h.received_at).getTime();
      const { records } = parseZKBody(h.body, 'ATTLOG');
      const drift = measureBatchOffsetSeconds(records.map((r) => r.CHECKTIME), zone, receivedMs) ?? (policy.policy === 'ADAPTIVE_DRIFT_NO_MEMORY' ? null : device.clockOffsetSeconds);
      for (const r of records) {
        const time = normalizeDeviceDateTime(r.CHECKTIME);
        if (!r.USERID || !time) continue;
        const clock = decidePunchTime(time, drift, policy, device.tzOffsetMinutes, receivedMs);
        const who = await resolveIdentity({ schoolId, deviceSn: sn, deviceUserId: r.USERID }, { legacyFallback: true });
        const verifyType = parseInt(r.VERIFYTYPE ?? '', 10) || null; const ioMode = parseInt(r.INOUTMODE ?? '', 10) || null;
        const log = await query(
          `INSERT IGNORE INTO zk_attendance_logs (school_id, device_sn, device_user_id, student_id, staff_id, check_time, verify_type, io_mode, matched, raw_log_id, device_reported_time, clock_skew_seconds, time_source, time_confidence)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [schoolId, sn, r.USERID, who.studentId, who.staffId, clock.punchInstant, verifyType, ioMode, who.resolved ? 1 : 0, h.raw_log_id, clock.deviceReportedTime, clock.skewSeconds, clock.timeSource, clock.timeConfidence]) as any;
        if (!log?.affectedRows) continue;   // the same scan was already counted
        await recordRawEvent({
          schoolId, deviceSn: sn, deviceUserId: Number(r.USERID), punchAt: clock.punchInstant, deviceReportedTime: clock.deviceReportedTime, clockSkewSeconds: clock.skewSeconds,
          timeSource: clock.timeSource, timeConfidence: clock.timeConfidence, verifyType, ioMode, source: 'zkteco_push', enrollmentId: who.enrollmentId ?? null, personId: who.personId ?? null,
          roleType: who.roleType ?? null, roleRefId: who.studentId ?? who.staffId ?? null, matched: who.resolved, resolutionPath: who.path ?? null, legacyTable: 'zk_attendance_logs', legacyId: log.insertId ?? null,
        });
        out.scans++;
        if (who.personId && (who.roleType === 'student' || who.roleType === 'staff')) {
          const day = new Date(clock.punchInstant.getTime() + policy.offsetMinutes * 60_000).toISOString().slice(0, 10);
          days.set(`${who.personId}|${who.roleType}|${day}`, { personId: who.personId, role: who.roleType, day });
        }
      }
      out.uploads++;
    } catch (e: any) {
      out.failed++;
      console.error(`[machines] could not bring back upload ${h.id}:`, e?.message);
      await query(`UPDATE machine_held_uploads SET recovered_at = NULL, recovered_by = NULL WHERE id = ?`, [h.id]);
    }
  }
  for (const d of days.values()) {
    try { await evaluateDay(schoolId, d.personId, d.role, new Date(`${d.day}T00:00:00`), { quiet: true }); out.people++; } catch (e: any) { console.error('[machines] day not updated:', e?.message); }
  }
  const [left] = await query(`SELECT COUNT(*) AS n FROM machine_held_uploads WHERE device_sn = ? AND school_id = ? AND recovered_at IS NULL`, [sn, schoolId]) as any[];
  out.left = Number(left.n);
  return out;
}
