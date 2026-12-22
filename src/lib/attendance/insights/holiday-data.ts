/** Database reads for holiday mode. Existing tables only, read-only. Rules live in ./holiday.ts. */
import { query } from '@/lib/db';
import {
  addDays, buildRecap, holidayState, isBetweenTerms, mostImproved,
  type HolidayState, type Improved, type PersonTerm, type Recap, type TermSpan,
} from './holiday';
import { loadOpenHolidays } from './open-holidays';
import { loadActivity, loadHolidays, loadTerms, loadWorkingMask, openDayThreshold, usesUgandaHolidays } from './school-days';
import { likelyReopening } from './school-calendar';

export async function loadHolidayState(schoolId: number, today: string): Promise<HolidayState> {
  const [terms, holidays, mask, uganda] = await Promise.all([
    loadTerms(schoolId), loadHolidays(schoolId, today, addDays(today, 200)), loadWorkingMask(schoolId), usesUgandaHolidays(schoolId),
  ]);
  const state = holidayState(today, terms, holidays, mask, (termEnd) => likelyReopening(termEnd, terms, uganda));
  // Learners are clearly attending after the recorded end of term: the term dates are out of date.
  if (state.kind === 'break' && state.lastTerm) {
    const since = [addDays(state.lastTerm.end, 1), addDays(today, -3)].sort()[1];
    const [activity, min] = await Promise.all([loadActivity(schoolId, since, today), openDayThreshold(schoolId)]);
    if ([...activity.values()].some((a) => a.learners >= min)) return { ...state, kind: 'none', reopens: null, reopenSource: null, daysLeft: null };
  }
  return state;
}

/** Tells whether a date falls in a term break, including the one running now before next term's dates are known. */
export async function loadBreakTest(schoolId: number, today: string, terms: TermSpan[]): Promise<(date: string) => boolean> {
  const state = await loadHolidayState(schoolId, today);
  const since = state.kind === 'break' ? state.lastTerm?.end ?? null : null;
  return (d) => isBetweenTerms(d, terms) || (!!since && d > since && !terms.some((t) => t.start <= d && t.end >= d));
}

/* ── last term ──────────────────────────────────────────────────────── */
/** Days school really ran: 3+ people used a device (same limit as finalize-day), and not a holiday. */
async function schoolDays(schoolId: number, term: TermSpan): Promise<string[]> {
  const [activity, holidays] = await Promise.all([
    loadActivity(schoolId, term.start, term.end), loadHolidays(schoolId, term.start, term.end),
  ]);
  const off = new Set(holidays.map((h) => h.date));
  return [...activity].filter(([d, a]) => a.people >= 3 && !off.has(d)).map(([d]) => d).sort();
}

/** Each learner's one class for a term, as alias e. Parameters: term id, school id. */
export const CLASS_OF_TERM = `LEFT JOIN (
           SELECT e2.student_id, e2.class_id, e2.stream_id,
                  ROW_NUMBER() OVER (PARTITION BY e2.student_id
                    ORDER BY (e2.term_id IS NOT NULL AND e2.term_id = ?) DESC, (e2.status = 'active') DESC,
                             COALESCE(pr.is_default, 0) DESC, e2.id DESC) AS rn
             FROM enrollments e2
             JOIN students s2 ON s2.id = e2.student_id AND s2.school_id = ?
             LEFT JOIN programs pr ON pr.id = e2.program_id
            WHERE e2.deleted_at IS NULL
         ) e ON e.student_id = s.id AND e.rn = 1`;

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
         ${CLASS_OF_TERM}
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
export async function loadRecap(schoolId: number, term: TermSpan, classIds?: number[]): Promise<TermRecap | null> {
  const open = [...await loadOpenHolidays(schoolId)].sort().join(','); // a changed choice must show at once
  const key = [open, schoolId, term.id, term.start, term.end, classIds ? [...classIds].sort().join(',') : 'all'].join('|');
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  if (cache.size > 200) cache.clear();
  const value = computeRecap(schoolId, term, classIds);
  cache.set(key, { until: Date.now() + TTL, value });
  value.catch(() => cache.delete(key)); // never remember a failure
  return value;
}
