/** Database reads for holiday mode. Existing tables only, read-only. Rules live in ./holiday.ts. */
import { query } from '@/lib/db';
import {
  addDays, buildRecap, holidayState, mostImproved,
  type HolidayRow, type HolidayState, type Improved, type PersonTerm, type Recap, type TermSpan,
} from './holiday';

async function loadTerms(schoolId: number): Promise<TermSpan[]> {
  const rows = (await query(
    `SELECT id, name, DATE_FORMAT(start_date, '%Y-%m-%d') AS s, DATE_FORMAT(end_date, '%Y-%m-%d') AS e
       FROM terms WHERE school_id = ? AND deleted_at IS NULL AND start_date IS NOT NULL AND end_date IS NOT NULL`, [schoolId],
  )) as any[];
  return rows.filter((r) => r.s && r.e && r.s <= r.e).map((r) => ({ id: Number(r.id), name: String(r.name ?? ''), start: r.s, end: r.e }));
}

/** Whole-school holidays. The school's own entry wins over a national one on the same date. */
async function loadHolidays(schoolId: number, from: string, to: string): Promise<HolidayRow[]> {
  const rows = (await query(
    `SELECT DATE_FORMAT(holiday_date, '%Y-%m-%d') AS d, name FROM holidays
      WHERE (school_id = ? OR school_id IS NULL) AND COALESCE(scope, 'school') <> 'class' AND holiday_date BETWEEN ? AND ?
      ORDER BY school_id IS NOT NULL`, [schoolId, from, to],
  )) as any[];
  return rows.map((r) => ({ date: r.d, name: String(r.name) }));
}

/** Every weekday any active rule treats as a working day; Monday–Friday when no rule exists. */
async function loadWorkingMask(schoolId: number): Promise<number> {
  const r = (await query(
    `SELECT weekday_mask AS m FROM attendance_rules WHERE school_id = ? AND is_active = 1`, [schoolId],
  )) as any[];
  return r.reduce((a, x) => a | Number(x.m ?? 0), 0) || 31;
}

/** Learners are clearly attending after the recorded end of term → the term dates are out of date. */
async function schoolIsRunning(schoolId: number, termEnd: string, today: string): Promise<boolean> {
  const r = ((await query(
    `SELECT (SELECT COUNT(DISTINCT person_id) FROM attendance_records
              WHERE school_id = ? AND role_type = 'student' AND raw_event_count > 0
                AND attendance_date > ? AND attendance_date BETWEEN ? AND ?) AS seen,
            (SELECT COUNT(*) FROM students WHERE school_id = ? AND status = 'active' AND deleted_at IS NULL) AS roster`,
    [schoolId, termEnd, addDays(today, -3), today, schoolId],
  )) as any[])[0];
  return Number(r.seen) >= Math.max(10, Number(r.roster) * 0.1);
}

export async function loadHolidayState(schoolId: number, today: string): Promise<HolidayState> {
  const [terms, holidays, mask] = await Promise.all([
    loadTerms(schoolId), loadHolidays(schoolId, today, addDays(today, 200)), loadWorkingMask(schoolId),
  ]);
  const state = holidayState(today, terms, holidays, mask);
  if (state.kind === 'break' && state.lastTerm && await schoolIsRunning(schoolId, state.lastTerm.end, today)) {
    return { ...state, kind: 'none', reopens: null, daysLeft: null };
  }
  return state;
}

/* ── last term ──────────────────────────────────────────────────────── */
/** Days school really ran: 3+ people used a device (same limit as finalize-day), and not a holiday. */
async function schoolDays(schoolId: number, term: TermSpan): Promise<string[]> {
  const [rows, holidays] = await Promise.all([
    query(
      `SELECT DATE_FORMAT(attendance_date, '%Y-%m-%d') AS d FROM attendance_records
        WHERE school_id = ? AND attendance_date BETWEEN ? AND ?
        GROUP BY attendance_date HAVING SUM(raw_event_count > 0) >= 3 ORDER BY attendance_date`,
      [schoolId, term.start, term.end],
    ) as Promise<any[]>,
    loadHolidays(schoolId, term.start, term.end),
  ]);
  const off = new Set(holidays.map((h) => h.date));
  return rows.map((r) => String(r.d)).filter((d) => !off.has(d));
}

