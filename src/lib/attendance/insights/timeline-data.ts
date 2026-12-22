/** Database reads for one person's timeline. Existing tables only, read-only. Rules live in ./timeline.ts. */
import { query } from '@/lib/db';
import { isBetweenTerms, maskBit } from './holiday';
import { loadHolidayState } from './holiday-data';
import { loadActivity, loadHolidays, loadTerms, loadWorkingMask } from './school-days';
import {
  buildDays, describe, nextAnchor, periodFor, previousPeriod, sameTermLastYear, summarize,
  type DayContext, type DayRecord, type Period, type PeriodKind,
} from './timeline';

export type PersonRole = 'student' | 'staff';
export interface Person { name: string; joined: string | null; classIds: number[] }

/** The person, only if they belong to this school in this role. classIds = where they are enrolled now. */
export async function loadPerson(schoolId: number, role: PersonRole, personId: number): Promise<Person | null> {
  const rows = (await query(
    role === 'student'
      ? `SELECT s.id, p.first_name, p.last_name, DATE_FORMAT(s.admission_date, '%Y-%m-%d') AS joined
           FROM students s JOIN people p ON p.id = s.person_id
          WHERE s.school_id = ? AND s.person_id = ? AND s.deleted_at IS NULL ORDER BY s.status = 'active' DESC, s.id DESC LIMIT 1`
      : `SELECT s.id, p.first_name, p.last_name, DATE_FORMAT(s.hire_date, '%Y-%m-%d') AS joined
           FROM staff s JOIN people p ON p.id = s.person_id
          WHERE s.school_id = ? AND s.person_id = ? AND s.deleted_at IS NULL ORDER BY s.status = 'active' DESC, s.id DESC LIMIT 1`,
    [schoolId, personId],
  )) as any[];
  if (!rows[0]) return null;
  let classIds: number[] = [];
  if (role === 'student') {
    const e = (await query(
      `SELECT class_id, status FROM enrollments WHERE student_id = ? AND deleted_at IS NULL AND class_id IS NOT NULL ORDER BY id DESC`, [rows[0].id],
    )) as any[];
    const active = e.filter((x) => x.status === 'active');
    classIds = (active.length ? active : e.slice(0, 1)).map((x) => Number(x.class_id));
  }
  return { name: `${rows[0].first_name ?? ''} ${rows[0].last_name ?? ''}`.trim(), joined: rows[0].joined || null, classIds };
}

async function loadRecords(schoolId: number, role: PersonRole, personId: number, p: Period, offsetMin: number): Promise<DayRecord[]> {
  const rows = (await query(
    // The stored instant is UTC; read it as text so no driver time zone can shift it.
    `SELECT DATE_FORMAT(attendance_date, '%Y-%m-%d') AS d, status, DATE_FORMAT(first_in_at, '%H:%i') AS utc, late_minutes AS late
       FROM attendance_records
      WHERE school_id = ? AND person_id = ? AND role_type = ? AND attendance_date BETWEEN ? AND ?`,
    [schoolId, personId, role, p.from, p.to],
  )) as any[];
  return rows.map((r) => {
    const [h, m] = r.utc ? String(r.utc).split(':').map(Number) : [];
    return {
      date: String(r.d), status: String(r.status), lateMinutes: Number(r.late ?? 0),
      arrivalMin: h == null ? null : (((h * 60 + m + offsetMin) % 1440) + 1440) % 1440,
    };
  });
}

export async function loadTimeline(o: {
  schoolId: number; role: PersonRole; personId: number; person: Person; kind: PeriodKind; date: string; today: string; offsetMin: number;
}) {
  const [terms, mask, state] = await Promise.all([
    loadTerms(o.schoolId), loadWorkingMask(o.schoolId), loadHolidayState(o.schoolId, o.today),
  ]);
  const period = periodFor(o.kind, o.date, terms);
  if (!period) return null; // no term dates entered
  const onBreakSince = state.kind === 'break' ? state.lastTerm?.end ?? null : null;

  const load = async (p: Period) => {
    const [records, holidays, activity] = await Promise.all([
      loadRecords(o.schoolId, o.role, o.personId, p, o.offsetMin), loadHolidays(o.schoolId, p.from, p.to), loadActivity(o.schoolId, p.from, p.to),
    ]);
    const ctx: DayContext = {
      today: o.today, joined: o.person.joined, holidays: new Map(holidays.map((h) => [h.date, h])),
      isBreak: (d) => isBetweenTerms(d, terms) || (!!onBreakSince && d > onBreakSince && !terms.some((t) => t.start <= d && t.end >= d)),
      isWorkingDay: (d) => (mask & maskBit(d)) !== 0,
      ranOn: (d) => (activity.get(d)?.people ?? 0) >= 3,
    };
    const days = buildDays(p.from, p.to, records, ctx);
    return { days, summary: summarize(days) };
  };
  const prev = previousPeriod(period, terms), lastYear = sameTermLastYear(period, terms);
  const [now, before, yearAgo] = await Promise.all([load(period), prev && load(prev), lastYear && load(lastYear)]);
  return {
    period, days: now.days, summary: now.summary,
    previous: prev && before!.summary.days ? { period: prev, summary: before!.summary } : null,
    lastYear: lastYear && yearAgo!.summary.days ? { period: lastYear, summary: yearAgo!.summary } : null,
    notes: describe(now.summary, before?.summary ?? null, o.kind),
    prevDate: prev?.to ?? null, nextDate: nextAnchor(period, terms, o.today),
  };
}
export type Timeline = NonNullable<Awaited<ReturnType<typeof loadTimeline>>>;
