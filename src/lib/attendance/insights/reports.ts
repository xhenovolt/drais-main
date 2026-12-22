/**
 * Attendance reports — PURE calculations (no database, no clock). Every limit is a named constant.
 * A "counted day" is a day school ran and the person has a present, late or absent verdict;
 * weekends, holidays, term breaks and days before joining never reach these functions.
 */
export interface Tally { present: number; late: number; absent: number; lateMinutes: number; arrivalSum: number; arrivalDays: number }
export interface PersonTally {
  personId: number; studentId?: number; name: string;
  /** class for learners, department (or position) for staff */
  group: string | null; stream?: string | null;
  now: Tally; before: Tally;
}

export const counted = (t: Tally) => t.present + t.late + t.absent;
const pct = (a: number, n: number) => Math.round((a / n) * 1000) / 10;
/** % of counted days attended; late counts as attending */
export const rateOf = (t: Tally): number | null => (counted(t) ? pct(t.present + t.late, counted(t)) : null);
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
export const addTallies = (ts: Tally[]): Tally => ({
  present: sum(ts, (t) => t.present), late: sum(ts, (t) => t.late), absent: sum(ts, (t) => t.absent),
  lateMinutes: sum(ts, (t) => t.lateMinutes), arrivalSum: sum(ts, (t) => t.arrivalSum), arrivalDays: sum(ts, (t) => t.arrivalDays),
});
function grouped<T extends { group: string | null }>(rows: T[]): Array<[string | null, T[]]> {
  const m = new Map<string | null, T[]>();
  for (const r of rows) m.set(r.group, [...(m.get(r.group) ?? []), r]);
  return [...m];
}

/** Nobody is judged on fewer days than this. */
export const MIN_DAYS = 10;

/* ── A. chronic absence ─────────────────────────────────────────────── */
export const CHRONIC = 10, SEVERE = 20; // % of counted days missed
export interface ChronicRow { personId: number; name: string; group: string | null; days: number; absent: number; missed: number; before: number | null; severe: boolean }
export function chronicAbsence(rows: PersonTally[]): { checked: number; list: ChronicRow[] } {
  const known = rows.filter((r) => counted(r.now) >= MIN_DAYS);
  const list = known.map((r) => {
    const days = counted(r.now), missed = pct(r.now.absent, days);
    return {
      personId: r.personId, name: r.name, group: r.group, days, absent: r.now.absent, missed, severe: missed >= SEVERE,
      before: counted(r.before) >= MIN_DAYS ? pct(r.before.absent, counted(r.before)) : null,
    };
  }).filter((r) => r.missed >= CHRONIC).sort((a, b) => b.missed - a.missed || b.absent - a.absent || byName(a, b));
  return { checked: known.length, list };
}

/* ── C. attendance and marks ────────────────────────────────────────── */
export const MIN_GROUP = 5; // no average is shown for fewer learners than this
const BANDS = [95, 90, 80, 0];
export interface MarkRow { personId: number; name: string; group: string | null; rate: number; mark: number }
export interface MarksReport {
  learners: MarkRow[];
  bands: Array<{ from: number; to: number; learners: number; average: number | null }>;
  /** average mark of learners attending 90%+ and of the rest; null when either side is too small */
  gap: { high: number; low: number } | null;
}
const average = (xs: number[]) => (xs.length >= MIN_GROUP ? Math.round((sum(xs, (x) => x) / xs.length) * 10) / 10 : null);
export function attendanceAndMarks(rows: PersonTally[], marks: Map<number, number>): MarksReport {
  const learners = rows.flatMap((r) => {
    const mark = r.studentId == null ? undefined : marks.get(r.studentId);
    return mark == null || counted(r.now) < MIN_DAYS ? [] : [{ personId: r.personId, name: r.name, group: r.group, rate: rateOf(r.now)!, mark: Math.round(mark * 10) / 10 }];
  }).sort((a, b) => a.rate - b.rate || a.mark - b.mark || byName(a, b));
  const bands = BANDS.map((from, i) => {
    const to = i ? BANDS[i - 1] : 100;
    const inBand = learners.filter((l) => l.rate >= from && (i === 0 || l.rate < to));
    return { from, to, learners: inBand.length, average: average(inBand.map((l) => l.mark)) };
  });
  const high = average(learners.filter((l) => l.rate >= 90).map((l) => l.mark)), low = average(learners.filter((l) => l.rate < 90).map((l) => l.mark));
  return { learners, bands, gap: high != null && low != null ? { high, low } : null };
}

