/** Database reads behind the attendance reports. Existing tables only, read-only. Rules live in ./reports.ts. */
import { query } from '@/lib/db';
import { loadAllSchoolHours } from '@/lib/school-hours';
import { addDays, daysBetween, type TermSpan } from './holiday';
import { CLASS_OF_TERM, loadBreakTest } from './holiday-data';
import { loadOpenHolidays } from './open-holidays';
import { loadActivity, loadHolidays, loadTerms } from './school-days';
import { nextAnchor, periodFor, previousPeriod, type Period, type PeriodKind } from './timeline';
import {
  attendanceAndMarks, certificates, chronicAbsence, lostTime, RECENT_DAYS, staffPunctuality, suddenChanges, USUAL_DAYS, weeklySummary,
  type PersonTally, type Tally,
} from './reports';

export const REPORTS = ['absence', 'changes', 'weekly', 'marks', 'punctuality', 'lost', 'certificates'] as const;
export type ReportName = (typeof REPORTS)[number];
export type ReportRole = 'student' | 'staff';

export interface ReportQuery {
  schoolId: number; report: ReportName; role: ReportRole; kind: PeriodKind; date: string; today: string; offsetMin: number;
  /** a teacher's own classes; undefined = the whole school */
  classIds?: number[]; examId?: number;
}

/**
 * Days school ran: 3+ people used a device, no holiday, no term break.
 * Today joins in only once absences have been recorded for this role; before that everyone would look present.
 */
export async function loadSchoolDays(q: Pick<ReportQuery, 'schoolId' | 'role' | 'today'>, terms: TermSpan[], from: string, to: string): Promise<string[]> {
  const [activity, holidays, isBreak, closed] = await Promise.all([
    loadActivity(q.schoolId, from, to), loadHolidays(q.schoolId, from, to), loadBreakTest(q.schoolId, q.today, terms),
    to < q.today ? true : (query(
      `SELECT 1 FROM attendance_records WHERE school_id = ? AND role_type = ? AND attendance_date = ? AND status = 'absent' LIMIT 1`,
      [q.schoolId, q.role, q.today],
    ) as Promise<any[]>).then((r) => r.length > 0),
  ]);
  const off = new Set(holidays.map((h) => h.date));
  return [...activity].filter(([d, a]) => a.people >= 3 && !off.has(d) && !isBreak(d) && (d < q.today || (d === q.today && closed))).map(([d]) => d).sort();
}

const COLUMNS = (['n', 'b'] as const).map((w) => {
  const c = w === 'n' ? 'ar.attendance_date >= ?' : 'ar.attendance_date < ?';
  const minute = `MOD(HOUR(ar.first_in_at) * 60 + MINUTE(ar.first_in_at) + ?, 1440)`; // stored in UTC
  return `SUM(${c} AND ar.status IN ('present','half_day','early_leave')) AS ${w}_present,
          SUM(${c} AND ar.status = 'late') AS ${w}_late,
          SUM(${c} AND ar.status = 'absent') AS ${w}_absent,
          SUM(CASE WHEN ${c} AND ar.status = 'late' THEN COALESCE(ar.late_minutes, 0) ELSE 0 END) AS ${w}_late_minutes,
          SUM(CASE WHEN ${c} AND ar.status <> 'absent' AND ar.first_in_at IS NOT NULL THEN ${minute} ELSE 0 END) AS ${w}_arrival_sum,
          SUM(${c} AND ar.status <> 'absent' AND ar.first_in_at IS NOT NULL) AS ${w}_arrival_days`;
}).join(',\n');
const tally = (r: any, w: 'n' | 'b'): Tally => ({
  present: Number(r[`${w}_present`] ?? 0), late: Number(r[`${w}_late`] ?? 0), absent: Number(r[`${w}_absent`] ?? 0),
  lateMinutes: Number(r[`${w}_late_minutes`] ?? 0), arrivalSum: Number(r[`${w}_arrival_sum`] ?? 0), arrivalDays: Number(r[`${w}_arrival_days`] ?? 0),
});

