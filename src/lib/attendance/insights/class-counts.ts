/**
 * Present / late / absent for one date: learners per class (and stream) split boys / girls / day /
 * boarding / total, and staff per department (and position) split men / women / total.
 *
 * Read-only, one grouped query each over existing tables. Statuses are the engine's own verdicts
 * (attendance_records), so these numbers agree with the rest of the attendance pages.
 *
 *   present  arrived on time (includes half_day / early_leave), plus — today only — boarders already
 *            reported this period under a "Reported once" policy, exactly as dashboard-counts.ts does
 *   late     late verdict
 *   absent   absent verdict
 *   waiting  TODAY only: active person with no verdict yet. Not shown as absent.
 * Holiday / weekend verdicts are never counted. On past dates a learner without a record is left out:
 * they may have joined later, or the device was down.
 *
 * A learner belongs to ONE class: the enrolment for that date's term first, then an active one, then the
 * default programme — so learners with secular + theology enrolments are not counted twice.
 */
import { query } from '@/lib/db';

export type Sex = 'male' | 'female' | 'unknown';
export type Residence = 'day' | 'boarding';
export type Bucket = 'present' | 'late' | 'absent' | 'waiting' | 'off' | 'noRecord';
/** group = class (learners) or department (staff); sub = stream or position. */
export interface CountRow {
  groupKey: string; groupName: string | null;
  subKey: string; subName: string | null;
  sex: Sex; residence: Residence | null; // null for staff: they are not day/boarding
  bucket: Bucket; n: number;
}

export interface Split { boys: number; girls: number; day: number; boarding: number; total: number }
export interface GroupCounts { present: Split; late: Split; absent: Split; waiting: Split; people: Split }
export interface SubCounts extends GroupCounts { key: string; name: string | null }
export interface NamedCounts extends SubCounts { subs: SubCounts[] }
export interface CountsResult {
  groups: NamedCounts[]; totals: GroupCounts;
  /** People whose verdict for the date is holiday/weekend. */
  offDay: number;
  /** Counted people with no gender on file — left out of boys/girls, included everywhere else. */
  unknownGender: number;
}

const split = (): Split => ({ boys: 0, girls: 0, day: 0, boarding: 0, total: 0 });
const counts = (): GroupCounts => ({ present: split(), late: split(), absent: split(), waiting: split(), people: split() });
function bump(s: Split, r: CountRow) {
  s.total += r.n;
  if (r.sex === 'male') s.boys += r.n; else if (r.sex === 'female') s.girls += r.n;
  if (r.residence) s[r.residence] += r.n;
}

/** PURE: rows (already in display order) → per-group and whole-school counts. */
export function buildCounts(rows: CountRow[]): CountsResult {
  const groups = new Map<string, NamedCounts>();
  const totals = counts();
  let offDay = 0, unknownGender = 0;
  for (const r of rows) {
    if (r.bucket === 'off') { offDay += r.n; continue; }
    if (r.bucket === 'noRecord') continue;
    if (r.sex === 'unknown') unknownGender += r.n;
    let g = groups.get(r.groupKey);
    if (!g) { g = { key: r.groupKey, name: r.groupName, subs: [], ...counts() }; groups.set(r.groupKey, g); }
    let s = g.subs.find((x) => x.key === r.subKey);
    if (!s) { s = { key: r.subKey, name: r.subName, ...counts() }; g.subs.push(s); }
    for (const c of [totals, g, s]) { bump(c[r.bucket], r); bump(c.people, r); }
  }
  return { groups: [...groups.values()], totals, offDay, unknownGender };
}

const SEX_SQL = `CASE WHEN LOWER(TRIM(p.gender)) IN ('male','m') THEN 'male'
                 WHEN LOWER(TRIM(p.gender)) IN ('female','f') THEN 'female' ELSE 'unknown' END`;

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
            ${SEX_SQL} AS sex_key,
            CASE WHEN s.residency_status = 'boarding' THEN 'boarding' ELSE 'day' END AS residence_key,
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
      GROUP BY c.id, c.name, c.class_level, st.id, st.name, sex_key, residence_key, bucket
      ORDER BY c.id IS NULL, c.class_level IS NULL, c.class_level, c.name, st.name`,
    params as any[],
  )) as any[];
  return rows.map((r) => ({
    groupKey: String(r.class_id ?? ''), groupName: r.class_name ?? null,
    subKey: String(r.stream_id ?? ''), subName: r.stream_name ?? null,
    sex: r.sex_key, residence: r.residence_key, bucket: r.bucket, n: Number(r.n),
  }));
}

/**
 * Staff have no class, so they are grouped by department, and by position inside it.
 * Someone without a department is grouped under their position instead.
 */
export async function loadStaffCountRows(schoolId: number, date: string, isToday: boolean): Promise<CountRow[]> {
  const rows = (await query(
    `SELECT d.id AS dept_id, d.name AS dept_name, NULLIF(TRIM(sf.position), '') AS job,
            ${SEX_SQL} AS sex_key,
            CASE WHEN ar.status IN ('present','half_day','early_leave') THEN 'present'
                 WHEN ar.status = 'late' THEN 'late'
                 WHEN ar.status = 'absent' THEN 'absent'
                 WHEN ar.id IS NOT NULL THEN 'off'
                 ELSE ? END AS bucket,
            COUNT(*) AS n
       FROM staff sf
       JOIN people p ON p.id = sf.person_id
       LEFT JOIN departments d ON d.id = sf.department_id AND d.school_id = sf.school_id
       LEFT JOIN attendance_records ar
              ON ar.school_id = sf.school_id AND ar.person_id = sf.person_id
             AND ar.role_type = 'staff' AND ar.attendance_date = ?
      WHERE sf.school_id = ? AND sf.deleted_at IS NULL
        AND (sf.status = 'active' OR ar.id IS NOT NULL)
      GROUP BY d.id, d.name, job, sex_key, bucket
      ORDER BY d.id IS NULL, d.name, job IS NULL, job`,
    [isToday ? 'waiting' : 'noRecord', date, schoolId],
  )) as any[];
  return rows.map((r) => {
    const job: string | null = r.job ?? null;
    const jobKey = (job ?? '').toLowerCase(); // "Teacher" and "teacher" are one position
    return {
      groupKey: r.dept_id != null ? `d${r.dept_id}` : `p${jobKey}`, groupName: r.dept_name ?? job,
      subKey: jobKey, subName: job, sex: r.sex_key, residence: null, bucket: r.bucket, n: Number(r.n),
    };
  });
}
