/** Reads and keeps a school's report setup in `school_settings`, and gathers what a report needs for it. */
import { query } from '@/lib/db';
import { cleanSetup, EMPTY_SETUP, type ReportSetup, type ScaleBand } from './report-setup';

const KEY = 'report_setup_v1';

export async function readReportSetup(schoolId: number): Promise<ReportSetup> {
  const rows = (await query('SELECT value_text FROM school_settings WHERE school_id = ? AND key_name = ? ORDER BY id DESC LIMIT 1', [schoolId, KEY])) as { value_text: string | null }[];
  if (!rows[0]?.value_text) return EMPTY_SETUP;
  return cleanSetup(JSON.parse(rows[0].value_text));
}

export async function writeReportSetup(schoolId: number, raw: unknown): Promise<ReportSetup> {
  const setup = cleanSetup(raw);
  const json = JSON.stringify(setup);
  if (Buffer.byteLength(json) > 60_000) throw new Error('This setup is too large to save. Remove profiles you no longer use.');
  const found = (await query('SELECT id FROM school_settings WHERE school_id = ? AND key_name = ? ORDER BY id DESC LIMIT 1', [schoolId, KEY])) as { id: number }[];
  if (found[0]) await query('UPDATE school_settings SET value_text = ? WHERE id = ? AND school_id = ?', [json, found[0].id, schoolId]);
  else await query('INSERT INTO school_settings (school_id, key_name, value_text) VALUES (?, ?, ?)', [schoolId, KEY, json]);
  return setup;
}

/** Grade bands of the scoring models named, by model id. Other schools' models are not returned. */
export async function readScales(schoolId: number, modelIds: number[]): Promise<Record<number, ScaleBand[]>> {
  const ids = [...new Set(modelIds)];
  if (!ids.length) return {};
  const rows = (await query(
    `SELECT g.scoring_model_id AS m, g.code, g.label, g.descriptor, g.lower_bound, g.upper_bound, g.points, g.promotes
       FROM grade_mappings g JOIN scoring_models s ON s.id = g.scoring_model_id
      WHERE s.id IN (${ids.map(() => '?').join(',')}) AND (s.school_id = ? OR s.school_id IS NULL)
      ORDER BY g.sort_order, g.id`, [...ids, schoolId],
  )) as Record<string, unknown>[];
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const out: Record<number, ScaleBand[]> = {};
  for (const r of rows) (out[Number(r.m)] ??= []).push({ code: String(r.code), label: String(r.label ?? ''), descriptor: String(r.descriptor ?? ''), min: n(r.lower_bound), max: n(r.upper_bound), points: n(r.points), passes: Number(r.promotes) === 1 });
  return out;
}

export interface FeeFacts {
  /** All terms together, as on the learner's fees page. */
  charged: number | null; paid: number | null; balance: number | null;
  /** Charges of the report's own term, and what was owed from before it. */
  thisTerm: number | null; before: number | null;
  lastReceipt: string | null;
}

/** From the same records the fees pages use. A learner with nothing recorded is left out, not shown as zero. */
export async function readFees(schoolId: number, termId: number, studentIds: number[]): Promise<Record<number, FeeFacts>> {
  const out: Record<number, FeeFacts> = {};
  for (let i = 0; i < studentIds.length; i += 500) {
    const part = studentIds.slice(i, i + 500), marks = part.map(() => '?').join(',');
    const [charges, paid] = await Promise.all([
      query(`SELECT sfi.student_id AS s, SUM(sfi.amount - COALESCE(sfi.discount,0) - COALESCE(sfi.waived,0)) AS total,
                    SUM(CASE WHEN sfi.term_id = ? THEN sfi.amount - COALESCE(sfi.discount,0) - COALESCE(sfi.waived,0) ELSE 0 END) AS term
               FROM student_fee_items sfi JOIN students st ON st.id = sfi.student_id AND st.school_id = ?
              WHERE sfi.student_id IN (${marks}) GROUP BY sfi.student_id`, [termId, schoolId, ...part]),
      query(`SELECT student_id AS s, SUM(amount) AS total FROM finance_payments WHERE school_id = ? AND student_id IN (${marks}) GROUP BY student_id`, [schoolId, ...part]),
    ]) as [Record<string, unknown>[], Record<string, unknown>[]];
    const pay = new Map(paid.map(r => [Number(r.s), Number(r.total ?? 0)]));
    for (const c of charges) {
      const charged = Number(c.total ?? 0), got = pay.get(Number(c.s)) ?? 0, term = Number(c.term ?? 0);
      out[Number(c.s)] = { charged, paid: got, balance: charged - got, thisTerm: term, before: charged - term, lastReceipt: null };
    }
    for (const [s, got] of pay) if (!out[s]) out[s] = { charged: null, paid: got, balance: null, thisTerm: null, before: null, lastReceipt: null };
    const last = (await query(
      `SELECT p.student_id AS s, p.receipt_no AS r FROM finance_payments p
         JOIN (SELECT student_id, MAX(id) AS id FROM finance_payments WHERE school_id = ? AND student_id IN (${marks}) GROUP BY student_id) m ON m.id = p.id`, [schoolId, ...part])) as { s: number; r: string | null }[];
    for (const l of last) if (out[l.s]) out[l.s].lastReceipt = l.r ?? null;
  }
  return out;
}

export interface AttendanceFacts { present: number; absent: number; late: number; recorded: number }

/**
 * Days recorded for each learner between the term's two dates, from the
 * attendance engine's own verdicts (attendance_records), as on the attendance
 * pages. A late day is also a day present. Weekends and holidays are left out.
 */
export async function readAttendance(schoolId: number, termId: number, studentIds: number[]): Promise<Record<number, AttendanceFacts>> {
  const out: Record<number, AttendanceFacts> = {};
  for (let i = 0; i < studentIds.length; i += 500) {
    const part = studentIds.slice(i, i + 500);
    const rows = (await query(
      `SELECT s.id AS s,
              SUM(ar.status IN ('present','half_day','early_leave','late')) AS present,
              SUM(ar.status = 'absent') AS absent, SUM(ar.status = 'late') AS late
         FROM students s
         JOIN terms t ON t.id = ? AND t.start_date IS NOT NULL AND t.end_date IS NOT NULL
         JOIN attendance_records ar ON ar.school_id = s.school_id AND ar.person_id = s.person_id
          AND ar.role_type = 'student' AND ar.attendance_date BETWEEN t.start_date AND t.end_date
        WHERE s.school_id = ? AND s.id IN (${part.map(() => '?').join(',')})
        GROUP BY s.id`, [termId, schoolId, ...part])) as Record<string, unknown>[];
    for (const r of rows) {
      const present = Number(r.present), absent = Number(r.absent);
      if (present + absent > 0) out[Number(r.s)] = { present, absent, late: Number(r.late), recorded: present + absent };
    }
  }
  return out;
}
