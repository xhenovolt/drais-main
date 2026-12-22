/** Database reads for group analysis. Existing tables only, read-only. Rules live in ./group.ts. */
import { query } from '@/lib/db';
import { maskBit } from './holiday';
import { CLASS_OF_TERM } from './holiday-data';
import { loadOpenHolidays } from './open-holidays';
import { loadSchoolDays } from './report-data';
import { loadHolidays, loadTerms, loadWorkingMask } from './school-days';
import { nextAnchor, periodFor, previousPeriod, sameTermLastYear, type Period, type PeriodKind } from './timeline';
import { applyFilter, breakdown, findings, patterns, rates, review, type Breakdown, type Calendar, type CubeRow, type Filter } from './group';

export interface GroupQuery {
  schoolId: number; kind: PeriodKind; date: string; today: string;
  /** a teacher's own classes; undefined = the whole school */
  classIds?: number[];
}

/** One line per day, class, stream, gender and day/boarding. Each period uses the classes of its own term. */
async function loadCube(q: GroupQuery, days: string[], termId: number): Promise<CubeRow[]> {
  if (!days.length || (q.classIds && !q.classIds.length)) return [];
  const rows = (await query(
    `SELECT DATE_FORMAT(ar.attendance_date, '%Y-%m-%d') AS d, c.id AS class_id, c.name AS class_name, st.id AS stream_id, st.name AS stream_name,
            CASE WHEN LOWER(TRIM(p.gender)) IN ('male','m') THEN 'male' WHEN LOWER(TRIM(p.gender)) IN ('female','f') THEN 'female' ELSE 'unknown' END AS sex_key,
            CASE WHEN s.residency_status = 'boarding' THEN 1 ELSE 0 END AS boarding,
            SUM(ar.status IN ('present','half_day','early_leave')) AS present, SUM(ar.status = 'late') AS late, SUM(ar.status = 'absent') AS absent
       FROM attendance_records ar
       JOIN students s ON s.person_id = ar.person_id AND s.school_id = ar.school_id AND s.deleted_at IS NULL
       JOIN people p ON p.id = s.person_id
       ${CLASS_OF_TERM}
       LEFT JOIN classes c ON c.id = e.class_id
       LEFT JOIN streams st ON st.id = e.stream_id AND st.class_id = c.id
      WHERE ar.school_id = ? AND ar.role_type = 'student' AND ar.attendance_date IN (${days.map(() => '?').join(',')})
        AND ar.status IN ('present','half_day','early_leave','late','absent')
        AND NOT (ar.status = 'absent' AND s.admission_date IS NOT NULL AND s.admission_date > ar.attendance_date)
        ${q.classIds ? `AND e.class_id IN (${q.classIds.map(() => '?').join(',')})` : ''}
      GROUP BY ar.attendance_date, c.id, c.name, c.class_level, st.id, st.name, sex_key, boarding
      ORDER BY c.id IS NULL, c.class_level IS NULL, c.class_level, c.name, st.name, ar.attendance_date`,
    [termId, q.schoolId, q.schoolId, ...days, ...(q.classIds ?? [])],
  )) as any[];
  return rows.map((r) => ({
    date: String(r.d), classId: r.class_id == null ? null : Number(r.class_id), className: r.class_name ?? null,
    streamId: r.stream_id == null ? null : Number(r.stream_id), streamName: r.stream_name ?? null, sex: r.sex_key, boarding: Number(r.boarding) === 1,
    present: Number(r.present), late: Number(r.late), absent: Number(r.absent),
  }));
}

async function loadExamDays(schoolId: number, p: Period): Promise<Set<string>> {
  const rows = (await query(
    `SELECT DISTINCT DATE_FORMAT(date, '%Y-%m-%d') AS d, class_id FROM exams
      WHERE school_id = ? AND deleted_at IS NULL AND class_id IS NOT NULL AND date BETWEEN ? AND ?`, [schoolId, p.from, p.to],
  ).catch(() => [])) as any[]; // exam dates are optional extra detail
  return new Set(rows.map((r) => `${r.d}|${Number(r.class_id)}`));
}

async function loadAll(q: GroupQuery) {
  const terms = await loadTerms(q.schoolId);
  const period = periodFor(q.kind, q.date, terms);
  if (!period) return null;
  const prev = previousPeriod(period, terms), lastYear = sameTermLastYear(period, terms);
  const days = async (p: Period | null) => (p ? loadSchoolDays({ schoolId: q.schoolId, role: 'student', today: q.today }, terms, p.from, p.to < q.today ? p.to : q.today) : []);
  const cube = async (p: Period | null) => {
    if (!p) return [];
    const t = periodFor('term', p.to < q.today ? p.to : q.today, terms);
    return loadCube(q, await days(p), terms.find((x) => t && x.start === t.from && x.end === t.to)?.id ?? 0);
  };
  const [now, before, year, schoolDays, holidays, mask, exams] = await Promise.all([
    cube(period), cube(prev), cube(lastYear), days(period), loadHolidays(q.schoolId, period.from, period.to), loadWorkingMask(q.schoolId), loadExamDays(q.schoolId, period),
  ]);
  const calendar: Calendar = { days: schoolDays, holidays: holidays.map((h) => h.date).filter((d) => mask & maskBit(d)), terms, exams, today: q.today };
  return { period, prev, lastYear, prevDate: prev?.to ?? null, nextDate: nextAnchor(period, terms, q.today), now, before, year, calendar };
}

/** The daily lines are kept for two minutes; choosing a class or gender then needs no new query. */
const TTL = 120_000;
const cache = new Map<string, { until: number; value: ReturnType<typeof loadAll> }>();
async function cached(q: GroupQuery) {
  const key = JSON.stringify([{ ...q, classIds: q.classIds && [...q.classIds].sort() }, [...await loadOpenHolidays(q.schoolId)].sort()]);
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  if (cache.size > 100) cache.clear();
  const value = loadAll(q);
  cache.set(key, { until: Date.now() + TTL, value });
  value.catch(() => cache.delete(key)); // never remember a failure
  return value;
}

export async function loadGroupAnalysis(q: GroupQuery, f: Filter, by: Breakdown) {
  const all = await cached(q);
  if (!all) return null;
  const now = applyFilter(all.now, f), before = applyFilter(all.before, f), year = applyFilter(all.year, f);
  const total = rates(now), previous = rates(before), lastYear = rates(year), shape = patterns(now, all.calendar);
  const groups = breakdown(by, now, before, year);
  const classes = [...new Map(all.now.filter((r) => r.classId != null).map((r) => [r.classId!, r.className])).entries()].map(([id, name]) => ({ id, name: name ?? '' }));
  return {
    period: all.period, prevDate: all.prevDate, nextDate: all.nextDate, days: all.calendar.days.length, unfinished: all.period.to >= q.today, classes,
    total, previous: all.prev && previous.counted ? { period: all.prev, ...previous } : null, lastYear: all.lastYear && lastYear.counted ? { period: all.lastYear, ...lastYear } : null,
    groups, review: review(groups), ...shape, findings: findings(total, previous.counted ? previous : null, shape, f.sex ? [] : breakdown('gender', now, [], [])),
  };
}
export type GroupAnalysis = NonNullable<Awaited<ReturnType<typeof loadGroupAnalysis>>>;
