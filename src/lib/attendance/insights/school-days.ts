/** Database reads about which days school runs: holidays, terms, working weekdays, and real activity. Read-only. */
import { query } from '@/lib/db';
import { addDays, type HolidayRow, type TermSpan } from './holiday';
import { loadOpenHolidays, type HolidayToken } from './open-holidays';
import { publicHolidaysBetween, publicKeyOf } from './public-holidays';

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

export interface ListedHoliday extends HolidayRow { id: number | null; token: HolidayToken; open: boolean }

/** Every whole-school holiday, including those the school stays open on. School entries come last, so they win. */
export async function listHolidays(schoolId: number, from: string, to: string): Promise<ListedHoliday[]> {
  const [rows, uganda, open] = await Promise.all([
    // 3 days either side, so a confirmed Eid just outside the range still replaces the expected one inside it.
    query(
      `SELECT id, DATE_FORMAT(holiday_date, '%Y-%m-%d') AS d, name FROM holidays
        WHERE (school_id = ? OR school_id IS NULL) AND COALESCE(scope, 'school') <> 'class' AND holiday_date BETWEEN ? AND ?
        ORDER BY school_id IS NOT NULL`, [schoolId, addDays(from, -3), addDays(to, 3)],
    ) as Promise<any[]>,
    usesUgandaHolidays(schoolId), loadOpenHolidays(schoolId),
  ]);
  const own = rows.map((r) => ({ id: Number(r.id), date: String(r.d), name: String(r.name) }));
  return [
    ...(uganda ? publicHolidaysBetween(from, to, own) : []).map((h) => ({ ...h, id: null, token: h.key as string })),
    ...own.filter((h) => h.date >= from && h.date <= to).map((h) => ({ ...h, token: (uganda && publicKeyOf(h)) || `id:${h.id}` })),
  ].map((h) => ({ ...h, open: open.has(h.token) }));
}

/** Days the school is closed for a holiday. */
export async function loadHolidays(schoolId: number, from: string, to: string): Promise<HolidayRow[]> {
  return (await listHolidays(schoolId, from, to)).filter((h) => !h.open);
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

/** Learners seen on one day of a break that prove term is really running: a tenth of the roll, at least 10. */
export async function openDayThreshold(schoolId: number): Promise<number> {
  const r = (await query(
    `SELECT COUNT(*) AS n FROM students WHERE school_id = ? AND status = 'active' AND deleted_at IS NULL`, [schoolId],
  )) as any[];
  return Math.max(10, Number(r[0]?.n ?? 0) * 0.1);
}

/** Is this one of the built-in public holidays, and has the school not chosen to stay open? */
export async function isClosedPublicHoliday(schoolId: number, date: string): Promise<boolean> {
  return (await loadHolidays(schoolId, date, date)).some((h) => h.key);
}

/**
 * Does a holiday entered on the Holidays page close the school on this date? The attendance engine's
 * original check (class-only entries included), minus the holidays the school chose to stay open on.
 */
export async function isClosedByEnteredHoliday(schoolId: number, date: string): Promise<boolean> {
  const rows = (await query(
    `SELECT id, name FROM holidays WHERE holiday_date = ? AND (school_id = ? OR school_id IS NULL)`, [date, schoolId],
  )) as any[];
  if (!rows.length) return false;
  const [open, uganda] = await Promise.all([loadOpenHolidays(schoolId), usesUgandaHolidays(schoolId)]);
  return rows.some((r) => !open.has((uganda && publicKeyOf({ date, name: String(r.name) })) || `id:${Number(r.id)}`));
}
