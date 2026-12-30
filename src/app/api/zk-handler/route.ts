import { NextRequest, NextResponse, after } from 'next/server';
import { query } from '@/lib/db';
import { withRequestDbMode } from '@/lib/db/db-mode';
import { logAudit, AuditAction } from '@/lib/audit';
// (saveAttendancePunch + its notifyAdmsAttendance bridge were dead code
// — never called — and were removed in the Phase 0/1 trust refactor.
// Scan-driven notifications flow through the attendance engine's
// Phase 5 fanout: evaluateDay → attendance.record.upserted →
// notification_outbox → drainOutboxOpportunistically.)
import { fuzzyCandidates } from '@/lib/biometric/name-fuzzy';
import { captureDeviceUserDirectory } from '@/lib/biometric/device-directory';
import { resolveIdentity } from '@/lib/biometric/identity/resolve';
import { recordRawEvent, evaluatePunch, evaluateDay } from '@/lib/attendance/engine';
import { decidePunchTime, queueDeviceTimeSync, getDeviceTimeContext, resolveTimePolicy, measureBatchOffsetSeconds, persistDeviceClockOffset } from '@/lib/attendance/device-clock';
import { backfillAttendanceRawEventsForMapping } from '@/lib/attendance/raw-event-backfill';
import {
  recordTemplate,
  queueDistributionsForSchool,
  lookupEnrollmentForCapture,
  completeEnrollmentCapture,
  touchEnrollmentSeen,
} from '@/lib/biometric/template-service';
import { classifyBioRecord, type BioRecord } from '@/lib/biometric/biodata';
import { recordFaceCaptured } from '@/lib/biometric/face-service';
import { publishEvent } from '@/lib/events/eventbus';
import { upsertEnrollment, decideNameMatchAction } from '@/lib/biometric/enrollment-service';
import { recordPendingDeviceUser } from '@/lib/biometric/pending-device-users';
import { completeAdmsInventoryRun, refreshLiveCountFromDirectory } from '@/lib/biometric/inventory-service';
import { drainOutboxOpportunistically, drainNotificationOutbox } from '@/lib/notifications/drain';
import { runDeviceStatusSweepOpportunistically } from '@/lib/devices/device-status-sweep';
import { reconcileOpportunistically } from '@/lib/payments/service';
import { ensureDevicesCanonicalSchema, ensureDeviceSchoolIdNullable } from '@/lib/devices/migrations/devices-canonical-schema';
import { holdUpload, machineGate, proveClaim, type Gate } from '@/lib/machines/service';
import { admsUploadAck, normalizeDeviceDateTime, parseZKBody } from '@/lib/attendance/adms-protocol';

/**
 * ZKTeco ADMS (Push Protocol) Handler
 * ────────────────────────────────────
 * All device traffic arrives via rewrite:
 *   /iclock/* → /api/zk-handler
 *
 * Protocol rules:
 *   - Always respond 200 text/plain
 *   - Even on errors → return "OK" (device disconnects permanently otherwise)
 *   - One command per GET response max
 */

export const runtime = 'nodejs';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Always return text/plain. Device expects this format — NEVER return JSON. */
function textResponse(body: string = 'OK', status: number = 200): NextResponse {
  return new NextResponse(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

/** Extract device serial number from request. */
function getSerialNumber(req: NextRequest): string | null {
  const url = new URL(req.url);
  return url.searchParams.get('SN') || url.searchParams.get('sn') || null;
}

/** Get client IP for logging. */
/**
 * What the machine called: /iclock/<path>, or /m/<secret>/iclock/<path> when it has its own secret address. Depending on
 * the host, a rewrite leaves these in the address or turns them into query parameters, so both are read. The secret is
 * taken out of what gets logged.
 */
function readAddress(url: URL): { qs: string; machineKey: string | null; path: string } {
  const own = /^\/m\/([^/]+)\/iclock\//.exec(url.pathname);
  const path = (url.searchParams.get('path') || /\/iclock\/(.+)$/.exec(url.pathname)?.[1] || '').toLowerCase();
  const machineKey = own?.[1] ?? url.searchParams.get('machine_key');
  const rest = new URLSearchParams(url.searchParams);
  rest.delete('machine_key');
  return { qs: url.searchParams.has('machine_key') ? `?${rest}` : url.search, machineKey, path };
}

function getClientIP(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  );
}

/** Structured log to stdout (JSON for Vercel log drain). */
function zkLog(
  level: 'info' | 'warn' | 'error',
  event: string,
  data: Record<string, unknown>,
) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    type: 'ZK_ADMS',
    event,
    ...data,
  };
  if (level === 'error') {
    console.error(JSON.stringify(entry));
  } else if (level === 'warn') {
    console.warn(JSON.stringify(entry));
  } else {
    console.log(JSON.stringify(entry));
  }
}

/**
 * Normalize CHECKTIME to MySQL DATETIME format (YYYY-MM-DD HH:mm:ss).
 * ZKTeco devices may send: "2026-03-30 10:00:00", "2026/03/30 10:00:00",
 * "20260330100000", or other variants.
 */
function normalizeCheckTime(raw: string): string | null {
  if (!raw) return null;
  return normalizeDeviceDateTime(raw);
}

// ─── Database Operations (all wrapped in try/catch — NEVER crash) ─────────

