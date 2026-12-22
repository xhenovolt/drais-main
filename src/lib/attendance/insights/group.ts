/**
 * Group analysis — PURE calculations: how a class, stream, gender or the whole school attends,
 * and on which kinds of day it attends worse. Works on one small line per day and group, never on named people.
 */
import { addDays, daysBetween } from './holiday';
import { weekdayOf } from './timeline';

export interface CubeRow {
  date: string; classId: number | null; className: string | null; streamId: number | null; streamName: string | null;
  sex: 'male' | 'female' | 'unknown'; boarding: boolean;
  present: number; late: number; absent: number;
}
export interface Filter { classId?: number; sex?: 'male' | 'female' }
export type Breakdown = 'class' | 'stream' | 'gender' | 'residence';

export interface Rates { days: number; /** learner-days with a verdict */ counted: number; rate: number | null; late: number | null; absent: number | null }
export const applyFilter = (rows: CubeRow[], f: Filter) => rows.filter((r) => (!f.classId || r.classId === f.classId) && (!f.sex || r.sex === f.sex));
const pct = (a: number, n: number) => (n ? Math.round((a / n) * 1000) / 10 : null);
export function rates(rows: CubeRow[]): Rates {
  let p = 0, l = 0, a = 0; const days = new Set<string>();
  for (const r of rows) { p += r.present; l += r.late; a += r.absent; days.add(r.date); }
  const n = p + l + a;
  return { days: days.size, counted: n, rate: pct(p + l, n), late: pct(l, n), absent: pct(a, n) };
}
function splitBy<K>(rows: CubeRow[], key: (r: CubeRow) => K): Map<K, CubeRow[]> {
  const m = new Map<K, CubeRow[]>();
  for (const r of rows) { const k = key(r), list = m.get(k); if (list) list.push(r); else m.set(k, [r]); }
  return m;
}

export interface GroupRow { key: string; name: string | null; /** average learners counted per day */ learners: number; now: Rates; before: number | null; lastYear: number | null; change: number | null }
/** Groups smaller than this, or with fewer days, are listed but never called best or worst. */
export const MIN_LEARNERS = 5, MIN_DAYS = 5;
const keyOf: Record<Breakdown, (r: CubeRow) => string> = {
  class: (r) => String(r.classId ?? ''), stream: (r) => `${r.classId ?? ''}:${r.streamId ?? ''}`, gender: (r) => r.sex, residence: (r) => (r.boarding ? 'boarding' : 'day'),
};
/** Rows must arrive in display order; groups keep it. */
export function breakdown(by: Breakdown, now: CubeRow[], before: CubeRow[], lastYear: CubeRow[]): GroupRow[] {
  const old = splitBy(before, keyOf[by]), year = splitBy(lastYear, keyOf[by]);
  const comparable = (rows?: CubeRow[]) => { const r = rows && rates(rows); return r && r.days >= MIN_DAYS ? r.rate : null; };
  return [...splitBy(now, keyOf[by])].map(([key, rows]) => {
    const r = rates(rows), prev = comparable(old.get(key)), first = rows[0];
    return {
      key, now: r, learners: Math.round(r.counted / r.days), before: prev, lastYear: comparable(year.get(key)),
      change: prev == null || r.rate == null || r.days < MIN_DAYS ? null : Math.round((r.rate - prev) * 10) / 10,
      name: by === 'class' ? first.className : by === 'stream' ? (first.className ? [first.className, first.streamName].filter(Boolean).join(' ') : null) : key,
    };
  });
}

export interface Review { best: GroupRow | null; worst: GroupRow | null; improved: GroupRow | null; declined: GroupRow | null }
export function review(groups: GroupRow[]): Review {
  const fair = groups.filter((g) => g.name && g.learners >= MIN_LEARNERS && g.now.days >= MIN_DAYS && g.now.rate != null);
  const top = (xs: GroupRow[], score: (g: GroupRow) => number) => [...xs].sort((a, b) => score(b) - score(a) || a.name!.localeCompare(b.name!))[0] ?? null;
  const best = fair.length > 1 ? top(fair, (g) => g.now.rate!) : null, worst = fair.length > 1 ? top(fair, (g) => -g.now.rate!) : null;
  const same = best?.now.rate === worst?.now.rate; // everyone equal: nobody is best or worst
  return {
    best: same ? null : best, worst: same ? null : worst,
    improved: top(fair.filter((g) => (g.change ?? 0) >= 1), (g) => g.change!), declined: top(fair.filter((g) => (g.change ?? 0) <= -1), (g) => -g.change!),
  };
}

