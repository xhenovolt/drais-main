/**
 * Holiday mode — PURE calculations (no database, no clock).
 * Decides whether school is on holiday, when it reopens, and how last term went.
 */
import type { PublicHolidayKey } from './public-holidays';
import type { LikelyReopening, ReopenSource } from './school-calendar';

const DAY = 86_400_000;
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => new Date(toMs(d) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY);
/** Term break: a gap between two terms that is short enough to be real (see MAX_BREAK). */
export function isBetweenTerms(date: string, terms: TermSpan[]): boolean {
  if (terms.some((t) => t.start <= date && t.end >= date)) return false;
  const before = terms.filter((t) => t.end < date).map((t) => t.end).sort().pop();
  const after = terms.filter((t) => t.start > date).map((t) => t.start).sort()[0];
  return !!before && !!after && daysBetween(before, after) <= MAX_BREAK;
}
/** Same bits as attendance_rules.weekday_mask: Mon=1 … Sun=64 */
export const maskBit = (d: string) => 1 << ((new Date(toMs(d)).getUTCDay() + 6) % 7);

export interface TermSpan { id: number; name: string; start: string; end: string }
/** key is set for a built-in public holiday, and missing for one the school entered. */
export interface HolidayRow { date: string; name: string; key?: PublicHolidayKey; expected?: boolean }
export type Greeting = 'christmas' | 'newYear' | 'easter' | 'eid' | 'independence' | 'general';

/** From the name the school itself gave the holiday; anything else gets the general greeting. */
export function greetingFor(name: string | null): Greeting {
  const n = (name ?? '').toLowerCase();
  if (/christmas|xmas|boxing|الميلاد/.test(n)) return 'christmas';
  if (/new year|رأس السنة/.test(n)) return 'newYear';
  if (/easter|good friday|الفصح/.test(n)) return 'easter';
  if (/\b(eid|idd|id[- ]ul|id al)\b|عيد الفطر|عيد الأضحى/.test(n)) return 'eid';
  if (/independence|الاستقلال/.test(n)) return 'independence';
  return 'general';
}

/** A gap longer than this means term dates were not kept up to date, not a holiday. */
const MAX_BREAK = 120;
const MAX_BREAK_WITHOUT_NEXT_TERM = 70;

export interface HolidayState {
  /** holiday = a named day off during term; break = between two terms */
  kind: 'none' | 'holiday' | 'break';
  name: string | null; publicKey: PublicHolidayKey | null; expected: boolean; greeting: Greeting;
  /** First school day after the holiday. Only source 'system' is a date the school set itself. */
  reopens: string | null; reopenSource: ReopenSource | null; daysLeft: number | null;
  lastTerm: TermSpan | null;
}

export function holidayState(
  today: string, terms: TermSpan[], holidays: HolidayRow[], workingMask: number,
  /** most likely opening after a given end of term, used only when next term has no dates */
  likely?: (termEnd: string) => LikelyReopening | null,
): HolidayState {
  const sorted = [...terms].sort((a, b) => a.start.localeCompare(b.start));
  const inTerm = sorted.find((t) => t.start <= today && t.end >= today);
  const lastTerm = [...sorted].sort((a, b) => a.end.localeCompare(b.end)).filter((t) => t.end < today).pop() ?? null;
  const nextTerm = sorted.find((t) => t.start > today);
  const names = new Map(holidays.map((h) => [h.date, h]));
  const row = names.get(today);
  const name = row?.name ?? null;

  const gap = lastTerm ? daysBetween(lastTerm.end, nextTerm?.start ?? today) : Infinity;
  const onBreak = !inTerm && gap <= (nextTerm ? MAX_BREAK : MAX_BREAK_WITHOUT_NEXT_TERM);
  const kind = onBreak ? 'break' : name ? 'holiday' : 'none';
  const base = {
    kind, name, publicKey: row?.key ?? null, expected: !!row?.expected, greeting: greetingFor(name), lastTerm,
  } as const;
  if (kind === 'none') return { ...base, reopens: null, reopenSource: null, daysLeft: null };

  const firstSchoolDay = (from: string): string | null => {
    for (let d = from, i = 0; i < 60; d = addDays(d, 1), i++) if (!names.has(d) && workingMask & maskBit(d)) return d;
    return null;
  };
  const nextOpening = (termEnd: string): { date: string | null; source: ReopenSource } => {
    if (nextTerm) return { date: firstSchoolDay(nextTerm.start), source: 'system' };
    const guess = likely?.(termEnd);
    // A guess that has already passed was wrong; say nothing rather than guess again.
    return guess && guess.date > today ? { date: firstSchoolDay(guess.date), source: guess.source } : { date: null, source: 'system' };
  };
  let open = kind === 'holiday' ? { date: firstSchoolDay(addDays(today, 1)), source: 'system' as ReopenSource } : nextOpening(lastTerm!.end);
  // The last days of term can be a holiday: school then reopens next term.
  if (kind === 'holiday' && inTerm && open.date && open.date > inTerm.end) open = nextOpening(inTerm.end);
  const reopens = open.date;
  return { ...base, reopens, reopenSource: reopens ? open.source : null, daysLeft: reopens ? daysBetween(today, reopens) : null };
}

/* ── last term in numbers ───────────────────────────────────────────── */
/** One person's term. attended = present, late, half day or left early; expected = those plus absent. */
export interface PersonTerm {
  name: string; className: string | null; current: boolean;
  attended1: number; expected1: number; // first half of the term
  attended2: number; expected2: number; // second half
}
export interface Improved { name: string; className: string | null; from: number; to: number }
export interface Recap { rate: number; bestClasses: Array<{ name: string; rate: number }>; improved: Improved[] }

const pct = (a: number, n: number) => Math.round((a / n) * 1000) / 10;
const MIN_CLASS_SIZE = 5, MIN_HALF_DAYS = 10, MIN_GAIN = 5;

/** Needs 10+ expected days in each half and a gain of 5+ points. Top 3; ties go to the higher final rate. */
export function mostImproved(people: PersonTerm[]): Improved[] {
  return people
    .filter((p) => p.current && p.expected1 >= MIN_HALF_DAYS && p.expected2 >= MIN_HALF_DAYS)
    .map((p) => ({ name: p.name, className: p.className, from: pct(p.attended1, p.expected1), to: pct(p.attended2, p.expected2) }))
    .filter((p) => p.to - p.from >= MIN_GAIN)
    .sort((a, b) => (b.to - b.from) - (a.to - a.from) || b.to - a.to || a.name.localeCompare(b.name))
    .slice(0, 3);
}

export function buildRecap(learners: PersonTerm[]): Recap | null {
  let attended = 0, expected = 0;
  const classes = new Map<string, { a: number; n: number; size: number }>();
  for (const p of learners) {
    const a = p.attended1 + p.attended2, n = p.expected1 + p.expected2;
    if (!n) continue;
    attended += a; expected += n;
    if (!p.className) continue;
    const c = classes.get(p.className) ?? { a: 0, n: 0, size: 0 };
    classes.set(p.className, { a: c.a + a, n: c.n + n, size: c.size + 1 });
  }
  if (!expected) return null;
  const bestClasses = [...classes].filter(([, c]) => c.size >= MIN_CLASS_SIZE)
    .map(([name, c]) => ({ name, rate: pct(c.a, c.n) }))
    .sort((a, b) => b.rate - a.rate || a.name.localeCompare(b.name)).slice(0, 3);
  return { rate: pct(attended, expected), bestClasses, improved: mostImproved(learners) };
}
