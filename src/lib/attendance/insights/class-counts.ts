/**
 * Present / late / absent per class (and stream) for one date, split boys / girls / total.
 *
 * Read-only, one grouped query over existing tables. Statuses are the engine's own verdicts
 * (attendance_records), so these numbers agree with the rest of the attendance pages.
 *
 *   present  arrived on time (includes half_day / early_leave), plus — today only — boarders already
 *            reported this period under a "Reported once" policy, exactly as dashboard-counts.ts does
 *   late     late verdict
 *   absent   absent verdict
 *   waiting  TODAY only: active learner with no verdict yet. Not shown as absent.
 * Holiday / weekend verdicts are never counted. On past dates a learner without a record is left out:
 * they may have joined later, or the device was down.
 *
 * A learner belongs to ONE class: the enrolment for that date's term first, then an active one, then the
 * default programme — so learners with secular + theology enrolments are not counted twice.
 */
import { query } from '@/lib/db';

export type Sex = 'male' | 'female' | 'unknown';
export type Bucket = 'present' | 'late' | 'absent' | 'waiting' | 'off' | 'noRecord';
export interface CountRow {
  classId: number | null; className: string | null;
  streamId: number | null; streamName: string | null;
  sex: Sex; bucket: Bucket; n: number;
}

export interface Split { boys: number; girls: number; total: number }
export interface GroupCounts { present: Split; late: Split; absent: Split; waiting: Split; learners: Split }
export interface StreamCounts extends GroupCounts { id: number | null; name: string | null }
export interface ClassCounts extends GroupCounts { id: number | null; name: string | null; streams: StreamCounts[] }
export interface ClassCountsResult {
  classes: ClassCounts[]; totals: GroupCounts;
  /** Learners whose verdict for the date is holiday/weekend. */
  offDay: number;
  /** Counted learners with no gender on file — they appear in totals only. */
  unknownGender: number;
}

const split = (): Split => ({ boys: 0, girls: 0, total: 0 });
const group = (): GroupCounts => ({ present: split(), late: split(), absent: split(), waiting: split(), learners: split() });
function bump(s: Split, sex: Sex, n: number) {
  s.total += n;
  if (sex === 'male') s.boys += n; else if (sex === 'female') s.girls += n;
}

/** PURE: rows (already in class order) → per-class and whole-school counts. */
export function buildClassCounts(rows: CountRow[]): ClassCountsResult {
  const classes = new Map<string, ClassCounts>();
  const totals = group();
  let offDay = 0, unknownGender = 0;
  for (const r of rows) {
    if (r.bucket === 'off') { offDay += r.n; continue; }
    if (r.bucket === 'noRecord') continue;
    if (r.sex === 'unknown') unknownGender += r.n;
    const key = String(r.classId);
    let c = classes.get(key);
    if (!c) { c = { id: r.classId, name: r.className, streams: [], ...group() }; classes.set(key, c); }
    let s = c.streams.find((x) => x.id === r.streamId);
    if (!s) { s = { id: r.streamId, name: r.streamName, ...group() }; c.streams.push(s); }
    for (const g of [totals, c, s]) { bump(g[r.bucket], r.sex, r.n); bump(g.learners, r.sex, r.n); }
  }
  return { classes: [...classes.values()], totals, offDay, unknownGender };
}

export interface CountQuery {
  schoolId: number; date: string; isToday: boolean;
  termId: number | null;
  /** boarding_reports period to credit, or null when the policy is a daily punch */
  reportedPeriodKey: string | null;
  /** limit to these classes (a teacher's own); undefined = whole school */
  classIds?: number[];
}

export async function loadClassCountRows(q: CountQuery): Promise<CountRow[]> {
  if (q.classIds && q.classIds.length === 0) return [];
  const params: unknown[] = [q.isToday ? 'waiting' : 'noRecord', q.termId ?? 0, q.schoolId, q.date, q.reportedPeriodKey ?? '', q.schoolId];
  if (q.classIds) params.push(...q.classIds);
  const rows = (await query(
    `SELECT c.id AS class_id, c.name AS class_name, st.id AS stream_id, st.name AS stream_name,
            CASE WHEN LOWER(TRIM(p.gender)) IN ('male','m') THEN 'male'
                 WHEN LOWER(TRIM(p.gender)) IN ('female','f') THEN 'female' ELSE 'unknown' END AS sex,
            CASE WHEN ar.status IN ('present','half_day','early_leave') THEN 'present'
                 WHEN ar.status = 'late' THEN 'late'
                 WHEN ar.status = 'absent' THEN 'absent'
                 WHEN ar.id IS NOT NULL THEN 'off'
                 WHEN br.id IS NOT NULL AND s.residency_status = 'boarding' THEN 'present'
                 ELSE ? END AS bucket,
            COUNT(*) AS n
       FROM students s
       JOIN people p ON p.id = s.person_id
       JOIN (
         SELECT e2.student_id, e2.class_id, e2.stream_id,
                ROW_NUMBER() OVER (
                  PARTITION BY e2.student_id
                  ORDER BY (e2.term_id IS NOT NULL AND e2.term_id = ?) DESC, (e2.status = 'active') DESC,
                           COALESCE(pr.is_default, 0) DESC, e2.id DESC
                ) AS rn
           FROM enrollments e2
           JOIN students s2 ON s2.id = e2.student_id AND s2.school_id = ?
           LEFT JOIN programs pr ON pr.id = e2.program_id
          WHERE e2.deleted_at IS NULL
       ) e ON e.student_id = s.id AND e.rn = 1
       LEFT JOIN classes c ON c.id = e.class_id
       LEFT JOIN streams st ON st.id = e.stream_id AND st.class_id = c.id
       LEFT JOIN attendance_records ar
              ON ar.school_id = s.school_id AND ar.person_id = s.person_id
             AND ar.role_type = 'student' AND ar.attendance_date = ?
       LEFT JOIN boarding_reports br
              ON br.school_id = s.school_id AND br.student_id = s.id AND br.period_key = ?
      WHERE s.school_id = ? AND s.deleted_at IS NULL
        AND (s.status = 'active' OR ar.id IS NOT NULL)
        ${q.classIds ? `AND e.class_id IN (${q.classIds.map(() => '?').join(',')})` : ''}
      GROUP BY c.id, c.name, c.class_level, st.id, st.name, sex, bucket
      ORDER BY c.id IS NULL, c.class_level IS NULL, c.class_level, c.name, st.name`,
    params as any[],
  )) as any[];
  return rows.map((r) => ({
    classId: r.class_id == null ? null : Number(r.class_id), className: r.class_name ?? null,
    streamId: r.stream_id == null ? null : Number(r.stream_id), streamName: r.stream_name ?? null,
    sex: r.sex, bucket: r.bucket, n: Number(r.n),
  }));
}