/* ── patterns ───────────────────────────────────────────────────────── */
export type EventKind = 'beforeHoliday' | 'afterHoliday' | 'exam' | 'firstWeek' | 'lastWeek';
export interface Calendar {
  /** days school ran in the period, in order */
  days: string[];
  /** closed holidays that fell on a working day */
  holidays: string[];
  terms: Array<{ start: string; end: string }>;
  /** "date|classId" of every exam on record */
  exams: Set<string>;
  today: string;
}
/** Which of the period's days are special. A holiday's neighbours count only when at most 4 days away (a weekend between). */
export function specialDays(c: Calendar): Record<Exclude<EventKind, 'exam'>, Set<string>> {
  const out = { beforeHoliday: new Set<string>(), afterHoliday: new Set<string>(), firstWeek: new Set<string>(), lastWeek: new Set<string>() };
  for (const h of c.holidays) {
    // The neighbours must be school days with no term break between, so the limit is short.
    const before = c.days.filter((d) => d < h).pop(), after = c.days.find((d) => d > h);
    if (before && daysBetween(before, h) <= 4) out.beforeHoliday.add(before);
    if (after && daysBetween(h, after) <= 4) out.afterHoliday.add(after);
  }
  for (const t of c.terms) {
    for (const d of c.days) {
      if (d >= t.start && d < addDays(t.start, 7 - weekdayOf(t.start))) out.firstWeek.add(d);
      if (t.end < c.today && d <= t.end && d >= addDays(t.end, -weekdayOf(t.end))) out.lastWeek.add(d);
    }
  }
  return out;
}

export interface Slice extends Rates { key: string }
export interface Patterns { weekdays: Slice[]; months: Slice[]; events: Slice[]; /** days with nothing special */ ordinary: Rates; daily: Array<{ date: string; rate: number; counted: number }> }
export function patterns(rows: CubeRow[], c: Calendar): Patterns {
  const special = specialDays(c), sets = Object.entries(special) as Array<[EventKind, Set<string>]>;
  const exam = (r: CubeRow) => c.exams.has(`${r.date}|${r.classId}`);
  const slices = (m: Map<string, CubeRow[]>) => [...m].map(([key, xs]) => ({ key, ...rates(xs) })).sort((a, b) => a.key.localeCompare(b.key));
  return {
    weekdays: slices(splitBy(rows, (r) => String(weekdayOf(r.date)))), months: slices(splitBy(rows, (r) => r.date.slice(0, 7))),
    events: [...sets.map(([key, set]) => ({ key, ...rates(rows.filter((r) => set.has(r.date))) })), { key: 'exam', ...rates(rows.filter(exam)) }].filter((e) => e.counted),
    ordinary: rates(rows.filter((r) => !exam(r) && !sets.some(([, set]) => set.has(r.date)))),
    daily: [...splitBy(rows, (r) => r.date)].map(([date, xs]) => { const r = rates(xs); return { date, rate: r.rate!, counted: r.counted }; }).filter((d) => d.counted).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export type FindingCode = 'notEnough' | 'only' | 'steady' | 'rose' | 'fell' | 'weekday' | 'event' | 'gender';
export interface Finding { code: FindingCode; now?: number; before?: number; key?: string }
const CLEAR = 3; // points; smaller differences are not worth mentioning
/** The few things worth saying in words. */
export function findings(now: Rates, before: Rates | null, p: Patterns, sexes: GroupRow[]): Finding[] {
  if (now.rate == null || now.days < MIN_DAYS) return [{ code: 'notEnough' }];
  const out: Finding[] = [];
  if (before?.rate == null || before.days < MIN_DAYS) out.push({ code: 'only', now: now.rate });
  else out.push({ code: Math.abs(now.rate - before.rate) < 1 ? 'steady' : now.rate > before.rate ? 'rose' : 'fell', now: now.rate, before: before.rate });
  // A weekday needs 3 of its own days, and to stand out from the average.
  const day = p.weekdays.filter((w) => w.days >= 3).sort((a, b) => b.absent! - a.absent!)[0];
  if (day && day.absent! - now.absent! >= CLEAR) out.push({ code: 'weekday', key: day.key, now: day.absent!, before: now.absent! });
  // A single day before one holiday proves nothing: 2 days are needed.
  const event = p.events.filter((e) => e.days >= 2).sort((a, b) => b.absent! - a.absent!)[0];
  if (event && p.ordinary.days >= MIN_DAYS && event.absent! - p.ordinary.absent! >= CLEAR) out.push({ code: 'event', key: event.key, now: event.absent!, before: p.ordinary.absent! });
  const boys = sexes.find((s) => s.key === 'male'), girls = sexes.find((s) => s.key === 'female');
  if (boys?.now.rate != null && girls?.now.rate != null && Math.min(boys.learners, girls.learners) >= MIN_LEARNERS && Math.abs(boys.now.rate - girls.now.rate) >= CLEAR) {
    out.push({ code: 'gender', key: boys.now.rate < girls.now.rate ? 'male' : 'female', now: Math.min(boys.now.rate, girls.now.rate), before: Math.max(boys.now.rate, girls.now.rate) });
  }
  return out;
}
