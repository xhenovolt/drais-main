/** Database reads behind the predictions. Existing tables only. Rules live in ./predictions.ts. */
import { query } from '@/lib/db';
import { addDays, daysBetween, maskBit, type TermSpan } from './holiday';
import { CLASS_OF_TERM, loadHolidayState } from './holiday-data';
import { loadSchoolDays } from './report-data';
import { loadHolidays, loadTerms, loadWorkingMask } from './school-days';
import {
  checkAccuracy, cleanSettings, forecast, forecastOpening, openingsOf, rankLists,
  type Accuracy, type Named, type OpeningForecast, type PastDay, type PredictionSettings,
} from './predictions';

/* ── settings: one row in the existing school_settings table ────────── */
const KEY = 'attendance.predictions';
const settingsRow = async (schoolId: number): Promise<{ id: number; value_text: string | null } | undefined> =>
  ((await query(`SELECT id, value_text FROM school_settings WHERE school_id = ? AND key_name = ? LIMIT 1`, [schoolId, KEY])) as any[])[0];

export async function loadPredictionSettings(schoolId: number): Promise<PredictionSettings> {
  const text = (await settingsRow(schoolId))?.value_text;
  try { return cleanSettings(JSON.parse(text ?? 'null')); } catch { return cleanSettings(null); }
}
export async function savePredictionSettings(schoolId: number, raw: unknown): Promise<PredictionSettings> {
  const clean = cleanSettings(raw), value = JSON.stringify(clean), row = await settingsRow(schoolId);
  if (row) await query(`UPDATE school_settings SET value_text = ? WHERE id = ?`, [value, row.id]);
  else await query(`INSERT INTO school_settings (school_id, key_name, value_text) VALUES (?, ?, ?)`, [schoolId, KEY, value]);
  return clean;
}

/* ── the next school day ────────────────────────────────────────────── */
export interface Target { date: string | null; /** the first day after a term break */ opening: boolean; /** the date is worked out, not entered by the school */ likely: boolean }
async function nextSchoolDay(schoolId: number, today: string): Promise<Target> {
  const [mask, holidays] = await Promise.all([loadWorkingMask(schoolId), loadHolidays(schoolId, today, addDays(today, 21))]);
  const off = new Set(holidays.map((h) => h.date));
  const now = await loadHolidayState(schoolId, today);
  const reopening = (s: typeof now): Target => ({ date: s.reopens, opening: true, likely: s.reopenSource !== 'system' });
  if (now.kind === 'break') return reopening(now);
  for (let i = 1; i <= 21; i++) {
    const d = addDays(today, i);
    if (off.has(d) || !(mask & maskBit(d))) continue;
    const then = await loadHolidayState(schoolId, d); // the term may end before then
    return then.kind === 'break' ? reopening(then) : { date: d, opening: false, likely: false };
  }
  return { date: null, opening: false, likely: false };
}

/* ── people and their days ──────────────────────────────────────────── */
export type PredictionRole = 'student' | 'staff';
export interface PredictionQuery { schoolId: number; role: PredictionRole; today: string; offsetMin: number; /** a teacher's own classes */ classIds?: number[] }