/** One grouped query: every current learner (or staff member) with their totals on the `now` and `before` days. */
async function loadTallies(q: ReportQuery, now: string[], before: string[], termId: number): Promise<PersonTally[]> {
  if (!now.length || (q.classIds && !q.classIds.length)) return [];
  const split = now[0], days = [...before, ...now], shift = ((q.offsetMin % 1440) + 1440) % 1440;
  const totals = [0, 1].flatMap(() => [split, split, split, split, split, shift, split]);
  const inDays = days.map(() => '?').join(',');
  const rows = (await (q.role === 'student'
    ? query(
      `SELECT s.id AS student_id, s.person_id, p.first_name, p.last_name, c.name AS group_name, st.name AS stream_name, ${COLUMNS}
         FROM attendance_records ar
         JOIN students s ON s.person_id = ar.person_id AND s.school_id = ar.school_id AND s.deleted_at IS NULL AND s.status = 'active'
         JOIN people p ON p.id = s.person_id
         ${CLASS_OF_TERM}
         LEFT JOIN classes c ON c.id = e.class_id
         LEFT JOIN streams st ON st.id = e.stream_id AND st.class_id = c.id
        WHERE ar.school_id = ? AND ar.role_type = 'student' AND ar.attendance_date IN (${inDays})
          AND NOT (ar.status = 'absent' AND s.admission_date IS NOT NULL AND s.admission_date > ar.attendance_date)
          ${q.classIds ? `AND e.class_id IN (${q.classIds.map(() => '?').join(',')})` : ''}
        GROUP BY s.id, s.person_id, p.first_name, p.last_name, c.name, c.class_level, st.name
        ORDER BY c.name IS NULL, c.class_level IS NULL, c.class_level, c.name, p.first_name, p.last_name`,
      [...totals, termId, q.schoolId, q.schoolId, ...days, ...(q.classIds ?? [])],
    )
    : query(
      `SELECT NULL AS student_id, sf.person_id, p.first_name, p.last_name, NULL AS stream_name,
              COALESCE(d.name, NULLIF(TRIM(sf.position), '')) AS group_name, ${COLUMNS}
         FROM attendance_records ar
         JOIN staff sf ON sf.person_id = ar.person_id AND sf.school_id = ar.school_id AND sf.deleted_at IS NULL AND sf.status = 'active'
         JOIN people p ON p.id = sf.person_id
         LEFT JOIN departments d ON d.id = sf.department_id AND d.school_id = sf.school_id
        WHERE ar.school_id = ? AND ar.role_type = 'staff' AND ar.attendance_date IN (${inDays})
          AND NOT (ar.status = 'absent' AND sf.hire_date IS NOT NULL AND sf.hire_date > ar.attendance_date)
        GROUP BY sf.id, sf.person_id, p.first_name, p.last_name, d.name, sf.position
        ORDER BY group_name IS NULL, group_name, p.first_name, p.last_name`,
      [...totals, q.schoolId, ...days],
    ))) as any[];
  return rows.map((r) => ({
    personId: Number(r.person_id), studentId: r.student_id == null ? undefined : Number(r.student_id),
    name: `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim(), group: r.group_name ?? null, stream: r.stream_name ?? null,
    now: tally(r, 'n'), before: tally(r, 'b'),
  }));
}

export interface Exam { id: number; name: string }
/** Exams with marks this term, the most widely sat first. class_results has no school column, so go through students. */
async function loadExams(schoolId: number, termId: number): Promise<Exam[]> {
  const rows = (await query(
    `SELECT rt.id, rt.name, COUNT(DISTINCT cr.student_id) AS n
       FROM class_results cr
       JOIN students s ON s.id = cr.student_id AND s.school_id = ?
       JOIN result_types rt ON rt.id = cr.result_type_id
      WHERE cr.term_id = ? AND cr.deleted_at IS NULL AND cr.score IS NOT NULL
      GROUP BY rt.id, rt.name ORDER BY n DESC, rt.id DESC`, [schoolId, termId],
  )) as any[];
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name ?? '') }));
}
/** Each learner's average mark over their subjects in one exam. Marks are out of 100 everywhere in DRAIS. */
async function loadMarks(schoolId: number, termId: number, examId: number): Promise<Map<number, number>> {
  const rows = (await query(
    `SELECT cr.student_id, AVG(cr.score) AS mark
       FROM class_results cr JOIN students s ON s.id = cr.student_id AND s.school_id = ?
      WHERE cr.term_id = ? AND cr.result_type_id = ? AND cr.deleted_at IS NULL AND cr.score BETWEEN 0 AND 100
      GROUP BY cr.student_id`, [schoolId, termId, examId],
  )) as any[];
  return new Map(rows.map((r) => [Number(r.student_id), Number(r.mark)]));
}

const minutes = (t: unknown) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t ?? '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/** Length of a learner's school day: School Hours first, then the learners' attendance rule; null when neither is set. */
async function loadDayMinutes(schoolId: number): Promise<number | null> {
  const plausible = (a: number | null, b: number | null) => (a != null && b != null && b - a >= 60 && b - a <= 960 ? b - a : null);
  const hours = (await loadAllSchoolHours(schoolId)).filter((h) => h.audience === 'student' && !h.isClosed);
  const usual = hours.find((h) => h.dayOfWeek == null) ?? hours[0];
  const fromHours = usual ? plausible(minutes(usual.startTime), minutes(usual.endTime)) : null;
  if (fromHours) return fromHours;
  const rule = ((await query(
    `SELECT arrival_end_time AS a, COALESCE(departure_start_time, closing_time) AS b FROM attendance_rules
      WHERE school_id = ? AND is_active = 1 AND applies_to IN ('students','all')
      ORDER BY (applies_to = 'all') ASC, (boarding_scope = 'all') DESC, priority ASC, id DESC LIMIT 1`, [schoolId],
  )) as any[])[0];
  return rule ? plausible(minutes(rule.a), minutes(rule.b)) : null;
}

const span = (days: string[]) => (days.length ? { from: days[0], to: days[days.length - 1], days: days.length } : null);

async function compute(q: ReportQuery) {
  const terms = await loadTerms(q.schoolId);
  const termOn = (d: string) => periodFor('term', d, terms);
  const termId = (d: string) => { const p = termOn(d); return terms.find((t) => p && t.start === p.from && t.end === p.to)?.id ?? 0; };

  if (q.report === 'changes') {
    // Compared within one term only: a new term is not a "sudden change" from the last one.
    const start = termOn(q.today)?.from ?? addDays(q.today, -60);
    const days = (await loadSchoolDays(q, terms, start, q.today)).slice(-(RECENT_DAYS + USUAL_DAYS));
    const now = days.slice(-RECENT_DAYS), before = days.slice(0, -RECENT_DAYS);
    const enough = before.length >= 10;
    const rows = enough ? await loadTallies(q, now, before, termId(q.today)) : [];
    return {
      report: q.report, now: span(now), before: span(before), enough,
      /** old news during a long holiday */
      current: now.length > 0 && daysBetween(now[now.length - 1], q.today) <= 7,
      ...suddenChanges(rows),
    } as const;
  }

  const kind: PeriodKind = q.report === 'weekly' ? 'week' : q.report === 'marks' ? 'term' : q.kind;
  const period = periodFor(kind, q.date, terms);
  if (!period) return { report: q.report, noTerm: true } as const;
  const prev = previousPeriod(period, terms);
  const load = async (p: Period | null) => (p ? loadSchoolDays(q, terms, p.from, p.to < q.today ? p.to : q.today) : []);
  const [now, before] = await Promise.all([load(period), load(prev)]);
  const term = termId(period.to < q.today ? period.to : q.today);
  const rows = await loadTallies(q, now, before, term);
  const base = {
    period, prevDate: prev?.to ?? null, nextDate: nextAnchor(period, terms, q.today), days: now.length, beforeDays: before.length,
    /** the period is still running, so its numbers can change */
    unfinished: period.to >= q.today,
  };
  switch (q.report) {
    case 'absence': return { report: q.report, ...base, ...chronicAbsence(rows) } as const;
    case 'weekly': return { report: q.report, ...base, classes: weeklySummary(rows) } as const;
    case 'punctuality': return { report: q.report, ...base, ...staffPunctuality(rows) } as const;
    case 'certificates': return { report: q.report, ...base, awards: certificates(rows, now.length) } as const;
    case 'lost': {
      const dayMinutes = await loadDayMinutes(q.schoolId);
      return { report: q.report, ...base, dayMinutes, ...lostTime(rows, dayMinutes) } as const;
    }
    default: {
      const exams = await loadExams(q.schoolId, term);
      const exam = exams.find((e) => e.id === q.examId) ?? exams[0] ?? null;
      return { report: 'marks', ...base, exams, examId: exam?.id ?? null, ...attendanceAndMarks(rows, exam ? await loadMarks(q.schoolId, term, exam.id) : new Map()) } as const;
    }
  }
}
export type ReportResult = Awaited<ReturnType<typeof compute>>;

/** Kept for two minutes, so switching between tabs, exports and printing does not repeat the work. */
const TTL = 120_000;
const cache = new Map<string, { until: number; value: Promise<ReportResult> }>();
export async function loadReport(q: ReportQuery): Promise<ReportResult> {
  const open = [...await loadOpenHolidays(q.schoolId)].sort();
  const key = JSON.stringify([{ ...q, classIds: q.classIds && [...q.classIds].sort() }, open]);
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  if (cache.size > 200) cache.clear();
  const value = compute(q);
  cache.set(key, { until: Date.now() + TTL, value });
  value.catch(() => cache.delete(key)); // never remember a failure
  return value;
}