/* ── D. staff punctuality ───────────────────────────────────────────── */
export interface PunctualityRow {
  name: string | null; people: number; attended: number; late: number;
  onTime: number | null; before: number | null; avgLate: number | null; avgArrival: number | null; absent: number;
}
const onTime = (t: Tally) => (t.present + t.late ? pct(t.present, t.present + t.late) : null);
const punctual = (name: string | null, people: number, now: Tally, before: Tally): PunctualityRow => ({
  name, people, attended: now.present + now.late, late: now.late, absent: now.absent, onTime: onTime(now), before: onTime(before),
  avgLate: now.late ? Math.round(now.lateMinutes / now.late) : null, avgArrival: now.arrivalDays ? Math.round(now.arrivalSum / now.arrivalDays) : null,
});
const leastPunctual = (a: PunctualityRow, b: PunctualityRow) => (a.onTime ?? 101) - (b.onTime ?? 101) || b.late - a.late || (a.name ?? '').localeCompare(b.name ?? '');
export function staffPunctuality(rows: PersonTally[]): { departments: PunctualityRow[]; people: Array<PunctualityRow & { personId: number; group: string | null }> } {
  const active = rows.filter((r) => counted(r.now));
  return {
    departments: grouped(active).map(([name, rs]) => punctual(name, rs.length, addTallies(rs.map((r) => r.now)), addTallies(rs.map((r) => r.before)))).sort(leastPunctual),
    people: active.map((r) => ({ ...punctual(r.name, 1, r.now, r.before), personId: r.personId, group: r.group })).sort(leastPunctual),
  };
}

/* ── E. lost learning time ──────────────────────────────────────────── */
export interface LostRow { name: string | null; learners: number; absent: number; lateMinutes: number; hours: number | null; hoursEach: number | null }
/** A missed day costs the whole school day; a late arrival costs its minutes. No day length known → no hours. */
export function lostTime(rows: PersonTally[], dayMinutes: number | null) {
  const hours = (t: Tally) => (dayMinutes ? Math.round((t.absent * dayMinutes + t.lateMinutes) / 6) / 10 : null);
  const line = (name: string | null, learners: number, t: Tally): LostRow => {
    const h = hours(t);
    return { name, learners, absent: t.absent, lateMinutes: t.lateMinutes, hours: h, hoursEach: h == null ? null : Math.round((h / learners) * 10) / 10 };
  };
  const active = rows.filter((r) => counted(r.now));
  const most = (a: LostRow, b: LostRow) => (b.hoursEach ?? b.absent / b.learners) - (a.hoursEach ?? a.absent / a.learners) || b.lateMinutes - a.lateMinutes || (a.name ?? '').localeCompare(b.name ?? '');
  return {
    total: active.length ? line(null, active.length, addTallies(active.map((r) => r.now))) : null,
    classes: grouped(active).map(([name, rs]) => line(name, rs.length, addTallies(rs.map((r) => r.now)))).sort(most),
    learners: active.filter((r) => r.now.absent || r.now.lateMinutes).map((r) => ({ ...line(r.name, 1, r.now), personId: r.personId, group: r.group })).sort(most),
  };
}

/* ── F. certificates ────────────────────────────────────────────────── */
export type Award = 'perfect' | 'full' | 'improved';
export interface AwardRow { personId: number; name: string; group: string | null; award: Award; days: number; rate: number; before: number | null }
export const MIN_GAIN = 5, MAX_IMPROVED = 10;
/**
 * perfect   never absent, never late        full   never absent, sometimes late
 * improved  the 10 biggest gains of 5+ points over the previous period
 * One award each, and only with a verdict on at least half of the days school ran (never fewer than 10).
 */