async function loadPeople(q: PredictionQuery, termId: number): Promise<Named[]> {
  if (q.classIds && !q.classIds.length) return [];
  const rows = (await (q.role === 'student'
    ? query(
      `SELECT s.person_id, p.first_name, p.last_name, c.name AS group_name
         FROM students s JOIN people p ON p.id = s.person_id
         ${CLASS_OF_TERM}
         LEFT JOIN classes c ON c.id = e.class_id
        WHERE s.school_id = ? AND s.status = 'active' AND s.deleted_at IS NULL
          ${q.classIds ? `AND e.class_id IN (${q.classIds.map(() => '?').join(',')})` : ''}`,
      [termId, q.schoolId, q.schoolId, ...(q.classIds ?? [])],
    )
    : query(
      `SELECT sf.person_id, p.first_name, p.last_name, NULL AS group_name
         FROM staff sf JOIN people p ON p.id = sf.person_id
        WHERE sf.school_id = ? AND sf.status = 'active' AND sf.deleted_at IS NULL`, [q.schoolId],
    ))) as any[];
  const seen = new Map<number, Named>();
  for (const r of rows) seen.set(Number(r.person_id), { personId: Number(r.person_id), name: `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim(), group: r.group_name ?? null });
  return [...seen.values()];
}

const minutes = (t: string | null | undefined): number | null => { const m = /^(\d{1,2}):(\d{2})/.exec(t ?? ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/** Arrival deadline for a rule on a date: the staff shift (negative id), the weekday's own time, or the rule's time. */
async function loadDeadlines(schoolId: number): Promise<(ruleId: number | null, date: string) => number | null> {
  const [rules, days, shifts] = await Promise.all([
    query(`SELECT id, arrival_end_time AS t FROM attendance_rules WHERE school_id = ?`, [schoolId]) as Promise<any[]>,
    (query(
      `SELECT o.rule_id, o.weekday, o.arrival_end_time AS t FROM attendance_rule_day_overrides o JOIN attendance_rules r ON r.id = o.rule_id
        WHERE r.school_id = ? AND o.arrival_end_time IS NOT NULL`, [schoolId],
    ) as Promise<any[]>).catch(() => []), // these two tables may not exist at a school that never used them
    (query(`SELECT id, start_time AS t FROM shifts WHERE school_id = ?`, [schoolId]) as Promise<any[]>).catch(() => []),
  ]);
  const at = new Map<string, number | null>();
  for (const r of rules) at.set(String(r.id), minutes(r.t));
  for (const r of shifts) at.set(String(-Number(r.id)), minutes(r.t));
  for (const r of days) at.set(`${r.rule_id}/${r.weekday}`, minutes(r.t));
  return (id, date) => (id == null ? null : at.get(`${id}/${new Date(`${date}T00:00:00Z`).getUTCDay()}`) ?? at.get(String(id)) ?? null);
}

const list = (a: unknown[]) => a.map(() => '?').join(',');
/** An absence recorded before the learner joined does not count. */
const JOINED = `NOT (ar.status = 'absent' AND s.admission_date IS NOT NULL AND s.admission_date > ar.attendance_date)`;
const scopeSql = (q: PredictionQuery) => (q.role === 'student'
  ? `JOIN students s ON s.person_id = ar.person_id AND s.school_id = ar.school_id AND s.deleted_at IS NULL AND s.status = 'active' AND ${JOINED}` : '');

async function loadDays(q: PredictionQuery, days: string[], ids: Set<number>): Promise<Map<number, PastDay[]>> {
  const out = new Map<number, Map<string, PastDay>>();
  if (!days.length || !ids.size) return new Map();
  const [rows, deadline] = await Promise.all([
    query(
      // The stored instant is UTC; read it as minutes so no driver time zone can shift it.
      `SELECT ar.person_id, DATE_FORMAT(ar.attendance_date, '%Y-%m-%d') AS d, ar.status, ar.rule_id,
              HOUR(ar.first_in_at) * 60 + MINUTE(ar.first_in_at) AS utc
         FROM attendance_records ar ${scopeSql(q)}
        WHERE ar.school_id = ? AND ar.role_type = ? AND ar.attendance_date IN (${list(days)})
          AND ar.status IN ('present','late','half_day','early_leave','absent')
          ${q.classIds ? `AND ar.person_id IN (${list([...ids])})` : ''}
        ORDER BY ar.attendance_date`,
      [q.schoolId, q.role, ...days, ...(q.classIds ? ids : [])],
    ) as Promise<any[]>, loadDeadlines(q.schoolId),
  ]);
  for (const r of rows) {
    const id = Number(r.person_id);
    if (!ids.has(id)) continue;
    const outcome = r.status === 'absent' ? 'absent' : r.status === 'late' ? 'late' : 'present';
    const due = r.utc == null || outcome === 'absent' ? null : deadline(r.rule_id == null ? null : Number(r.rule_id), r.d);
    const came = (((Number(r.utc) + q.offsetMin) % 1440) + 1440) % 1440;
    if (!out.has(id)) out.set(id, new Map());
    out.get(id)!.set(r.d, { date: r.d, outcome, earlyBy: due == null ? null : due - came });
  }
  return new Map([...out].map(([id, m]) => [id, [...m.values()]]));
}

/* ── opening day ────────────────────────────────────────────────────── */
export type OpeningPerson = Named & OpeningForecast;
async function loadOpenings(q: PredictionQuery, people: Named[], terms: TermSpan[]): Promise<OpeningPerson[]> {
  const past = terms.filter((t) => t.start < q.today).sort((a, b) => b.start.localeCompare(a.start)).slice(0, 6);
  if (!past.length || !people.length) return [];
  const schoolDays = await loadSchoolDays(q, terms, past[past.length - 1].start, q.today);
  // When nothing was recorded in a term's first week, nobody knows who came on day one.
  const firsts = past.flatMap((t) => { const d = schoolDays.find((x) => x >= t.start && x <= t.end); return d && daysBetween(t.start, d) <= 7 ? [{ first: d }] : []; });
  const days = new Map<number, PastDay[]>();
  await Promise.all(firsts.map(async ({ first }) => {
    const rows = (await query(
      `SELECT ar.person_id, MAX(CASE WHEN ar.attendance_date = ? THEN ar.status END) AS day_one,
              DATE_FORMAT(MIN(CASE WHEN ar.status <> 'absent' THEN ar.attendance_date END), '%Y-%m-%d') AS came
         FROM attendance_records ar ${scopeSql(q)}
        WHERE ar.school_id = ? AND ar.role_type = ? AND ar.attendance_date BETWEEN ? AND ?
          AND ar.status IN ('present','late','half_day','early_leave','absent')
        GROUP BY ar.person_id`, [first, q.schoolId, q.role, first, addDays(first, 42)],
    )) as any[];
    for (const r of rows) {
      const mine = days.get(Number(r.person_id)) ?? [];
      if (r.day_one) mine.push({ date: first, outcome: r.day_one === 'absent' ? 'absent' : 'present', earlyBy: null });
      if (r.came && r.came !== first) mine.push({ date: r.came, outcome: 'present', earlyBy: null });
      days.set(Number(r.person_id), mine);
    }
  }));
  return people.map((p) => ({ ...p, ...forecastOpening(openingsOf(firsts, (days.get(p.personId) ?? []).sort((a, b) => a.date.localeCompare(b.date)))) }))
    .sort((a, b) => b.onTime / (b.of || 1) - a.onTime / (a.of || 1) || b.of - a.of || a.name.localeCompare(b.name));
}

/* ── everything together ────────────────────────────────────────────── */
export interface Predictions {
  target: Target; settings: PredictionSettings; people: number; schoolDays: number;
  lists: ReturnType<typeof rankLists>;
  openings: OpeningPerson[] | null;
  accuracy: { absent: Accuracy | null; late: Accuracy | null } | null;
}
const TEST_DAYS = 10;

async function compute(q: PredictionQuery, settings: PredictionSettings): Promise<Predictions> {
  const [target, terms] = await Promise.all([nextSchoolDay(q.schoolId, q.today), loadTerms(q.schoolId)]);
  const term = [...terms].sort((a, b) => b.start.localeCompare(a.start)).find((t) => t.start <= q.today);
  const people = await loadPeople(q, term?.id ?? 0);
  const need = Math.max(settings.lookbackWeeks * 5, 40) + TEST_DAYS;
  // Counted in school days, so a long holiday does not wipe out the history.
  const [all, openings] = await Promise.all([
    loadSchoolDays(q, terms, addDays(q.today, -400), q.today), target.opening ? loadOpenings(q, people, terms) : null,
  ]);
  const schoolDays = all.slice(-need), days = await loadDays(q, schoolDays, new Set(people.map((p) => p.personId)));
  const past = people.map((who) => days.get(who.personId) ?? []), day = target.date ?? addDays(q.today, 1);
  return {
    target, settings, people: people.length, schoolDays: Math.min(schoolDays.length, settings.lookbackWeeks * 5),
    lists: rankLists(people.map((who, i) => ({ who, f: forecast(past[i], day, settings) })), settings),
    openings, accuracy: target.opening ? null : { absent: checkAccuracy(past, 'absent', settings), late: checkAccuracy(past, 'late', settings) },
  };
}

/** Heavy enough to keep for five minutes; changed settings show at once because they are part of the key. */
const TTL = 300_000;
const cache = new Map<string, { until: number; value: Promise<Predictions> }>();
export async function loadPredictions(q: PredictionQuery): Promise<Predictions> {
  const settings = await loadPredictionSettings(q.schoolId);
  const key = JSON.stringify([q.schoolId, q.role, q.today, q.classIds ? [...q.classIds].sort((a, b) => a - b) : 'all', settings]);
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  if (cache.size > 100) cache.clear();
  const value = compute(q, settings);
  cache.set(key, { until: Date.now() + TTL, value });
  value.catch(() => cache.delete(key));
  return value;
}
