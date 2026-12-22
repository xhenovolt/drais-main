/** Database reads about which days school runs: holidays, terms, working weekdays, and real activity. Read-only. */
import { query } from '@/lib/db';
import { addDays, type HolidayRow, type TermSpan } from './holiday';
import { publicHolidaysBetween } from './public-holidays';

export async function loadTerms(schoolId: number): Promise<TermSpan[]> {
  const rows = (await query(
    `SELECT id, name, DATE_FORMAT(start_date, '%Y-%m-%d') AS s, DATE_FORMAT(end_date, '%Y-%m-%d') AS e
       FROM terms WHERE school_id = ? AND deleted_at IS NULL AND start_date IS NOT NULL AND end_date IS NOT NULL`, [schoolId],
  )) as any[];
  return rows.filter((r) => r.s && r.e && r.s <= r.e).map((r) => ({ id: Number(r.id), name: String(r.name ?? ''), start: r.s, end: r.e }));
}

/** The built-in list is Uganda's. A school recorded in another country gets only the holidays it enters. */
export async function usesUgandaHolidays(schoolId: number): Promise<boolean> {
  try {
    const r = (await query(`SELECT country FROM schools WHERE id = ? LIMIT 1`, [schoolId])) as any[];
    const c = String(r[0]?.country ?? '').trim().toLowerCase();
    return c === '' || c === 'ug' || c === 'uga' || c.includes('uganda');
  } catch { return true; } // DRAIS's own default country is Uganda
}

/** Whole-school holidays: the school's own entries, then national ones, then public holidays not already entered. */
export async function loadHolidays(schoolId: number, from: string, to: string): Promise<HolidayRow[]> {
  const [rows, uganda] = await Promise.all([
    // 3 days either side, so a confirmed Eid just outside the range still replaces the expected one inside it.
    query(
      `SELECT DATE_FORMAT(holiday_date, '%Y-%m-%d') AS d, name FROM holidays
        WHERE (school_id = ? OR school_id IS NULL) AND COALESCE(scope, 'school') <> 'class' AND holiday_date BETWEEN ? AND ?
        ORDER BY school_id IS NOT NULL`, [schoolId, addDays(from, -3), addDays(to, 3)],
    ) as Promise<any[]>,
    usesUgandaHolidays(schoolId),
  ]);
  const own = rows.map((r) => ({ date: String(r.d), name: String(r.name) }));
  return [...(uganda ? publicHolidaysBetween(from, to, own) : []), ...own.filter((h) => h.date >= from && h.date <= to)];
}

/** Every weekday any active rule treats as a working day; Monday–Friday when no rule exists. */
export async function loadWorkingMask(schoolId: number): Promise<number> {
  const r = (await query(
    `SELECT weekday_mask AS m FROM attendance_rules WHERE school_id = ? AND is_active = 1`, [schoolId],
  )) as any[];
  return r.reduce((a, x) => a | Number(x.m ?? 0), 0) || 31;
}

export interface Activity { people: number; learners: number }
/** How many people (and learners) really used a device on each date. */
export async function loadActivity(schoolId: number, from: string, to: string): Promise<Map<string, Activity>> {
  const rows = (await query(
    `SELECT DATE_FORMAT(attendance_date, '%Y-%m-%d') AS d, COUNT(DISTINCT person_id) AS people,
            COUNT(DISTINCT CASE WHEN role_type = 'student' THEN person_id END) AS learners
       FROM attendance_records
      WHERE school_id = ? AND attendance_date BETWEEN ? AND ? AND raw_event_count > 0
      GROUP BY attendance_date`, [schoolId, from, to],
  )) as any[];
  return new Map(rows.map((r) => [String(r.d), { people: Number(r.people), learners: Number(r.learners) }]));
}

/** Learners needed on a public holiday to say "this school was open anyway": a tenth of the roll, at least 10. */
export async function openDayThreshold(schoolId: number): Promise<number> {
  const r = (await query(
    `SELECT COUNT(*) AS n FROM students WHERE school_id = ? AND status = 'active' AND deleted_at IS NULL`, [schoolId],
  )) as any[];
  return Math.max(10, Number(r[0]?.n ?? 0) * 0.1);
}

/** A public holiday the school did not work through. Holidays the school entered itself are checked by the caller. */
export async function isUnworkedPublicHoliday(schoolId: number, date: string): Promise<boolean> {
  const h = (await loadHolidays(schoolId, date, date)).find((x) => x.date === date && x.key);
  if (!h) return false;
  const [act, min] = await Promise.all([loadActivity(schoolId, date, date), openDayThreshold(schoolId)]);
  return (act.get(date)?.learners ?? 0) < min;
}
