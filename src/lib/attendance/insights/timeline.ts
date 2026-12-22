/** One person's attendance over a week, month, term or year — PURE calculations. */
import { addDays, daysBetween, type TermSpan } from './holiday';
import type { PublicHolidayKey } from './public-holidays';

/**
 * present / late / absent   count towards every number
 * holiday / off             school closed, weekend, before joining, or the devices were down: never counted
 * none                      a school day with nothing recorded; future = not reached yet
 */
export type DayKind = 'present' | 'late' | 'absent' | 'holiday' | 'off' | 'none' | 'future';
export interface TimelineDay {
  date: string; kind: DayKind;
  arrivalMin?: number | null;  // minutes after local midnight
  lateMinutes?: number | null;
  holiday?: string; holidayKey?: PublicHolidayKey;
}

export type PeriodKind = 'week' | 'month' | 'term' | 'year';
export interface Period { kind: PeriodKind; from: string; to: string; termName?: string }

/** Monday = 0 … Sunday = 6 */
export const weekdayOf = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;

export function periodFor(kind: PeriodKind, date: string, terms: TermSpan[]): Period | null {
  if (kind === 'week') { const from = addDays(date, -weekdayOf(date)); return { kind, from, to: addDays(from, 6) }; }
  if (kind === 'month') {
    const next = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 1)).toISOString().slice(0, 10);
    return { kind, from: `${date.slice(0, 7)}-01`, to: addDays(next, -1) };
  }
  if (kind === 'year') return { kind, from: `${date.slice(0, 4)}-01-01`, to: `${date.slice(0, 4)}-12-31` };
  // During a break, "term" means the one that has just ended.
  const t = [...terms].sort((a, b) => a.start.localeCompare(b.start)).filter((x) => x.start <= date).pop();
  return t ? { kind, from: t.start, to: t.end, termName: t.name } : null;
}
export const previousPeriod = (p: Period, terms: TermSpan[]) => periodFor(p.kind, addDays(p.from, -1), terms);

/** The date to ask for to see the next period, or null when it has not started. */
export function nextAnchor(p: Period, terms: TermSpan[], today: string): string | null {
  const d = p.kind === 'term' ? terms.map((t) => t.start).filter((s) => s > p.from).sort()[0] : addDays(p.to, 1);
  return d && d <= today ? d : null;
}

/** Same term one year earlier: the term starting nearest to 52 weeks before, within 6 weeks. */
export function sameTermLastYear(p: Period, terms: TermSpan[]): Period | null {
  if (p.kind !== 'term') return null;
  const target = addDays(p.from, -364);
  const best = terms.map((t) => ({ t, gap: Math.abs(daysBetween(target, t.start)) })).sort((a, b) => a.gap - b.gap)[0];
  return best && best.gap <= 42 ? { kind: 'term', from: best.t.start, to: best.t.end, termName: best.t.name } : null;
}

export interface Summary {
  days: number; present: number; late: number; absent: number;
  /** % of counted days attended; coming late still counts as attending */
  rate: number | null;
  avgArrivalMin: number | null;
  longestAbsence: number;
  absentByWeekday: number[]; lateByWeekday: number[];
}
export function summarize(days: TimelineDay[]): Summary {
  const s = { present: 0, late: 0, absent: 0 };
  const absentByWeekday = Array(7).fill(0), lateByWeekday = Array(7).fill(0);
  const arrivals: number[] = [];
  let run = 0, longestAbsence = 0;
  for (const d of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    if (d.kind !== 'present' && d.kind !== 'late' && d.kind !== 'absent') continue; // weekends do not break a run
    s[d.kind]++;
    if (d.kind === 'absent') { run++; absentByWeekday[weekdayOf(d.date)]++; } else {
      run = 0;
      if (d.kind === 'late') lateByWeekday[weekdayOf(d.date)]++;
      if (d.arrivalMin != null) arrivals.push(d.arrivalMin);
    }
    longestAbsence = Math.max(longestAbsence, run);
  }
  const n = s.present + s.late + s.absent;
  return {
    ...s, days: n, rate: n ? Math.round(((s.present + s.late) / n) * 1000) / 10 : null,
    avgArrivalMin: arrivals.length ? Math.round(arrivals.reduce((a, b) => a + b, 0) / arrivals.length) : null,
    longestAbsence, absentByWeekday, lateByWeekday,
  };
}