/** Write a structured event to system_logs. Fire-and-forget. */
async function logSystemEvent(
  deviceSn: string | null,
  eventType: 'HEARTBEAT' | 'PUNCH' | 'COMMAND_SENT' | 'COMMAND_ACK' | 'USERINFO' | 'ERROR' | 'SYSTEM',
  direction: 'INCOMING' | 'OUTGOING',
  rawData: string | null,
  ip: string,
  ua: string,
): Promise<void> {
  try {
    await query(
      `INSERT INTO system_logs (device_sn, event_type, direction, raw_data, ip_address, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [deviceSn, eventType, direction, rawData, ip, ua],
    );
  } catch (err) {
    // Never crash — this is a best-effort log
    zkLog('warn', 'SYSTEM_LOG_WRITE_FAILED', { eventType, error: String(err) });
  }
}

/**
 * Save raw HTTP traffic to zk_raw_logs.
 * THIS IS MANDATORY — if this fails, the caller must handle it.
 * Raw data is the forensic source of truth. Nothing else matters if this doesn't write.
 */
async function saveRawLog(
  deviceSn: string | null,
  method: string,
  queryString: string,
  body: string | null,
  parsedData: unknown,
  sourceIp: string,
  userAgent: string,
  headers: Record<string, string> | null,
  endpoint: string,
  schoolId: number,
): Promise<number> {
  const result = await query(
    `INSERT INTO zk_raw_logs
       (device_sn, http_method, query_string, raw_body, parsed_data, source_ip, user_agent, headers, endpoint, school_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      deviceSn ?? 'UNKNOWN',
      method,
      queryString,
      body,
      parsedData != null ? JSON.stringify(parsedData) : null,
      sourceIp,
      userAgent,
      headers ? JSON.stringify(headers) : null,
      endpoint,
      schoolId,
    ],
  );
  const insertId = (result as any)?.insertId;
  if (!insertId) {
    throw new Error('RAW_LOG_INSERT_RETURNED_NO_ID');
  }
  return insertId;
}

/**
 * Save a single parsed record to zk_parsed_logs.
 * Links back to the raw log via raw_log_id.
 * On failure, saves with status='failed' + error_message.
 */
async function saveParsedLog(opts: {
  rawLogId: number;
  deviceSn: string;
  schoolId: number;
  tableName: string;
  rawLine: string;
  userId?: string | null;
  checkTime?: string | null;
  verifyType?: string | null;
  inoutMode?: string | null;
  workCode?: string | null;
  logId?: string | null;
  matched?: boolean;
  studentId?: number | null;
  staffId?: number | null;
  status: 'success' | 'failed';
  errorMessage?: string | null;
}): Promise<void> {
  try {
    await query(
      `INSERT INTO zk_parsed_logs
         (raw_log_id, device_sn, school_id, table_name, raw_line,
          user_id, check_time, verify_type, inout_mode, work_code, log_id,
          matched, student_id, staff_id, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        opts.rawLogId,
        opts.deviceSn,
        opts.schoolId,
        opts.tableName,
        opts.rawLine?.substring(0, 65000) ?? null,
        opts.userId ?? null,
        opts.checkTime ?? null,
        opts.verifyType ?? null,
        opts.inoutMode ?? null,
        opts.workCode ?? null,
        opts.logId ?? null,
        opts.matched ? 1 : 0,
        opts.studentId ?? null,
        opts.staffId ?? null,
        opts.status,
        opts.errorMessage ?? null,
      ],
    );
  } catch (err) {
    // If even the parsed log INSERT fails, log to stdout as last resort
    zkLog('error', 'PARSED_LOG_SAVE_FAILED', { rawLogId: opts.rawLogId, error: String(err) });
  }
}

/** Many parsed records in ONE insert (a 128-user OPERLOG batch was 128 sequential round trips). */
async function saveParsedLogsBulk(rows: Array<Parameters<typeof saveParsedLog>[0]>): Promise<void> {
  if (rows.length === 0) return;
  try {
    const params: unknown[] = [];
    for (const r of rows) {
      params.push(r.rawLogId, r.deviceSn, r.schoolId, r.tableName, r.rawLine?.substring(0, 65000) ?? null,
        r.userId ?? null, r.checkTime ?? null, r.verifyType ?? null, r.inoutMode ?? null, r.workCode ?? null, r.logId ?? null,
        r.matched ? 1 : 0, r.studentId ?? null, r.staffId ?? null, r.status, r.errorMessage ?? null);
    }
    await query(
      `INSERT INTO zk_parsed_logs
         (raw_log_id, device_sn, school_id, table_name, raw_line,
          user_id, check_time, verify_type, inout_mode, work_code, log_id,
          matched, student_id, staff_id, status, error_message)
       VALUES ${rows.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      params,
    );
  } catch (err) {
    zkLog('error', 'PARSED_LOG_BULK_SAVE_FAILED', { rawLogId: rows[0]?.rawLogId, count: rows.length, error: String(err) });
    for (const r of rows) await saveParsedLog(r);
  }
}

/**
 * A device that keeps re-posting the SAME upload has not accepted our reply (its HTTP request timed
 * out, or the reply was lost) and will not move on to anything queued behind it — e.g. its punches.
 * Nakifuma's device did this for five days with nothing in the logs saying so. Returns how many
 * times this exact body arrived from this device in the last hour, and records an ERROR device
 * event when it looks like a loop, so the device-logs page and alerts show it.
 */
async function detectUploadLoop(sn: string, rawLogId: number | null, table: string, schoolId: number | null): Promise<number> {
  try {
    const rows = (await query(
      `SELECT COUNT(*) AS n FROM zk_raw_logs
        WHERE device_sn = ? AND created_at >= DATE_SUB(NOW(), INTERVAL 1 HOUR)
          AND MD5(raw_body) = (SELECT MD5(raw_body) FROM zk_raw_logs WHERE id = ?)`,
      [sn, rawLogId],
    )) as any[];
    const n = Number(rows[0]?.n ?? 0);
    if (n >= 5) {
      zkLog('error', 'UPLOAD_LOOP', { sn, table, repeatsLastHour: n, rawLogId });
      logDeviceEvent({
        deviceSn: sn, eventType: 'ERROR', tableName: table, status: 'failed', schoolId,
        errorMessage: `UPLOAD_LOOP: the device re-sent the same ${table} upload ${n} times in the last hour — it is not accepting our acknowledgement, and anything queued behind it (punches) is stuck on the device.`,
      }).catch(() => {});
    }
    return n;
  } catch (err) {
    zkLog('warn', 'UPLOAD_LOOP_CHECK_FAILED', { sn, error: String(err) });
    return 0;
  }
}

// ─── zk_device_logs — Unified Observability (NEVER remove) ───────────────────

type ZkEventType = 'HEARTBEAT' | 'DATA_RECEIVED' | 'DATA_PARSED' | 'DATA_ACK_SENT' | 'PUNCH_SAVED' | 'ERROR';

interface ZkDeviceLogEntry {
  deviceSn:     string | null;
  ipAddress?:   string;
  eventType:    ZkEventType;
  tableName?:   string;
  rawPayload?:  string;
  parsedJson?:  unknown;
  recordCount?: number;
  userId?:      string;
  checkTime?:   string | null;
  matched?:     boolean;
  studentId?:   number | null;
  staffId?:     number | null;
  status?:      'success' | 'failed';
  errorMessage?: string;
  schoolId:     number;
}

/**
 * Write one row to zk_device_logs.
 * Fire-and-forget: NEVER throws, NEVER crashes the request.
 * This is the core observability write — every interaction lands here.
 */
async function logDeviceEvent(entry: ZkDeviceLogEntry): Promise<void> {
  try {
    await query(
      `INSERT INTO zk_device_logs
         (device_sn, ip_address, event_type, table_name, raw_payload, parsed_json,
          record_count, user_id, check_time, matched, student_id, staff_id,
          status, error_message, school_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.deviceSn ?? null,
        entry.ipAddress ?? null,
        entry.eventType,
        entry.tableName ?? null,
        entry.rawPayload ?? null,
        entry.parsedJson != null ? JSON.stringify(entry.parsedJson) : null,
        entry.recordCount ?? 0,
        entry.userId ?? null,
        entry.checkTime ?? null,
        entry.matched ? 1 : 0,
        entry.studentId ?? null,
        entry.staffId ?? null,
        entry.status ?? 'success',
        entry.errorMessage ?? null,
        entry.schoolId,
      ],
    );
  } catch (err) {
    // Best-effort — log to stdout but NEVER propagate the error
    zkLog('warn', 'ZK_DEVICE_LOG_WRITE_FAILED', { event: entry.eventType, error: String(err) });
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * PHASE BIO-9 — autonomous PIN→learner linking from a device-supplied
 * name.
 *
 * Until this helper existed, OPERLOG USER records (sent by the device
 * whenever a user is enrolled or edited on the keypad / via the DRAIS
 * enrollment cycle) were captured into device_user_directory but no
 * lookup against the real `people` table was attempted. processUserInfo
 * tried, but only with a strict first/last exact-equality match — a
 * three-token device name like "ABUBAKAR SHEKHA ALI" splits as
 * first="ABUBAKAR", last="SHEKHA ALI" and never matches a real row
 * stored as first/other/last. The audit (Phase 8) flagged this as the
 * reason the live popup kept saying "Unrecognized ID" even right after
 * a successful enrollment.
 *
 * Behaviour:
 *   1. If (device_sn, device_user_id) already resolves to a real
 *      student/staff via zk_user_mapping, do nothing.
 *   2. Otherwise run fuzzyCandidates over students + staff in the
 *      device's school.
 *   3. Auto-link ONLY when the top candidate is unambiguous:
 *        - top.score >= AUTOLINK_MIN_SCORE (0.6), and
 *        - either there is no runner-up, or top - second >= AUTOLINK_MARGIN (0.2).
 *      A tie or a thin margin is left to the operator (the orphan-claim
 *      queue + the popup's "Likely match" card still surface it).
 *   4. On link, write the zk_user_mapping row with school scope. Every
 *      decision (link or skip) is logged with the score and runner-up
 *      so the trail is auditable.
 *
 * Returns true when a mapping was created. Best-effort; never throws.
 *
 * PHASE 1E REWRITE — name-only auto-linking is now governed by the
 * pure deterministic policy in enrollment-service.decideNameMatchAction:
 * only a full-score match with no plausible runner-up may map
 * permanently. Everything else lands in pending_device_users for
 * operator confirmation instead of being guessed (the old 0.6
 * threshold + 0.2 margin permanently mapped "close enough" names —
 * the audit flagged that as wrong-learner attribution risk).
 * Permanent mappings go through upsertEnrollment so the canonical
 * row and the legacy mirror are written together.
 */
async function autoLinkPinFromName(
  deviceSn: string,
  deviceUserId: string,
  name: string,
  schoolId: number | null,
): Promise<boolean> {
  if (!deviceSn || !deviceUserId || !name || !schoolId) return false;
  const cleanName = String(name).trim();
  if (!cleanName || cleanName.toLowerCase() === 'admin') return false;

  try {
    const existing = await query(
      `SELECT student_id, staff_id FROM zk_user_mapping
       WHERE device_user_id = ? AND school_id = ?
         AND (student_id IS NOT NULL OR staff_id IS NOT NULL)
       LIMIT 1`,
      [deviceUserId, schoolId],
    );
    if (Array.isArray(existing) && existing.length > 0) return false;

    const candidates = await fuzzyCandidates(cleanName, schoolId);
    const decision = decideNameMatchAction(candidates);

    if (decision.action === 'no_match') {
      zkLog('info', 'AUTOLINK_NO_DETERMINISTIC_MATCH', {
        deviceSn, deviceUserId, name: cleanName,
        topScore: candidates[0]?.score ?? null, topName: candidates[0]?.name ?? null,
      });
      await recordPendingDeviceUser({
        schoolId, deviceSn, devicePin: deviceUserId, deviceName: cleanName,
        status: 'pending',
        reason: candidates.length === 0 ? 'no name candidates' : `best score ${candidates[0].score.toFixed(2)} below deterministic threshold`,
        candidates: candidates.slice(0, 5),
      });
      return false;
    }

    if (decision.action === 'ambiguous') {
      zkLog('info', 'AUTOLINK_AMBIGUOUS', {
        deviceSn, deviceUserId, name: cleanName,
        candidates: decision.candidates.map(c => ({ type: c.type, id: c.id, name: c.name, score: c.score })),
      });
      await recordPendingDeviceUser({
        schoolId, deviceSn, devicePin: deviceUserId, deviceName: cleanName,
        status: 'ambiguous',
        reason: `${decision.candidates.length} people plausibly match this name`,
        candidates: decision.candidates.slice(0, 5),
      });
      return false;
    }

    const top = decision.candidate;
    const pin = Number(deviceUserId);
    if (!Number.isFinite(pin) || pin <= 0 || pin > 65535) {
      zkLog('warn', 'AUTOLINK_NON_NUMERIC_PIN', { deviceSn, deviceUserId, name: cleanName });
      return false;
    }

    const enrollment = await upsertEnrollment({
      schoolId,
      roleType: top.type,
      roleRefId: top.id,
      pin,
      deviceSn,
      source: 'autolink_name_deterministic',
    });
    if (!enrollment.ok) {
      zkLog('warn', 'AUTOLINK_ENROLLMENT_REJECTED', {
        deviceSn, deviceUserId, name: cleanName, reason: enrollment.reason, detail: enrollment.detail,
      });
      await recordPendingDeviceUser({
        schoolId, deviceSn, devicePin: deviceUserId, deviceName: cleanName,
        status: 'pending',
        reason: `deterministic match blocked: ${enrollment.reason}`,
        candidates: [top],
      });
      return false;
    }

    const studentId = top.type === 'student' ? top.id : null;
    const staffId   = top.type === 'staff'   ? top.id : null;

    zkLog('info', 'AUTOLINK_OK', {
      deviceSn, deviceUserId, name: cleanName,
      matchedType: top.type, matchedId: top.id, matchedName: top.name,
      topScore: top.score, enrollmentId: enrollment.enrollmentId,
    });

    // Backfill any prior unmatched attendance logs for this (sn, pin)
    // so they now resolve in reports + live popup deduplication.
    try {
      const updateField = studentId ? 'student_id' : 'staff_id';
      const updateValue = studentId ?? staffId;
      await query(
        `UPDATE zk_attendance_logs
            SET ${updateField} = ?, matched = 1
          WHERE device_user_id = ?
            AND device_sn = ?
            AND matched = 0`,
        [updateValue, deviceUserId, deviceSn],
      );

      const backfill = await backfillAttendanceRawEventsForMapping({
        schoolId,
        deviceUserId,
        deviceSn,
        studentId,
        staffId,
      });
      if (backfill.affectedDates.length > 0) {
        const mappedPersonId = studentId
          ? (await query('SELECT person_id FROM students WHERE id = ? AND school_id = ? LIMIT 1', [studentId, schoolId]))[0]?.person_id ?? null
          : (await query('SELECT person_id FROM staff WHERE id = ? AND school_id = ? LIMIT 1', [staffId, schoolId]))[0]?.person_id ?? null;
        if (mappedPersonId) {
          const roleType = studentId ? 'student' : 'staff';
          for (const attendanceDate of backfill.affectedDates) {
            await evaluateDay(schoolId, Number(mappedPersonId), roleType, attendanceDate);
          }
        }
      }
    } catch { /* non-critical backfill */ }

    return true;
  } catch (err) {
    zkLog('warn', 'AUTOLINK_FAILED', {
      deviceSn, deviceUserId, name, error: String(err),
    });
    return false;
  }
}

/** Get the school_id for a device from the devices table. */
async function getDeviceSchoolId(sn: string): Promise<number | null> {
  try {
    const rows = await query(
      'SELECT school_id FROM devices WHERE sn = ? LIMIT 1',
      [sn],
    );
    return rows?.[0]?.school_id ?? null;
  } catch {
    return null; // unknown — will show to all admins via OR school_id IS NULL
  }
}

/**
 * Update device_sync_state on every heartbeat.
 * Compares expected user count (zk_user_mapping) vs acknowledged commands.
 * Sets sync_status = 'out_of_sync' when they diverge.
 * Fire-and-forget — NEVER throws.
 */
async function updateDeviceSyncState(sn: string, schoolId: number | null): Promise<void> {
  try {
    // EXPECTED = active canonical enrollments for THIS device's school.
    // School-scoped (no `device_sn IS NULL` bleed — that bug counted
    // ~1230 legacy/global rows for a device that holds 45). Falls back
    // to nothing when school is unknown.
    let expectedCount = 0;
    if (schoolId) {
      const expectedRow = await query(
        `SELECT COUNT(*) AS cnt FROM biometric_enrollments
          WHERE school_id = ? AND status IN ('active','pending_capture')`,
        [schoolId],
      );
      expectedCount = Number(expectedRow?.[0]?.cnt ?? 0);
    }

    // ACTUAL = the REAL on-device user count from the last probe/sync
    // (devices.device_user_count). The old command-ack proxy was
    // meaningless; we never overwrite the probed truth here.
    const realRow = await query(
      `SELECT device_user_count FROM devices WHERE sn = ? LIMIT 1`,
      [sn],
    );
    const realCount: number | null = realRow?.[0]?.device_user_count ?? null;

    const syncStatus =
      realCount == null ? 'unknown'
      : realCount === expectedCount ? 'synced'
      : 'out_of_sync';

    await query(
      `INSERT INTO device_sync_state
         (id, device_sn, school_id, expected_user_count, last_known_device_user_count, sync_status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
         expected_user_count = VALUES(expected_user_count),
         last_known_device_user_count = COALESCE(VALUES(last_known_device_user_count), last_known_device_user_count),
         sync_status = VALUES(sync_status),
         updated_at = NOW()`,
      [sn, sn, schoolId, expectedCount, realCount, syncStatus],
    );
  } catch (err) {
    zkLog('warn', 'SYNC_STATE_UPDATE_FAILED', { sn, error: String(err) });
  }
}

/**
 * Register device or update heartbeat on first/every GET.
 * SELF-HEALING: If a device was soft-deleted, auto-recover it on next heartbeat.
 * Also logs every heartbeat to device_heartbeats for forensics.
 */
async function upsertDevice(
  sn: string,
  ip: string,
  options: string | null,
  pushVer: string | null,
  schoolId: number | null,
): Promise<void> {
  try {
    // Log heartbeat for forensics / debugging (fire-and-forget)
    query(
      `INSERT INTO device_heartbeats (sn, ip, push_version, options, created_at)
       VALUES (?, ?, ?, ?, NOW())`,
      [sn, ip, pushVer, options],
    ).catch(() => {});

    // Single atomic upsert — handles insert, update, AND resurrection
    await query(
      `INSERT INTO devices (sn, ip_address, options, push_version, last_seen, is_online, status, school_id)
       VALUES (?, ?, ?, ?, NOW(), TRUE, 'active', ?)
       ON DUPLICATE KEY UPDATE
         ip_address = VALUES(ip_address),
         options = COALESCE(VALUES(options), options),
         push_version = COALESCE(VALUES(push_version), push_version),
         last_seen = NOW(),
         is_online = TRUE,
         -- A device the platform (Xhenvolt Control) has deliberately suspended
         -- or retired must NOT be auto-resurrected by its own heartbeat; only a
         -- normal 'active'/other device gets flipped back to active.
         -- 'released' too: it waits for its next school and must not go back to the last one.
         status = IF(status IN ('suspended','retired','released'), status, 'active'),
         deleted_at = IF(status IN ('suspended','retired','released'), deleted_at, NULL),
         school_id = COALESCE(school_id, VALUES(school_id)),
         updated_at = CURRENT_TIMESTAMP`,
      [sn, ip, options, pushVer, schoolId],
    );

    zkLog('info', 'DEVICE_UPSERT', { sn, ip, schoolId });
  } catch (err) {
    zkLog('error', 'DEVICE_UPSERT_FAILED', { sn, error: String(err) });
  }
}

/**
 * Fetch pending command(s) for a device.
 *
 * BATCHING: When the highest-priority pending command is DATA UPDATE USERINFO,
 * we grab ALL pending USERINFO commands and combine them into a single
 * multi-record payload. ZKTeco devices accept multiple records per push:
 *
 *   DATA UPDATE USERINFO PIN=1\tName=John\t…
 *   PIN=2\tName=Jane\t…
 *   PIN=3\tName=Bob\t…
 *
 * This turns 500+ individual commands (one per heartbeat = 8+ hours) into
 * a single delivery on one heartbeat.
 *
 * Returns { id (primary), batchIds (all IDs), command (combined) }.
 */
async function getPendingCommand(
  sn: string,
): Promise<{ id: number; command: string; batchIds?: number[] } | null> {
  try {
    const rows = await query(
      `SELECT id, command FROM zk_device_commands
       WHERE device_sn = ? AND status = 'pending'
         AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
         AND COALESCE(retry_count, 0) < COALESCE(max_retries, 5)
       ORDER BY priority DESC, id ASC
       LIMIT 1`,
      [sn],
    );
    if (!rows || rows.length === 0) return null;

    const first = rows[0];

    // If this is a USERINFO push, batch ALL pending USERINFO commands together
    if (first.command.startsWith('DATA UPDATE USERINFO PIN=')) {
      try {
        const allRows = await query(
          `SELECT id, command FROM zk_device_commands
           WHERE device_sn = ? AND status = 'pending'
             AND command LIKE 'DATA UPDATE USERINFO PIN=%'
             AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
             AND COALESCE(retry_count, 0) < COALESCE(max_retries, 5)
           ORDER BY id ASC`,
          [sn],
        );

        if (allRows && allRows.length > 1) {
          // First record keeps the full header, the rest are just the PIN= lines
          const lines: string[] = [];
          const batchIds: number[] = [];
          for (const row of allRows) {
            // Each command is: "DATA UPDATE USERINFO PIN=X\tName=Y\t..."
            // Strip the "DATA UPDATE USERINFO " prefix from records after the first
            const payload = row.command.replace(/^DATA UPDATE USERINFO /, '');
            lines.push(payload);
            batchIds.push(row.id);
          }

          const batchedCommand = 'DATA UPDATE USERINFO ' + lines.join('\n');

          zkLog('info', 'USERINFO_BATCH', {
            sn,
            batchSize: batchIds.length,
            primaryId: first.id,
          });

          return { id: first.id, command: batchedCommand, batchIds };
        }
      } catch (err) {
        zkLog('warn', 'BATCH_FETCH_FAILED', { sn, error: String(err) });
        // Fall through to single-command delivery
      }
    }

    return { id: first.id, command: first.command };
  } catch (err) {
    zkLog('error', 'COMMAND_FETCH_FAILED', { sn, error: String(err) });
    return null;
  }
}

/** Mark command(s) as sent after delivery. Handles both single and batch. */
async function markCommandSent(commandId: number, batchIds?: number[]): Promise<void> {
  try {
    if (batchIds && batchIds.length > 1) {
      // Batch: mark ALL commands as sent in one UPDATE
      const placeholders = batchIds.map(() => '?').join(',');
      await query(
        `UPDATE zk_device_commands
         SET status = 'sent', sent_at = CURRENT_TIMESTAMP, retry_count = COALESCE(retry_count, 0) + 1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id IN (${placeholders})`,
        batchIds,
      );
      zkLog('info', 'BATCH_MARKED_SENT', { primaryId: commandId, count: batchIds.length });
    } else {
      await query(
        `UPDATE zk_device_commands
         SET status = 'sent', sent_at = CURRENT_TIMESTAMP, retry_count = COALESCE(retry_count, 0) + 1,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [commandId],
      );
    }
  } catch (err) {
    zkLog('error', 'COMMAND_MARK_SENT_FAILED', { commandId, error: String(err) });
  }
}

/**
 * Match a device USERID to a student or staff record.
 *
 * Lookup chain (BIO-2 — role-transition safe):
 *   1. zk_user_mapping        (ZK-specific mapping, per-device or global)
 *   2. device_users           (general biometric device mapping)
 *   3. device_user_mappings   (ADMS device-level mapping)
 *
 * PRECEDENCE: when multiple rows for the same device_user_id resolve
 * to DIFFERENT roles, STAFF wins. Rationale: the forensic audit
 * found that a former-learner-now-staff person keeps their original
 * student mapping (append-only writers). Without precedence, the
 * stale student row shadows the staff row and every staff scan lands
 * on a deleted-from-active-roster student record. Staff > student
 * means a real role transition surfaces correctly the moment the
 * staff mapping is written.
 *
 * Within a single table we still take the first row (LIMIT 1).
 * Across tables we now collect all hits and pick the highest-priority
 * non-null staffId; only if no staff row exists anywhere do we use a
 * studentId.
 */
/**
 * PHASE 1 — single entry point for identity resolution. Delegates to
 * the unified resolver in src/lib/biometric/identity/resolve.ts which
 * reads biometric_enrollments (canonical) first and falls back to the
 * legacy three-table chain during the migration window.
 *
 * Mismatch monitoring is opt-in via BIO_PHASE1_MEASURE_MISMATCH=1; off
 * by default because it doubles the read cost on every punch. Operators
 * flip it on per environment to drive the per-school cutover decision.
 *
 * Signature and return shape are unchanged from the BIO-1..BIO-5 era so
 * every existing call site stays untouched.
 */
async function resolveUser(
  deviceUserId: string,
  deviceSn: string,
  schoolId: number,
): Promise<{
  studentId: number | null;
  staffId: number | null;
  matched: boolean;
  // Phase 3 — the attendance engine indexes by person_id, not role_ref_id.
  // Expose the canonical fields so the dual-write path can feed them
  // straight into recordRawEvent without re-querying.
  enrollmentId?: number;
  personId?: number;
  roleType?: 'student' | 'staff' | 'visitor';
  resolutionPath?: string;
  resolutionScore?: number;
}> {
  const measureMismatch = process.env.BIO_PHASE1_MEASURE_MISMATCH === '1';
  const result = await resolveIdentity(
    { schoolId, deviceSn, deviceUserId },
    { legacyFallback: true, measureMismatch },
  );

  // Log mismatch when measurement is on, so we can drive the per-school
  // cutover decision off real-world disagreement rates.
  if (measureMismatch && result.dualReadAgreed === false) {
    zkLog('warn', 'PHASE1_DUAL_READ_MISMATCH', {
      deviceUserId, deviceSn, schoolId,
      canonicalPath: result.path,
      canonicalStudent: result.studentId,
      canonicalStaff:   result.staffId,
    });
  }

  // Log when we fell through to a legacy table — telemetry for how
  // much of production has been backfilled. Once this number trends
  // to zero per school, we can disable legacyFallback for that school.
  if (result.resolved && result.path !== 'enrollments') {
    zkLog('info', 'PHASE1_LEGACY_PATH_HIT', {
      deviceUserId, deviceSn, schoolId, path: result.path,
    });
  }

  return {
    studentId: result.studentId,
    staffId:   result.staffId,
    matched:   result.resolved,
    enrollmentId:   result.enrollmentId,
    personId:       result.personId,
    roleType:       result.roleType,
    resolutionPath: result.path,
    // resolutionScore is reserved for when the unified resolver
    // absorbs fuzzy auto-link (currently handled out-of-band via
    // src/app/api/zk-handler/route.ts:autoLinkPinFromName). Until
    // then, score is undefined here.
  };
}

/* Legacy resolveUser body was inlined here through BIO-5. Phase 1
 * lifts that logic into src/lib/biometric/identity/resolve.ts
 * (function legacyResolve) so it is no longer duplicated. Rollback
 * path is `git revert` against this commit. */


/**
 * Process USERINFO data pushed by device after a DATA QUERY USERINFO command.
 * Captures every record into device_user_directory, then maps PINs to
 * existing learners/staff ONLY when the name match is deterministic
 * (Phase 1E). Everything else lands in pending_device_users for
 * operator triage. Never creates people/students rows from device data.
 */
async function processUserInfo(
  deviceSn: string,
  records: Record<string, string>[],
  schoolId: number,
): Promise<void> {
  let created = 0;
  let skipped = 0;
  let learnersCreated = 0;

  for (const record of records) {
    const userId = record.USERID || record.PIN;
    if (!userId) continue;

    const name = (record.NAME || record.USERNAME || '').trim();
    const cardNo = record.CARDNO || record.CARD || '';
    const deviceUserId = String(userId).trim();

    // BIO-8 — capture into directory before any other processing.
    // Runs even if name looks admin-ish (the directory is the
    // forensic source of truth for what the device knows). Skip
    // happens below for the create-student path only.
    await captureDeviceUserDirectory(
      deviceSn, deviceUserId, name, schoolId,
      { card: cardNo, priv: record.PRI || record.PRIV },
    );

    // Phase 2I — the device just confirmed it holds this PIN.
    if (schoolId) {
      touchEnrollmentSeen(schoolId, parseInt(deviceUserId, 10) || 0).catch(() => {});
    }

    // Skip unnamed / admin accounts
    if (!name || name.toLowerCase() === 'admin') {
      skipped++;
      continue;
    }

    try {
      // Check if this device user already has a student record linked
      const existingMapping = await query(
        `SELECT student_id FROM zk_user_mapping
         WHERE device_user_id = ? AND school_id = ? AND student_id IS NOT NULL LIMIT 1`,
        [deviceUserId, schoolId],
      );

      if (existingMapping?.[0]?.student_id) {
        // Already linked — just update card number if changed
        await query(
          `UPDATE zk_user_mapping SET
             card_number = COALESCE(NULLIF(?, ''), card_number),
             device_sn = COALESCE(?, device_sn),
             updated_at = CURRENT_TIMESTAMP
           WHERE device_user_id = ? AND school_id = ?`,
          [cardNo || null, deviceSn, deviceUserId, schoolId],
        );
        created++;
        continue;
      }

      // ── PHASE 1E — deterministic-or-pending identity resolution ──
      //
      // The old behaviour here was the audit's CRITICAL violation pair:
      //   (a) exact first/last name match with LIMIT 1 — two learners
      //       sharing a name silently mapped the PIN to the lower id;
      //   (b) unmatched names CREATED phantom people+students rows.
      //
      // Both are gone. autoLinkPinFromName applies the deterministic
      // policy (full-score, no plausible runner-up) and writes through
      // the enrollment service (canonical + legacy mirror). Anything
      // weaker — including exact-name ties — lands in
      // pending_device_users for operator triage. NO people/students
      // rows are ever created from device-supplied names.
      if (await autoLinkPinFromName(deviceSn, deviceUserId, name, schoolId)) {
        created++;
        learnersCreated++;
        zkLog('info', 'USERINFO_LINKED_DETERMINISTIC', { userId, name, schoolId });
      } else {
        // autoLinkPinFromName already recorded the pending_device_users
        // row (pending or ambiguous) with candidate evidence.
        skipped++;
        zkLog('info', 'USERINFO_QUEUED_PENDING', { userId, name, schoolId });
      }
    } catch (err) {
      skipped++;
      zkLog('warn', 'USERINFO_UPSERT_SKIP', { userId, error: String(err) });
    }
  }

  // Mark any pending DATA QUERY USERINFO commands as acknowledged
  try {
    await query(
      `UPDATE zk_device_commands
       SET status = 'acknowledged', ack_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE device_sn = ? AND command LIKE '%USERINFO%' AND status = 'sent'`,
      [deviceSn],
    );
  } catch { /* non-critical */ }

  // Complete any operator-requested ADMS inventory run with the device's
  // actual response — this is what makes the over-the-air "Sync Users
  // From Device" produce a real, device-sourced count. Best-effort.
  if (schoolId) {
    try {
      const invUsers = records
        .map(r => ({
          pin: String(r.USERID || r.PIN || '').trim(),
          name: (r.NAME || r.USERNAME || '').trim(),
          card: r.CARDNO || r.CARD || null,
          privilege: r.PRI != null ? Number(r.PRI) : (r.PRIV != null ? Number(r.PRIV) : null),
        }))
        .filter(u => u.pin);
      if (invUsers.length > 0) {
        await completeAdmsInventoryRun(schoolId, deviceSn, invUsers);
      }
      // Realtime count refresh from the directory (covers unsolicited
      // USERINFO pushes that aren't part of an operator-requested run).
      await refreshLiveCountFromDirectory(deviceSn);
    } catch (err) {
      zkLog('warn', 'INVENTORY_RUN_COMPLETE_FAILED', { deviceSn, error: String(err) });
    }
  }

  zkLog('info', 'USERINFO_PROCESSED', { deviceSn, created, skipped, learnersCreated, total: records.length });

  // ── Backfill: retroactively match any unmatched attendance logs ──
  if (created > 0) {
    try {
      const backfillResult: any = await query(
        `UPDATE zk_attendance_logs al
         JOIN zk_user_mapping m
           ON m.device_user_id = al.device_user_id
          AND (m.device_sn = al.device_sn OR m.device_sn IS NULL)
          AND m.school_id = al.school_id
         SET al.student_id = m.student_id,
             al.staff_id  = m.staff_id,
             al.matched    = 1
         WHERE al.device_sn = ?
           AND al.matched = 0
           AND m.student_id IS NOT NULL`,
        [deviceSn],
      );
      const backfilled = backfillResult?.affectedRows || 0;
      if (backfilled > 0) {
        zkLog('info', 'ATTENDANCE_BACKFILL', { deviceSn, backfilled });
      }
    } catch (err) {
      zkLog('warn', 'ATTENDANCE_BACKFILL_FAILED', { deviceSn, error: String(err) });
    }
  }
}

/**
 * A FACE template arrived (BIODATA TYPE 2 / 9). Only the fact is recorded — never the bytes — and it is
 * never treated as a fingerprint. A person whose first biometric is a face becomes active like a fingerprint would.
 */
async function processFace(deviceSn: string, bio: BioRecord, schoolId: number): Promise<void> {
  const enrollment = await lookupEnrollmentForCapture(schoolId, parseInt(bio.pin, 10) || 0);
  if (!enrollment) {
    zkLog('info', 'FACE_UNMAPPED', { deviceSn, pin: bio.pin, type: bio.type });
    return;
  }
  await recordFaceCaptured({ schoolId, enrollmentId: enrollment.enrollmentId, deviceSn, size: bio.size, bioType: bio.type });
  const activated = await completeEnrollmentCapture(enrollment.enrollmentId);
  zkLog('info', 'FACE_CAPTURED', { deviceSn, pin: bio.pin, type: bio.type, size: bio.size, enrollmentId: enrollment.enrollmentId, enrollmentActivated: activated });
}

/**
 * Process a fingerprint template received from the device via OPERLOG.
 * Format: FP PIN={pin}\tFID={fid}\tSize={size}\tValid={v}\tTMP={base64data}
 *
 * This is sent when someone enrolls their fingerprint locally on the K40 device.
 * We store it in student_fingerprints (if the PIN maps to a student).
 */
async function processFingerprint(
  deviceSn: string,
  pin: string,
  fid: string,
  size: string,
  valid: string,
  templateData: string,
  schoolId: number,
): Promise<void> {
  // PHASE 1B — canonical-first identity for the arriving template.
  // lookupEnrollmentForCapture also matches 'pending_capture' rows so
  // a template arriving after a DRAIS-initiated enrollment completes
  // that enrollment instead of orphaning.
  const enrollment = await lookupEnrollmentForCapture(schoolId, parseInt(pin, 10) || 0);

  // Legacy fallback for PINs that predate canonical enrollments.
  // School-scoped (Phase 1F) — no cross-school template attribution.
  let studentId: number | null =
    enrollment?.roleType === 'student' ? enrollment.roleRefId : null;
  let staffId: number | null =
    enrollment?.roleType === 'staff' ? enrollment.roleRefId : null;
  if (!enrollment) {
    const mapping = await query(
      `SELECT student_id, staff_id FROM zk_user_mapping
       WHERE device_user_id = ? AND (device_sn = ? OR device_sn IS NULL)
         AND school_id = ?
       LIMIT 1`,
      [pin, deviceSn, schoolId],
    );
    studentId = mapping?.[0]?.student_id || null;
    staffId = mapping?.[0]?.staff_id || null;
  }

  // Canonical template store + lifecycle completion — runs for BOTH
  // students and staff (legacy student_fingerprints below remains
  // student-only for its existing readers).
  if (enrollment) {
    try {
      const t = await recordTemplate({
        enrollmentId: enrollment.enrollmentId,
        fingerIndex: parseInt(fid, 10) || 0,
        templateBytes: templateData,
        templateSize: parseInt(size, 10) || null,
        capturedDeviceSn: deviceSn,
      });
      if (t.templateId) {
        const queued = await queueDistributionsForSchool(t.templateId, schoolId, deviceSn);
        const activated = await completeEnrollmentCapture(enrollment.enrollmentId);
        zkLog('info', 'PHASE4_TEMPLATE_RECORDED', {
          enrollmentId: enrollment.enrollmentId,
          templateId: t.templateId,
          distributionsQueued: queued,
          enrollmentActivated: activated,
        });
      }
    } catch (err) {
      zkLog('warn', 'PHASE4_TEMPLATE_RECORD_FAILED', {
        deviceSn, pin, error: String(err),
      });
    }
  }

  if (studentId) {
    // Map ZK FID (0-9) to finger_position enum
    // ZK convention: 0-4 = right hand (thumb→pinky), 5-9 = left hand (thumb→pinky)
    const fidNum = parseInt(fid, 10) || 0;
    const fingerNames = ['thumb', 'index', 'middle', 'ring', 'pinky'];
    const fingerPosition = fingerNames[fidNum % 5] || 'unknown';
    const hand = fidNum < 5 ? 'right' : 'left';

    // Resolve device_id from sn
    const deviceRow = await query('SELECT id FROM devices WHERE sn = ? LIMIT 1', [deviceSn]);
    const deviceId = deviceRow?.[0]?.id || null;

    // Upsert into student_fingerprints (legacy reader contract).
    await query(
      `INSERT INTO student_fingerprints
         (school_id, student_id, device_id, finger_position, hand, template_data,
          template_format, quality_score, enrollment_timestamp, is_active, status)
       VALUES (?, ?, ?, ?, ?, ?, 'ZK_ADMS', ?, CURRENT_TIMESTAMP, 1, 'active')
       ON DUPLICATE KEY UPDATE
         template_data = VALUES(template_data),
         quality_score = VALUES(quality_score),
         enrollment_timestamp = CURRENT_TIMESTAMP,
         is_active = 1,
         status = 'active'`,
      [
        schoolId,
        studentId,
        deviceId,
        fingerPosition,
        hand,
        templateData,
        parseInt(size, 10) || 0,
      ],
    );
    zkLog('info', 'FP_CAPTURED', { deviceSn, pin, fid, size, studentId, fingerPosition, hand, valid });
    // (Canonical biometric_templates write + distribution queueing +
    // pending_capture completion happen above, before this legacy
    // student_fingerprints block — they run for staff templates too.)
  } else if (staffId && enrollment) {
    // Staff template: canonical biometric_templates (written above) is
    // the storage — there is no legacy staff_fingerprints table.
    zkLog('info', 'FP_CAPTURED_STAFF', { deviceSn, pin, fid, size, staffId, valid });
  } else {
    // PHASE BIO-4: store the orphan template so an admin can claim it
    // later. The previous behaviour was to log FP_CAPTURED_UNMAPPED
    // and drop the bytes — operators believed the enrollment had
    // succeeded but no template was ever stored, so subsequent
    // scans returned 'Unrecognized'.
    //
    // We INSERT IGNORE on (device_sn, pin, fid) so if the same
    // finger is re-enrolled the orphan row updates instead of
    // duplicating. The admin claim flow promotes a chosen orphan to
    // student_fingerprints by writing the matching zk_user_mapping
    // row + re-running processFingerprint over the orphan template.
    //
    // The table is created on first write — see CREATE TABLE IF
    // NOT EXISTS guard. No migration file required (idempotent on
    // every handler boot).
    try {
      await query(
        `CREATE TABLE IF NOT EXISTS fingerprint_orphans (
           id              BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
           school_id       BIGINT       DEFAULT NULL,
           device_sn       VARCHAR(64)  NOT NULL,
           device_user_id  VARCHAR(64)  NOT NULL,
           finger_id       VARCHAR(8)   NOT NULL,
           template_size   INT          DEFAULT NULL,
           template_data   LONGTEXT     NOT NULL,
           valid_flag      VARCHAR(8)   DEFAULT NULL,
           captured_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
           claimed_at      DATETIME     DEFAULT NULL,
           claimed_by      BIGINT       DEFAULT NULL,
           claimed_student_id BIGINT    DEFAULT NULL,
           claimed_staff_id   BIGINT    DEFAULT NULL,
           UNIQUE KEY uk_orphan (device_sn, device_user_id, finger_id),
           KEY idx_orphan_unclaimed (claimed_at, device_sn),
           KEY idx_orphan_school (school_id, captured_at)
         ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
        [],
      );
      await query(
        `INSERT INTO fingerprint_orphans
           (school_id, device_sn, device_user_id, finger_id,
            template_size, template_data, valid_flag, captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE
           template_data = VALUES(template_data),
           template_size = VALUES(template_size),
           valid_flag    = VALUES(valid_flag),
           captured_at   = NOW(),
           claimed_at    = NULL,
           claimed_by    = NULL,
           claimed_student_id = NULL,
           claimed_staff_id   = NULL`,
        [schoolId, deviceSn, pin, fid, parseInt(size, 10) || null, templateData, valid],
      );
      zkLog('info', 'FP_ORPHAN_STORED', { deviceSn, pin, fid, size, staffId, valid });
    } catch (err) {
      zkLog('warn', 'FP_ORPHAN_STORE_FAILED', { deviceSn, pin, fid, error: String(err) });
    }
    zkLog('info', 'FP_CAPTURED_UNMAPPED', { deviceSn, pin, fid, size, staffId, valid });
  }
}

// ─── HTTP Handlers ────────────────────────────────────────────────────────────

/**
 * GET /iclock/cdata  (or /iclock/getrequest)
 *
 * Purpose: Device handshake + heartbeat + command delivery
 *
 * The device sends GET periodically (configurable interval, typically 60s).
 * Query params include: SN, options, pushver, language, ...
 *
 * Response:
 *   - "OK"        → no commands pending
 *   - "C:id:cmd"  → deliver one command
 */
async function handleGET(req: NextRequest) {
  const sn = getSerialNumber(req);
  const url = new URL(req.url);
  const { qs, machineKey } = readAddress(url);
  const ip = getClientIP(req);
  const ua = req.headers.get('user-agent') || '';
  const options = url.searchParams.get('options');
  const pushVer = url.searchParams.get('pushver');

  try {
    zkLog('info', 'HEARTBEAT', { sn, ip, qs });

    // Phase 0 — heartbeat-driven outbox pump. The Vercel hobby plan
    // cannot schedule a drain cron, so device heartbeats (every
    // ~30-60s per device) act as the scheduler. Throttled per-process
    // inside the helper; fire-and-forget; never blocks the response —
    // but "fire-and-forget" alone is not enough on Vercel: once this
    // handler's response is sent, the platform is free to freeze/kill
    // the function immediately, including any still-running promise
    // that isn't explicitly kept alive. drainNotificationOutbox() claims
    // a whole batch (up to 50 rows, flipped queued→sending) up front,
    // then sends them ONE AT A TIME in a for-loop — so a freeze mid-loop
    // leaves every row after that point stuck at 'sending' forever,
    // which the drain's own 15-minute self-heal sweep later closes out
    // as 'expired' / "Interrupted while sending; delivery unknown - not
    // retried". Confirmed live at Nakifuma: a batch of DEPARTED SMS sent
    // in the same run had several expire this way — not a provider
    // (UgaText/Africa's Talking) problem, a function-lifetime one.
    // after() is Next's own mechanism for exactly this: run code after
    // the response is sent without it being eligible for an early kill.
    after(() => drainOutboxOpportunistically());

    // Same pattern for the device-status sweep (offline-flip + alerts +
    // command timeouts) — found 2026-08-18 to have never run at all,
    // since it was written for a dedicated cron slot this plan doesn't
    // have and was never migrated to ride real traffic like the outbox
    // drain above was. Its own design calls for a 2-minute staleness
    // threshold, which only means something if it runs roughly that
    // often — the daily job-runner fan-out alone (device_status_sweep)
    // is a floor, not the real mechanism. Same freeze risk as the outbox
    // drain above, same fix.
    after(() => runDeviceStatusSweepOpportunistically());
    // Mobile money payments whose callback never came.
    after(() => reconcileOpportunistically(async () => { await (await import('@/lib/wallet/service')).reconcileWithdrawals(); await (await import('@/lib/subscriptions/service')).subscriptionUpkeep(); }));

    // Phase 1A — make the ADMS devices shape reproducible (the audit
    // found the sn-keyed table existed only as runtime drift). Gated
    // per-process; a no-op after the first call.
    ensureDevicesCanonicalSchema().catch(() => {});
    // A never-seen SN resolves to schoolId=null below, which used to
    // violate school_id NOT NULL on every table this handler writes to
    // and get silently swallowed — see ensureDeviceSchoolIdNullable's
    // doc comment. Gated per-process; a no-op once already nullable.
    ensureDeviceSchoolIdNullable().catch(() => {});

    if (!sn) {
      zkLog('warn', 'NO_SERIAL_NUMBER', { ip, qs });
      // Still save raw even without SN — evidence is evidence
      saveRawLog(null, 'GET', qs, null, null, ip, ua, null, '/iclock/cdata', 1).catch(() => {});
      return textResponse('OK');
    }

    const schoolId = await getDeviceSchoolId(sn);

    // Materialise today's absences (and send their parent SMS) shortly after
    // the school's configured absence cutoff — the heartbeat is the clock.
    // Throttled to one check per school per 5 minutes inside the helper.
    if (schoolId) {
      after(async () => {
        const { finalizeTodayWhenDue } = await import('@/lib/attendance/finalize-day');
        await finalizeTodayWhenDue(schoolId).catch((err) => console.warn('[zk-handler] finalize-today failed:', err));
      });
    }

    // Fire-and-forget: log raw traffic + upsert device + system log + observability + sync state
    const rawLogPromise = saveRawLog(sn, 'GET', qs, null, null, ip, ua, null, '/iclock/cdata', schoolId).catch(() => {});
    const upsertPromise = upsertDevice(sn, ip, options, pushVer, schoolId);
    const sysLogPromise = logSystemEvent(sn, 'HEARTBEAT', 'INCOMING', qs, ip, ua);
    const heartbeatLogPromise = logDeviceEvent({
      deviceSn:   sn,
      ipAddress:  ip,
      eventType:  'HEARTBEAT',
      status:     'success',
      schoolId,
    });
    const syncStatePromise = updateDeviceSyncState(sn, schoolId);

    // Check command queue. A stopped machine gets no commands; they wait for it.
    const pending = (await machineGate(sn, machineKey)).allowed ? await getPendingCommand(sn) : null;

    // Await background writes (don't block response but ensure they complete)
    await Promise.allSettled([rawLogPromise, upsertPromise, sysLogPromise, heartbeatLogPromise, syncStatePromise]);

    if (pending) {
      zkLog('info', 'COMMAND_DELIVERED', {
        sn,
        commandId: pending.id,
        command: pending.command.substring(0, 200),
        batchSize: pending.batchIds?.length || 1,
      });
      await markCommandSent(pending.id, pending.batchIds);
      // Log outgoing command to system_logs
      await logSystemEvent(sn, 'COMMAND_SENT', 'OUTGOING',
        JSON.stringify({
          commandId: pending.id,
          command: pending.command.substring(0, 200),
          batchSize: pending.batchIds?.length || 1,
        }), ip, ua);
      return textResponse(`C:${pending.id}:${pending.command}`);
    }

    return textResponse('OK');
  } catch (err) {
    zkLog('error', 'GET_HANDLER_ERROR', { sn, error: String(err) });
    // Capture in observability table (best-effort, schoolId defaults to 1)
    logDeviceEvent({
      deviceSn:     sn,
      ipAddress:    ip,
      eventType:    'ERROR',
      status:       'failed',
      errorMessage: String(err),
      schoolId:     1,
    }).catch(() => {});
    return textResponse('OK'); // NEVER break protocol
  }
}

/**
 * POST /iclock/cdata
 *
 * RAW-FIRST PIPELINE:
 *   1. Read body
 *   2. MANDATORY: Save raw to zk_raw_logs (if this fails → error, but still return OK)
 *   3. Parse
 *   4. Per-record: Save to zk_parsed_logs + zk_attendance_logs + match
 *   5. Every record gets a row in zk_parsed_logs (success OR failure)
 *
 * The `table` query param tells us what kind of data:
 *   - ATTLOG   → attendance punches (default)
 *   - OPERLOG  → operation log (stored raw, not processed as punches)
 *   - USERINFO → user list (response to DATA QUERY USERINFO command)
 */
async function handlePOST(req: NextRequest) {
  const sn = getSerialNumber(req);
  const url = new URL(req.url);
  const { qs, machineKey, path } = readAddress(url);
  const ip = getClientIP(req);
  const ua = req.headers.get('user-agent') || '';
  const table = (url.searchParams.get('table') || 'ATTLOG').toUpperCase();

  // Same self-heal as GET — POST can arrive first (e.g. a device that
  // reconnects mid-sync) and would hit the same NOT NULL violation.
  ensureDevicesCanonicalSchema().catch(() => {});
  ensureDeviceSchoolIdNullable().catch(() => {});

  // Capture select headers (avoid leaking auth tokens — only device-relevant ones)
  const headerObj: Record<string, string> = {};
  for (const key of ['content-type', 'content-length', 'user-agent', 'x-forwarded-for', 'x-real-ip']) {
    const val = req.headers.get(key);
    if (val) headerObj[key] = val;
  }

  let rawBody = '';
  let rawLogId: number | null = null;
  let schoolId: number | null = null; // resolved from device record
  let gate: Gate = { allowed: true, reason: null, schoolId: null };

  try {
    // ════════════════════════════════════════════════════════════════════════
    // STEP 1: Read body
    // ════════════════════════════════════════════════════════════════════════
    rawBody = await req.text();

    zkLog('info', 'DATA_RECEIVED', {
      sn, ip, table,
      bodyLength: rawBody.length,
      bodyPreview: rawBody.substring(0, 200),
    });

    // Resolve school + whether this machine may count scans ASAP (needed for
    // the raw log and for the gate below).
    if (sn) {
      const drow = (await query(
        'SELECT school_id, status FROM devices WHERE sn = ? LIMIT 1', [sn],
      ).catch(() => [])) as any[];
      schoolId = drow[0]?.school_id ?? null;
      // Nobody's machine: a scan now may be the proof a school is waiting for (Add New Machine).
      if (table === 'ATTLOG' && path !== 'devicecmd' && (schoolId == null || drow[0]?.status === 'released')) {
        schoolId = (await proveClaim(sn, parseZKBody(rawBody, table).records.filter((x) => x.USERID && normalizeCheckTime(x.CHECKTIME ?? '')).length)) ?? schoolId;
      }
      gate = await machineGate(sn, machineKey);
    }

    // ════════════════════════════════════════════════════════════════════════
    // STEP 2: MANDATORY — Save raw to zk_raw_logs BEFORE any processing
    //         Even if SN is missing, we still store the raw payload.
    // ════════════════════════════════════════════════════════════════════════
    try {
      rawLogId = await saveRawLog(
        sn, 'POST', qs, rawBody, null, ip, ua,
        headerObj, '/iclock/cdata', schoolId,
      );
    } catch (rawErr) {
      // Raw save failed — log loudly, but don't crash the device connection
      zkLog('error', 'RAW_SAVE_CRITICAL_FAILURE', { sn, error: String(rawErr), bodyLength: rawBody.length });
      // Best-effort: try observability table
      logDeviceEvent({
        deviceSn: sn, ipAddress: ip, eventType: 'ERROR',
        rawPayload: rawBody.substring(0, 1000),
        status: 'failed', errorMessage: `RAW_SAVE_FAILED: ${String(rawErr)}`, schoolId,
      }).catch(() => {});
      // Still return OK — we must not break the device
      return textResponse('OK');
    }

    // If no SN, raw is saved (above), but we can't process further
    if (!sn) {
      zkLog('warn', 'POST_NO_SERIAL', { ip, rawLogId, bodyPreview: rawBody.substring(0, 100) });
      return textResponse('OK');
    }

    // ════════════════════════════════════════════════════════════════════════
    // STEP 2b: Handle command acknowledgments (path=devicecmd)
    //
    // When a device receives C:{id}:{command}, it POSTs back:
    //   path=devicecmd  body: "ID={id}&Return={code}&CMD={type}\n"
    //   Return=0 → success, Return=-1002 → unsupported, etc.
    // ════════════════════════════════════════════════════════════════════════
    if (path === 'devicecmd') {
      try {
        const params = new URLSearchParams(rawBody.replace(/\n$/, ''));
        const cmdId = params.get('ID');
        const returnCode = parseInt(params.get('Return') || '', 10);

        if (cmdId) {
          if (returnCode === 0) {
            // Mark the primary command as acknowledged
            await query(
              `UPDATE zk_device_commands
               SET status = 'acknowledged', ack_at = CURRENT_TIMESTAMP,
                   error_message = NULL, updated_at = CURRENT_TIMESTAMP
               WHERE id = ? AND status = 'sent'`,
              [cmdId],
            );

            // BATCH ACK: If this was a batched USERINFO delivery,
            // all individual commands were marked 'sent' together.
            // Mark ALL sent USERINFO commands for this device as acknowledged.
            const batchAck = await query(
              `UPDATE zk_device_commands
               SET status = 'acknowledged', ack_at = CURRENT_TIMESTAMP,
                   error_message = NULL, updated_at = CURRENT_TIMESTAMP
               WHERE device_sn = ? AND status = 'sent'
                 AND command LIKE 'DATA UPDATE USERINFO PIN=%'`,
              [sn],
            );
            const batchCount = (batchAck as any)?.affectedRows || 0;

            zkLog('info', 'COMMAND_ACK', {
              sn, commandId: cmdId, returnCode, newStatus: 'acknowledged',
              cmd: params.get('CMD') || '',
              batchAcknowledged: batchCount,
            });
          } else {
            // Non-zero return code — check whether to retry or permanently fail.
            // markCommandSent() already incremented retry_count when the command
            // was delivered, so retry_count reflects how many deliveries have
            // been attempted so far.
            const cmdRows = await query(
              `SELECT retry_count, max_retries FROM zk_device_commands WHERE id = ?`,
              [cmdId],
            ).catch(() => null);

            const retryCount = Number(cmdRows?.[0]?.retry_count ?? 0);
            const maxRetries = Number(cmdRows?.[0]?.max_retries ?? 0);

            if (retryCount < maxRetries) {
              // Still have retries left — reset to pending so the device
              // gets another chance on its next heartbeat.
              // Also reset any batched USERINFO commands back to pending.
              await query(
                `UPDATE zk_device_commands
                 SET status = 'pending', error_message = ?,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND status = 'sent'`,
                [`Retrying (code ${returnCode}, attempt ${retryCount}/${maxRetries})`, cmdId],
              );
              // Reset batched USERINFO commands too
              await query(
                `UPDATE zk_device_commands
                 SET status = 'pending', error_message = ?,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE device_sn = ? AND status = 'sent'
                   AND command LIKE 'DATA UPDATE USERINFO PIN=%'`,
                [`Batch retry (code ${returnCode})`, sn],
              );
              zkLog('info', 'COMMAND_RETRY', {
                sn, commandId: cmdId, returnCode,
                retryCount, maxRetries, cmd: params.get('CMD') || '',
              });
            } else {
              // Max retries exhausted — permanently failed.
              // Also fail any batched USERINFO commands.
              await query(
                `UPDATE zk_device_commands
                 SET status = 'failed', ack_at = CURRENT_TIMESTAMP,
                     error_message = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND status = 'sent'`,
                [`Device returned code ${returnCode}`, cmdId],
              );
              await query(
                `UPDATE zk_device_commands
                 SET status = 'failed', ack_at = CURRENT_TIMESTAMP,
                     error_message = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE device_sn = ? AND status = 'sent'
                   AND command LIKE 'DATA UPDATE USERINFO PIN=%'`,
                [`Batch failed (code ${returnCode})`, sn],
              );
              zkLog('info', 'COMMAND_FAILED', {
                sn, commandId: cmdId, returnCode,
                retryCount, maxRetries, cmd: params.get('CMD') || '',
              });
            }
          }
        }
      } catch (err) {
        zkLog('warn', 'DEVICECMD_PARSE_ERROR', { sn, error: String(err), body: rawBody.substring(0, 200) });
      }
      return textResponse('OK');
    }

    // ════════════════════════════════════════════════════════════════════════
    // STEP 3: Parse body
    // ════════════════════════════════════════════════════════════════════════
    const { records, lines } = parseZKBody(rawBody, table);

    zkLog('info', 'DATA_PARSED', {
      sn, table, recordCount: records.length,
      records: records.slice(0, 3),
    });

    // ── Observability ─────────────────────────────────────────────────────
    logDeviceEvent({
      deviceSn: sn, ipAddress: ip, eventType: 'DATA_RECEIVED',
      tableName: table, rawPayload: rawBody.substring(0, 65000),
      recordCount: records.length, status: 'success', schoolId,
    }).catch(() => {});

    logDeviceEvent({
      deviceSn: sn, eventType: 'DATA_PARSED', tableName: table,
      parsedJson: records.slice(0, 50), recordCount: records.length,
      status: 'success', schoolId,
    }).catch(() => {});

    // ════════════════════════════════════════════════════════════════════════
    // STEP 4: Per-record processing
    // ════════════════════════════════════════════════════════════════════════
    // ── Biometric template tables (TEMPLATEV10 / BIODATA) ──────────────
    // After a successful ENROLL_BIO, the device POSTs fingerprint templates
    // via table=templatev10 or table=biodata. The payload may contain:
    //   PIN, FID, SIZE, VALID, TMP (same fields as FP lines in OPERLOG)
    if (!gate.allowed) {
      // Not linked, not paid for, or taken out of service. It is still
      // acknowledged below so it moves on instead of re-sending forever, and
      // its scans are kept so a super admin can bring them back later.
      if (table === 'ATTLOG') await holdUpload({ sn, schoolId, rawLogId, reason: gate.reason!, records: records.length, body: rawBody });
      await logSystemEvent(sn, 'PUNCH', 'SKIPPED_DEVICE_OUT_OF_SERVICE',
        JSON.stringify({ reason: gate.reason, table, recordCount: records.length }), ip, ua);
    } else if (table === 'TEMPLATEV10' || table === 'BIODATA') {
      await logSystemEvent(sn, 'SYSTEM', 'INCOMING', rawBody.substring(0, 2000), ip, ua);

      for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        const rawLine = lines[i] || '';
        // BIODATA carries fingers AND faces (TYPE) and puts the finger slot in NO — see lib/biometric/biodata.ts.
        const bio = classifyBioRecord(rec);
        const pin = bio.pin;
        const tmp = bio.template;

        if (pin && tmp) {
          try {
            if (bio.kind === 'face') await processFace(sn, bio, schoolId);
            else if (bio.kind === 'finger') {
              await processFingerprint(sn, pin, String(bio.fingerIndex), String(bio.size), bio.valid, tmp, schoolId);
            } else zkLog('info', 'BIODATA_UNSUPPORTED_TYPE', { sn, pin, type: bio.type });
          } catch (err) {
            zkLog('warn', `${table}_FP_ERROR`, { sn, pin, fid: bio.fingerIndex, kind: bio.kind, error: String(err) });
          }
          await saveParsedLog({
            rawLogId: rawLogId!, deviceSn: sn, schoolId,
            tableName: table, rawLine: rawLine.substring(0, 2000),
            userId: pin, status: 'success',
          });
        } else {
          // Record without template — save for reference
          await saveParsedLog({
            rawLogId: rawLogId!, deviceSn: sn, schoolId,
            tableName: table, rawLine: rawLine.substring(0, 2000),
            userId: pin || null, status: pin && !tmp ? 'failed' : 'success',
            errorMessage: pin && !tmp ? 'No template data in record' : undefined,
          });
        }
      }
    } else if (table === 'USERINFO') {
      await logSystemEvent(sn, 'USERINFO', 'INCOMING', rawBody.substring(0, 2000), ip, ua);
      await processUserInfo(sn, records, schoolId);

      // Save each USERINFO record to zk_parsed_logs
      for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        const userId = rec.USERID || rec.PIN || '';
        await saveParsedLog({
          rawLogId: rawLogId!, deviceSn: sn, schoolId,
          tableName: 'USERINFO', rawLine: lines[i] || '',
          userId, status: 'success',
        });
      }
    } else if (table === 'OPERLOG') {
      // OPERLOG contains mixed data: OPLOG lines, FP templates, USER records.
      //
      // REPLY FIRST, PROCESS AFTER. A directory upload arrives as 128-user batches (~16 KB). Doing the
      // per-user work (directory upsert + fuzzy auto-link + parsed-log insert, x128, sequentially)
      // before replying made the device's HTTP request time out, so it never accepted the batch and
      // re-sent it every minute — for days — while its punches (ATTLOG) waited behind it on the
      // device (Nakifuma, 14–19 Oct 2026). The raw upload is already saved (STEP 2), so nothing is
      // lost by acknowledging now; everything below runs in after() and logs its own failures.
      logSystemEvent(sn, 'SYSTEM', 'INCOMING', rawBody.substring(0, 2000), ip, ua).catch(() => {});
      const operRecords = records;
      const operLines = lines;
      after(async () => {
        try {
          // The device re-sending a batch it already gave us: don't redo 128 users' work or write
          // another 128 parsed rows each minute — just record the loop so it is visible.
          const repeats = await detectUploadLoop(sn, rawLogId, 'OPERLOG', schoolId);
          if (repeats > 1) return;

          const parsedRows: Array<Parameters<typeof saveParsedLog>[0]> = [];
          let liveCountDirty = false;
          for (let i = 0; i < operRecords.length; i++) {
            const rec = operRecords[i];
            const rawLine = (operLines[i] || '').substring(0, 2000);

            // ── FP template: device sends after local fingerprint enrollment ──
            // Format: FP PIN=4\tFID=6\tSize=816\tValid=1\tTMP=<base64data>
            const fpPin = rec['FP PIN'] || rec.PIN;
            if (fpPin && rec.FID && rec.TMP) {
              try {
                await processFingerprint(sn, fpPin, rec.FID, rec.SIZE || '0', rec.VALID || '1', rec.TMP, schoolId);
              } catch (err) {
                zkLog('warn', 'FP_PROCESS_ERROR', { sn, pin: fpPin, fid: rec.FID, error: String(err) });
              }
              parsedRows.push({ rawLogId: rawLogId!, deviceSn: sn, schoolId: schoolId as number, tableName: 'OPERLOG', rawLine, userId: fpPin, status: 'success' });
              continue;
            }

            // ── USER record: device confirms user info ──
            // Format: USER PIN=4\tName=...\tPri=0\tPasswd=\tCard=\tGrp=1\t...
            const userPin = rec['USER PIN'];
            if (userPin) {
              // BIO-8 — capture (sn, pin) → name so the popup can show the
              // human-readable name on a future unmatched punch.
              const userName = (rec.NAME || rec.USERNAME || '').trim();
              if (userName) {
                try {
                  await captureDeviceUserDirectory(
                    sn, userPin, userName, schoolId,
                    { card: rec.CARD || rec.CARDNO, priv: rec.PRI },
                  );
                  // BIO-9 — and try to bind the PIN to the real learner/staff
                  // member that name fuzzy-resolves to. Without this, an
                  // enrollment that came through DRAIS leaves zk_user_mapping
                  // empty for the new PIN and the very next punch shows
                  // "Unrecognized ID" in the live popup. Conservative: only
                  // links when the top match is unambiguous.
                  await autoLinkPinFromName(sn, userPin, userName, schoolId);
                } catch (err) {
                  zkLog('warn', 'OPERLOG_USER_PROCESS_ERROR', { sn, pin: userPin, error: String(err) });
                }
              }
              // Phase 2I — the device just confirmed it knows this PIN.
              if (schoolId) {
                touchEnrollmentSeen(schoolId, parseInt(userPin, 10) || 0).catch(() => {});
                liveCountDirty = true;
              }
              parsedRows.push({ rawLogId: rawLogId!, deviceSn: sn, schoolId: schoolId as number, tableName: 'OPERLOG', rawLine, userId: userPin, status: 'success' });
              continue;
            }

            // ── OPLOG or other OPERLOG record ──
            parsedRows.push({ rawLogId: rawLogId!, deviceSn: sn, schoolId: schoolId as number, tableName: 'OPERLOG', rawLine, status: 'success' });
          }
          await saveParsedLogsBulk(parsedRows);
          // REALTIME COUNT: refresh the live on-device count from the directory once per batch
          // (it used to run once per user).
          if (liveCountDirty) refreshLiveCountFromDirectory(sn).catch(() => {});
        } catch (err) {
          zkLog('error', 'OPERLOG_DEFERRED_PROCESSING_FAILED', { sn, rawLogId, error: String(err) });
          logDeviceEvent({
            deviceSn: sn, eventType: 'ERROR', tableName: 'OPERLOG', status: 'failed', schoolId,
            errorMessage: `OPERLOG processing failed after acknowledgement (raw log ${rawLogId} is kept): ${String(err)}`,
          }).catch(() => {});
        }
      });
    } else {
      // ATTLOG (or OPERLOG mixed in) — process each record individually
      await logSystemEvent(sn, 'PUNCH', 'INCOMING',
        JSON.stringify({ recordCount: records.length, first: records[0] || null }), ip, ua);

      // Device time policy + per-device context, resolved ONCE per batch.
      // The policy (per school) decides whether to trust device time, use
      // server time, correct by drift, or flag for review — and whether
      // DRAIS may push a time-sync command to the device at all.
      const timePolicy = await resolveTimePolicy(schoolId);
      const deviceCtx = await getDeviceTimeContext(sn);
      // Prefer THIS batch's own measured drift over the last value that
      // happened to get persisted — a device's real drift moves (RTC crawl,
      // a reset, a battery swap), so correcting against a stale scalar
      // corrects the wrong amount (e.g. still applying an old 5h offset when
      // the device is actually only 2-3h off today). Falls back to the
      // last-known offset when the batch is too small to trust a median.
      const batchOffsetSeconds = measureBatchOffsetSeconds(
        records.map((r) => r.CHECKTIME),
        deviceCtx.tzOffsetMinutes ?? timePolicy.offsetMinutes,
      );
      // ADAPTIVE_DRIFT_NO_MEMORY (a device with a failing RTC that JUMPS
      // between unrelated readings, not smooth drift) never falls back to
      // the persisted devices.clock_offset_seconds — that memory can be
      // hours-to-days stale by the time the clock has already jumped to a
      // different state. Only a fresh, same-batch measurement is trusted;
      // otherwise the punch is left for decidePunchTime's own safe
      // fallback (server-now) rather than guessing from stale memory.
      const deviceClockOffset = batchOffsetSeconds
        ?? (timePolicy.policy === 'ADAPTIVE_DRIFT_NO_MEMORY' ? null : deviceCtx.clockOffsetSeconds);
      if (batchOffsetSeconds != null) persistDeviceClockOffset(sn, batchOffsetSeconds).catch(() => {});
      let anyMatchedEvaluated = false; // did any matched punch reach the engine?

      for (let i = 0; i < records.length; i++) {
        const record = records[i];
        const rawLine = lines[i] || '';

        // ── Skip OPERLOG records (stored raw but not processed as attendance) ──
        if (record._TYPE === 'OPERLOG') {
          await saveParsedLog({
            rawLogId: rawLogId!, deviceSn: sn, schoolId,
            tableName: 'OPERLOG', rawLine,
            status: 'success',
          });
          continue;
        }

        const userId = record.USERID;
        const rawCheckTime = record.CHECKTIME;

        // ── Validate minimum fields ──────────────────────────────────────
        if (!userId || !rawCheckTime) {
          await saveParsedLog({
            rawLogId: rawLogId!, deviceSn: sn, schoolId,
            tableName: table, rawLine,
            userId: userId || null, checkTime: null,
            status: 'failed', errorMessage: `Missing required fields: USERID=${userId || 'EMPTY'}, CHECKTIME=${rawCheckTime || 'EMPTY'}`,
          });
          continue;
        }

        const checkTime = normalizeCheckTime(rawCheckTime);
        if (!checkTime) {
          await saveParsedLog({
            rawLogId: rawLogId!, deviceSn: sn, schoolId,
            tableName: table, rawLine, userId,
            status: 'failed', errorMessage: `CHECKTIME normalization failed for: ${rawCheckTime}`,
          });
          continue;
        }

        // ── Device clock authority (actual-time, see device-clock.ts) ────
        // punch_at / check_time = the ACTUAL instant the punch happened (a
        // real UTC Date → the browser renders correct local time). The
        // device clock is trusted only when accurate; otherwise the real
        // instant is recovered from the learned offset (or the server
        // receive instant on the first faulty punch). Dedup keys on
        // device_reported_time (the punch identity), so a corrected instant
        // can differ between ACK re-sends without double-counting.
        const clock = decidePunchTime(checkTime, deviceClockOffset, timePolicy, deviceCtx.tzOffsetMinutes);
        const punchInstant = clock.punchInstant;          // Date (actual time)
        const deviceReportedTime = clock.deviceReportedTime; // identity / dedup
        // Only push a time-sync command to the device when the school has
        // OPTED IN (auto_sync_device_time). Otherwise DRAIS never changes
        // the device clock — it just records raw + corrected time.
        if (clock.needsResync && timePolicy.autoSyncDeviceTime) {
          queueDeviceTimeSync(schoolId, sn, clock.skewSeconds, deviceCtx.tzOffsetMinutes ?? timePolicy.offsetMinutes).catch(() => {});
        }
        if (clock.corrected) {
          zkLog('warn', 'DEVICE_CLOCK_CORRECTED', {
            deviceSn: sn, userId, deviceReported: deviceReportedTime,
            actualInstant: punchInstant.toISOString(), skewSeconds: clock.skewSeconds,
          });
        }

        // ── Match + Save attendance ──────────────────────────────────────
        try {
          const resolution = await resolveUser(userId, sn, schoolId);
          const { studentId, staffId, matched } = resolution;
          const verifyType = record.VERIFYTYPE ? parseInt(record.VERIFYTYPE, 10) || null : null;
          const ioMode    = record.INOUTMODE  ? parseInt(record.INOUTMODE, 10)  || null : null;

          // Save to zk_attendance_logs (existing system).
          // PHASE 0 — INSERT IGNORE + UNIQUE uk_punch (sn, pin,
          // check_time): ZKTeco devices re-send ATTLOG batches when an
          // ACK is missed. A re-sent punch must not duplicate the log
          // row, the canonical raw event, the popup event, the daily
          // count, or any downstream notification. Duplicate →
          // affectedRows 0 → everything below is skipped except the
          // forensic parsed-log row.
          const insLegacy = (await query(
            `INSERT IGNORE INTO zk_attendance_logs
               (school_id, device_sn, device_user_id, student_id, staff_id, check_time,
                verify_type, io_mode, log_id, work_code, matched, raw_log_id,
                device_reported_time, clock_skew_seconds, time_source, time_confidence)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              schoolId, sn, userId, studentId, staffId, punchInstant,
              verifyType,
              ioMode,
              record.LOGID || null,
              record.WORKCODE || null,
              matched ? 1 : 0,
              rawLogId,
              deviceReportedTime,
              clock.skewSeconds,
              clock.timeSource,
              clock.timeConfidence,
            ],
          )) as { insertId?: number; affectedRows?: number };
          const isDuplicatePunch =
            !insLegacy?.insertId || (insLegacy.affectedRows ?? 0) === 0;

          if (isDuplicatePunch) {
            zkLog('info', 'PUNCH_DUPLICATE_IGNORED', {
              deviceSn: sn, userId, checkTime, schoolId,
            });
          }

          // PHASE 7 — publish the SSE bus event AS EARLY AS POSSIBLE (right
          // after the legacy INSERT) so the identity popup starts enriching
          // without waiting for recordRawEvent + the engine below. The popup
          // re-reads everything it needs by scanId; rawEventId is optional.
          if (!isDuplicatePunch && insLegacy?.insertId) {
            try {
              publishEvent('attendance.event.recorded', {
                schoolId,
                scanId:       insLegacy.insertId,
                rawEventId:   null,
                deviceSn:     sn,
                deviceUserId: String(userId),
                matched,
                // Identity is already resolved here — forward it so the
                // lightweight /live-identity SSE needs no DB lookup.
                studentId:    studentId ?? null,
                staffId:      staffId ?? null,
                checkTime:    punchInstant.toISOString(),
              });
            } catch { /* isolated by bus */ }
          }

          // PHASE 3 — dual-write to attendance_raw_events + engine.
          // recordRawEvent is itself INSERT IGNORE (uk_raw_punch), so
          // even if the legacy key is missing the canonical journal
          // stays duplicate-free.
          if (!isDuplicatePunch) {
            try {
              const punchAt = punchInstant;
              const rawEventId = await recordRawEvent({
                schoolId,
                deviceSn: sn,
                deviceUserId: Number(userId),
                punchAt,
                deviceReportedTime,
                clockSkewSeconds: clock.skewSeconds,
                timeSource: clock.timeSource,
                timeConfidence: clock.timeConfidence,
                verifyType,
                ioMode,
                source: 'zkteco_push',
                enrollmentId: resolution.enrollmentId ?? null,
                personId:     resolution.personId ?? null,
                roleType:     resolution.roleType ?? null,
                roleRefId:    studentId ?? staffId ?? null,
                matched,
                resolutionPath:  resolution.resolutionPath ?? null,
                resolutionScore: resolution.resolutionScore ?? null,
                legacyTable: 'zk_attendance_logs',
                legacyId:    insLegacy?.insertId ?? null,
              });
              // PHASE 1D — resolution.personId is now hydrated for
              // legacy-path resolutions too (resolve.ts), so EVERY
              // matched punch reaches the classification engine.
              if (rawEventId && matched && resolution.personId) {
                // AWAIT so the day evaluation + notification enqueue finish
                // within this request (serverless can freeze a detached
                // promise before the outbox row is written → no SMS).
                try {
                  await evaluatePunch(rawEventId);
                  anyMatchedEvaluated = true;
                } catch (err) {
                  zkLog('warn', 'PHASE3_ENGINE_EVAL_FAILED', { rawEventId, error: String(err) });
                }
              }
            } catch (err) {
              zkLog('warn', 'PHASE3_RAW_EVENT_FAILED', {
                deviceUserId: userId, error: String(err),
              });
            }
          }

          // (SSE bus event already published right after the INSERT above,
          // so the popup is not gated on recordRawEvent / the engine.)

          // Save to zk_parsed_logs (per-record truth)
          await saveParsedLog({
            rawLogId: rawLogId!, deviceSn: sn, schoolId,
            tableName: table, rawLine, userId, checkTime,
            verifyType: record.VERIFYTYPE || null,
            inoutMode: record.INOUTMODE || null,
            workCode: record.WORKCODE || null,
            logId: record.LOGID || null,
            matched, studentId, staffId,
            status: 'success',
          });

          // Observability: PUNCH_SAVED
          logDeviceEvent({
            deviceSn: sn, eventType: 'PUNCH_SAVED', tableName: 'ATTLOG',
            userId, checkTime, matched, studentId, staffId,
            status: 'success', schoolId,
          }).catch(() => {});

          zkLog('info', 'PUNCH_SAVED', { deviceSn: sn, userId, checkTime, matched, studentId, staffId, schoolId });

        } catch (err) {
          // ── Record-level failure: save to zk_parsed_logs with error ────
          await saveParsedLog({
            rawLogId: rawLogId!, deviceSn: sn, schoolId,
            tableName: table, rawLine, userId, checkTime,
            verifyType: record.VERIFYTYPE || null,
            inoutMode: record.INOUTMODE || null,
            status: 'failed', errorMessage: String(err),
          });

          logDeviceEvent({
            deviceSn: sn, eventType: 'ERROR', tableName: 'ATTLOG',
            userId, checkTime, status: 'failed', errorMessage: String(err), schoolId,
          }).catch(() => {});

          zkLog('error', 'PUNCH_SAVE_FAILED', { deviceSn: sn, userId, checkTime: rawCheckTime, error: String(err) });
        }
      }

      // Kick the outbox drain after acknowledging the device request. Next's
      // after() keeps the send work alive without delaying the device response.
      if (anyMatchedEvaluated) {
        after(async () => {
          try {
            await drainNotificationOutbox();
          } catch (err) {
            zkLog('error', 'OUTBOX_DRAIN_FAILED', { deviceSn: sn, error: String(err) });
          }
        });
      }
    }

    // Update device last_activity
    try {
      await query(
        `UPDATE devices SET last_activity = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE sn = ?`,
        [sn],
      );
    } catch { /* non-critical */ }

    zkLog('info', 'DATA_PROCESSED', { sn, table, recordCount: records.length, rawLogId });
    // For data uploads, acknowledge the number of records accepted. This is
    // how the device advances its ATTLOG/OPERLOG upload cursor.
    // Any other table can loop the same way; detection only (processing above is unchanged).
    if (table !== 'OPERLOG' && rawLogId) after(() => detectUploadLoop(sn, rawLogId, table, schoolId).then(() => undefined));
    const ack = admsUploadAck(records.length);
    logDeviceEvent({
      deviceSn: sn, ipAddress: ip, eventType: 'DATA_ACK_SENT',
      tableName: table, rawPayload: ack, recordCount: records.length,
      status: 'success', schoolId,
    }).catch(() => {});
    return textResponse(ack);

  } catch (err) {
    zkLog('error', 'POST_HANDLER_ERROR', { sn, error: String(err), bodyLength: rawBody.length, rawLogId });

    // Best-effort: if raw wasn't saved yet, try now
    if (!rawLogId && rawBody) {
      saveRawLog(sn, 'POST', qs, rawBody, null, ip, ua, headerObj, '/iclock/cdata', schoolId).catch(() => {});
    }

    logSystemEvent(sn, 'ERROR', 'INCOMING',
      JSON.stringify({ error: String(err), bodyLength: rawBody.length }), ip, ua).catch(() => {});
    logDeviceEvent({
      deviceSn: sn, ipAddress: ip, eventType: 'ERROR',
      rawPayload: rawBody.substring(0, 1000),
      status: 'failed', errorMessage: String(err), schoolId,
    }).catch(() => {});

    return textResponse('OK'); // NEVER break protocol
  }
}

// ADMS devices always use the online school database, regardless of the
// desktop UI's selected mode. AsyncLocalStorage scopes that choice to this
// request and its async work without mutating the user's process-wide mode.
export function GET(req: NextRequest) {
  return withRequestDbMode('online', () => handleGET(req));
}

export function POST(req: NextRequest) {
  return withRequestDbMode('online', () => handlePOST(req));
}