const HALVES = `SUM(ar.attendance_date < ? AND ar.status <> 'absent') AS a1, SUM(ar.attendance_date < ?) AS n1,
                SUM(ar.attendance_date >= ? AND ar.status <> 'absent') AS a2, SUM(ar.attendance_date >= ?) AS n2`;
const COUNTED = `ar.status IN ('present','late','half_day','early_leave','absent')`;
const toPerson = (r: any): PersonTerm => ({
  name: `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim(), className: r.class_name ?? null, current: Number(r.is_current) === 1,
  attended1: Number(r.a1), expected1: Number(r.n1), attended2: Number(r.a2), expected2: Number(r.n2),
});

export interface TermRecap extends Recap { term: string; days: number; improvedStaff: Improved[] }

async function computeRecap(schoolId: number, term: TermSpan, classIds?: number[]): Promise<TermRecap | null> {
  if (classIds && !classIds.length) return null;
  const days = await schoolDays(schoolId, term);
  if (days.length < 5) return null;
  const mid = days[Math.floor(days.length / 2)];
  const inDays = days.map(() => '?').join(',');
  const [learners, staff] = await Promise.all([
    query(
      `SELECT s.id, p.first_name, p.last_name, c.name AS class_name, MAX(s.status = 'active') AS is_current, ${HALVES}
         FROM attendance_records ar
         JOIN students s ON s.person_id = ar.person_id AND s.school_id = ar.school_id AND s.deleted_at IS NULL
         JOIN people p ON p.id = s.person_id
         LEFT JOIN (
           SELECT e2.student_id, e2.class_id,
                  ROW_NUMBER() OVER (PARTITION BY e2.student_id
                    ORDER BY (e2.term_id IS NOT NULL AND e2.term_id = ?) DESC, (e2.status = 'active') DESC,
                             COALESCE(pr.is_default, 0) DESC, e2.id DESC) AS rn
             FROM enrollments e2
             JOIN students s2 ON s2.id = e2.student_id AND s2.school_id = ?
             LEFT JOIN programs pr ON pr.id = e2.program_id
            WHERE e2.deleted_at IS NULL
         ) e ON e.student_id = s.id AND e.rn = 1
         LEFT JOIN classes c ON c.id = e.class_id
        WHERE ar.school_id = ? AND ar.role_type = 'student' AND ${COUNTED} AND ar.attendance_date IN (${inDays})
          AND NOT (ar.status = 'absent' AND s.admission_date IS NOT NULL AND s.admission_date > ar.attendance_date)
          ${classIds ? `AND e.class_id IN (${classIds.map(() => '?').join(',')})` : ''}
        GROUP BY s.id, p.first_name, p.last_name, c.name`,
      [mid, mid, mid, mid, term.id, schoolId, schoolId, ...days, ...(classIds ?? [])],
    ) as Promise<any[]>,
    classIds ? [] : query(
      `SELECT sf.id, p.first_name, p.last_name, NULL AS class_name, MAX(sf.status = 'active') AS is_current, ${HALVES}
         FROM attendance_records ar
         JOIN staff sf ON sf.person_id = ar.person_id AND sf.school_id = ar.school_id AND sf.deleted_at IS NULL
         JOIN people p ON p.id = sf.person_id
        WHERE ar.school_id = ? AND ar.role_type = 'staff' AND ${COUNTED} AND ar.attendance_date IN (${inDays})
        GROUP BY sf.id, p.first_name, p.last_name`,
      [mid, mid, mid, mid, schoolId, ...days],
    ) as Promise<any[]>,
  ]);
  const recap = buildRecap(learners.map(toPerson));
  return recap && { ...recap, term: term.name, days: days.length, improvedStaff: mostImproved(staff.map(toPerson)) };
}

/** A finished term barely changes, so its recap is kept for an hour per school, term and set of classes. */
const TTL = 3_600_000;
const cache = new Map<string, { until: number; value: Promise<TermRecap | null> }>();
export function loadRecap(schoolId: number, term: TermSpan, classIds?: number[]): Promise<TermRecap | null> {
  const key = [schoolId, term.id, term.start, term.end, classIds ? [...classIds].sort().join(',') : 'all'].join('|');
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  if (cache.size > 200) cache.clear();
  const value = computeRecap(schoolId, term, classIds);
  cache.set(key, { until: Date.now() + TTL, value });
  value.catch(() => cache.delete(key)); // never remember a failure
  return value;
}