/** The weekday with most of the marks: at least 3 in total, 40% of them on one day, and no tie. */
export function commonWeekday(byDay: number[]): number | null {
  const all = byDay.reduce((a, b) => a + b, 0), max = Math.max(...byDay);
  return all >= 3 && max / all >= 0.4 && byDay.filter((x) => x === max).length === 1 ? byDay.indexOf(max) : null;
}

export type NoteCode = 'notEnough' | 'only' | 'steady' | 'rose' | 'fell' | 'absentDay' | 'lateDay' | 'perfect';
export interface Note { code: NoteCode; now?: number; before?: number; weekday?: number }

/** What to say in words. Comparisons need 5 counted days on both sides (3 for a single week). */
export function describe(now: Summary, before: Summary | null, kind: PeriodKind): Note[] {
  const min = kind === 'week' ? 3 : 5;
  if (now.rate == null || now.days < min) return [{ code: 'notEnough' }];
  const out: Note[] = [];
  if (before?.rate == null || before.days < min) out.push({ code: 'only', now: now.rate });
  else {
    const change = now.rate - before.rate;
    out.push({ code: Math.abs(change) < 1 ? 'steady' : change > 0 ? 'rose' : 'fell', now: now.rate, before: before.rate });
  }
  const a = commonWeekday(now.absentByWeekday), l = commonWeekday(now.lateByWeekday);
  if (a != null) out.push({ code: 'absentDay', weekday: a });
  if (l != null) out.push({ code: 'lateDay', weekday: l });
  if (!now.absent && !now.late) out.push({ code: 'perfect' });
  return out;
}

export interface DayRecord { date: string; status: string; arrivalMin: number | null; lateMinutes: number }
export interface DayContext {
  today: string; joined: string | null;
  /** holidays the school closes for */
  holidays: Map<string, { name: string; key?: PublicHolidayKey }>;
  isBreak: (date: string) => boolean;
  isWorkingDay: (date: string) => boolean;
  /** dates on which devices were really in use; an absence on any other date proves nothing */
  ranOn: (date: string) => boolean;
}

/** Turns stored records into one entry for every date of the period. */
export function buildDays(from: string, to: string, records: DayRecord[], c: DayContext): TimelineDay[] {
  const byDate = new Map(records.map((r) => [r.date, r]));
  const out: TimelineDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const r = byDate.get(date), h = c.holidays.get(date);
    const attended = r && ['present', 'late', 'half_day', 'early_leave'].includes(r.status);
    // Someone who came in on a holiday is shown and counted; nobody is absent on one.
    if (h && !attended) out.push({ date, kind: 'holiday', holiday: h.name, holidayKey: h.key });
    else if (r?.status === 'holiday') out.push({ date, kind: 'holiday' });
    else if (date > c.today) out.push({ date, kind: c.isBreak(date) || !c.isWorkingDay(date) ? 'off' : 'future' });
    else if (c.isBreak(date) || r?.status === 'weekend') out.push({ date, kind: 'off' });
    else if (attended) out.push({ date, kind: r.status === 'late' ? 'late' : 'present', arrivalMin: r.arrivalMin, lateMinutes: r.status === 'late' ? r.lateMinutes : null });
    else if ((c.joined && date < c.joined) || !c.isWorkingDay(date)) out.push({ date, kind: 'off' });
    else if (r?.status === 'absent') out.push({ date, kind: c.ranOn(date) ? 'absent' : 'off' });
    else out.push({ date, kind: 'none' });
  }
  return out;
}