export function certificates(rows: PersonTally[], schoolDays: number): AwardRow[] {
  const need = Math.max(MIN_DAYS, Math.ceil(schoolDays / 2));
  const ok = rows.filter((r) => counted(r.now) >= need).map((r) => ({
    row: r, rate: rateOf(r.now)!, before: counted(r.before) >= MIN_DAYS ? rateOf(r.before) : null,
  }));
  const make = (x: (typeof ok)[number], award: Award): AwardRow => ({
    personId: x.row.personId, name: x.row.name, group: x.row.group, award, days: counted(x.row.now), rate: x.rate, before: x.before,
  });
  const always = ok.filter((x) => !x.row.now.absent);
  return [
    ...always.filter((x) => !x.row.now.late).map((x) => make(x, 'perfect')).sort(byName),
    ...always.filter((x) => x.row.now.late).map((x) => make(x, 'full')).sort(byName),
    ...ok.filter((x) => x.row.now.absent && x.before != null && x.rate - x.before >= MIN_GAIN)
      .sort((a, b) => (b.rate - b.before!) - (a.rate - a.before!) || byName(a.row, b.row)).slice(0, MAX_IMPROVED).map((x) => make(x, 'improved')),
  ];
}

/* ── G. weekly class summary ────────────────────────────────────────── */
export interface WeekClass {
  name: string | null; learners: number; rate: number | null; before: number | null;
  absences: number; lates: number; perfect: number;
  /** absent (or late) on 2 or more days of the week */
  absentOften: Array<{ personId: number; name: string; n: number }>; lateOften: Array<{ personId: number; name: string; n: number }>;
}
export function weeklySummary(rows: PersonTally[]): WeekClass[] {
  const often = (rs: PersonTally[], k: 'absent' | 'late') =>
    rs.filter((r) => r.now[k] >= 2).map((r) => ({ personId: r.personId, name: r.name, n: r.now[k] })).sort((a, b) => b.n - a.n || byName(a, b));
  return grouped(rows.filter((r) => counted(r.now))).map(([name, rs]) => {
    const now = addTallies(rs.map((r) => r.now));
    return {
      name, learners: rs.length, rate: rateOf(now), before: rateOf(addTallies(rs.map((r) => r.before))), absences: now.absent, lates: now.late,
      perfect: rs.filter((r) => !r.now.absent && !r.now.late).length, absentOften: often(rs, 'absent'), lateOften: often(rs, 'late'),
    };
  });
}

/* ── H. sudden changes ──────────────────────────────────────────────── */
export const RECENT_DAYS = 5, USUAL_DAYS = 20;
const JUMP = 40, CLASS_DROP = 10, CLASS_SIZE = 10;
export interface ChangeRow { personId: number; name: string; group: string | null; what: 'absent' | 'late'; recent: number; recentDays: number; usual: number }
export interface ClassDrop { name: string; now: number; before: number }
/**
 * now = the last 5 school days, before = the 20 before them.
 * A person: 3+ absences (or lates) now, at least 40 points above their own usual share of days.
 * A class of 10+: attendance at least 10 points below its own usual rate.
 */
export function suddenChanges(rows: PersonTally[]): { people: ChangeRow[]; classes: ClassDrop[] } {
  const people = rows.flatMap((r) => {
    const n = counted(r.now), b = counted(r.before);
    if (n < 3 || b < MIN_DAYS) return [];
    const what = (['absent', 'late'] as const).find((k) => r.now[k] >= 3 && (r.now[k] / n - r.before[k] / b) * 100 >= JUMP);
    return what ? [{ personId: r.personId, name: r.name, group: r.group, what, recent: r.now[what], recentDays: n, usual: pct(r.before[what], b) }] : [];
  }).sort((a, b) => a.what.localeCompare(b.what) || b.recent / b.recentDays - a.recent / a.recentDays || a.usual - b.usual || byName(a, b));
  const classes = grouped(rows.filter((r) => counted(r.now) && counted(r.before) >= MIN_DAYS)).flatMap(([name, rs]) => {
    const now = rateOf(addTallies(rs.map((r) => r.now)))!, before = rateOf(addTallies(rs.map((r) => r.before)))!;
    return name && rs.length >= CLASS_SIZE && before - now >= CLASS_DROP ? [{ name, now, before }] : [];
  }).sort((a, b) => (b.before - b.now) - (a.before - a.now));
  return { people, classes };
}
