/**
 * Attendance predictions — PURE calculations (no database, no clock).
 * Every result is an ESTIMATE from a person's own past days: simple counting, recent days and the same
 * weekday weighing more. Reasons are codes, so the page can show them in English or Arabic.
 */
import { daysBetween } from './holiday';
import { weekdayOf } from './timeline';

/* ── settings a school admin can change ─────────────────────────────── */
export interface PredictionSettings {
  lookbackWeeks: number; // school weeks of history used
  minDays: number;       // recorded school days needed before estimating anything about a person
  minChance: number;     // % chance from which a person is listed
  atRiskRate: number;    // attendance % below which a person is at risk
  trendChange: number;   // points of change that count as improving or getting worse
  earlyMinutes: number;  // minutes before the deadline that count as early
}
export const DEFAULTS: PredictionSettings = { lookbackWeeks: 8, minDays: 20, minChance: 30, atRiskRate: 80, trendChange: 10, earlyMinutes: 15 };
export const LIMITS: Record<keyof PredictionSettings, [number, number]> = {
  lookbackWeeks: [4, 20], minDays: [10, 60], minChance: [10, 90], atRiskRate: [40, 95], trendChange: [5, 40], earlyMinutes: [5, 90],
};
export function cleanSettings(raw: unknown): PredictionSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, out = { ...DEFAULTS };
  for (const k of Object.keys(LIMITS) as Array<keyof PredictionSettings>) {
    const v = src[k] == null || src[k] === '' ? NaN : Number(src[k]);
    if (Number.isFinite(v)) out[k] = Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], Math.round(v)));
  }
  out.minDays = Math.min(out.minDays, out.lookbackWeeks * 5); // the history must be able to hold it
  return out;
}

/* ── one person, one day ────────────────────────────────────────────── */
/** A school day with a verdict. Weekends, holidays, breaks and days before joining are never passed in. */
export interface PastDay { date: string; outcome: 'present' | 'late' | 'absent'; /** minutes before the arrival deadline; null when either is unknown */ earlyBy: number | null }
export type Confidence = 'high' | 'medium' | 'low';
export type ReasonCode = 'weekday' | 'recent' | 'streak' | 'trendUp' | 'trendDown' | 'lowRate';
export interface Reason { code: ReasonCode; a: number; b?: number }
export interface Estimate { chance: number; confidence: Confidence; reasons: Reason[] }
export interface Forecast { days: number; enough: boolean; absent?: Estimate; late?: Estimate; early?: Estimate; improving?: Estimate; atRisk?: Estimate }

const HALF_LIFE = 10;    // a school day 10 days ago counts half as much as the latest one
const WEEKDAY_HALF_LIFE = 4; // the same weekday 4 weeks ago counts half as much as the latest one
const WEEKDAY_PRIOR = 2; // the same weekday must outweigh 2 ordinary days before it dominates
const TREND_DAYS = 20, TREND_MIN = 15;

function chance(days: PastDay[], weekday: number, hit: (d: PastDay) => boolean): number {
  let w = 0, s = 0, n = 0, h = 0, week = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    const k = 0.5 ** ((days.length - 1 - i) / HALF_LIFE), yes = hit(days[i]);
    w += k; if (yes) s += k;
    if (weekdayOf(days[i].date) === weekday) { const q = 0.5 ** (week++ / WEEKDAY_HALF_LIFE); n += q; if (yes) h += q; }
  }
  return w ? Math.round(((h + WEEKDAY_PRIOR * (s / w)) / (n + WEEKDAY_PRIOR)) * 100) : 0;
}
const confidenceOf = (days: number, same: number): Confidence => (days >= 35 && same >= 6 ? 'high' : days >= 25 && same >= 4 ? 'medium' : 'low');
const attendance = (days: PastDay[]) => Math.round((days.filter((d) => d.outcome !== 'absent').length / days.length) * 1000) / 10;

/** past = that person's days in date order. Only days before `target` are used. */
export function forecast(past: PastDay[], target: string, s: PredictionSettings): Forecast {
  const before = past.filter((d) => d.date < target), days = before.slice(-s.lookbackWeeks * 5);
  if (days.length < s.minDays) return { days: days.length, enough: false };
  const wd = weekdayOf(target), same = days.filter((d) => weekdayOf(d.date) === wd), confidence = confidenceOf(days.length, same.length);
  const make = (src: PastDay[], hit: (d: PastDay) => boolean): Estimate => {
    const day = src.filter((d) => weekdayOf(d.date) === wd).slice(-5), last = src.slice(-10), dayHits = day.filter(hit).length;
    return {
      chance: chance(src, wd, hit), confidence,
      reasons: [...(day.length >= 3 && dayHits ? [{ code: 'weekday', a: dayHits, b: day.length } as Reason] : []), { code: 'recent', a: last.filter(hit).length, b: last.length }],
    };
  };
  const absent = make(days, (d) => d.outcome === 'absent');
  let streak = 0;
  for (let i = days.length - 1; i >= 0 && days[i].outcome === 'absent'; i--) streak++;
  if (streak >= 2) absent.reasons.unshift({ code: 'streak', a: streak });

  const timed = days.filter((d) => d.earlyBy != null);
  const out: Forecast = {
    days: days.length, enough: true, absent, late: make(days, (d) => d.outcome === 'late'),
    early: timed.length >= s.minDays ? make(timed, (d) => d.earlyBy! >= s.earlyMinutes) : undefined,
  };
  const recent = before.slice(-TREND_DAYS), earlier = before.slice(-2 * TREND_DAYS, -TREND_DAYS), risks: Reason[] = [], rate = attendance(days);
  if (earlier.length >= TREND_MIN) {
    const now = attendance(recent), was = attendance(earlier), change = now - was;
    if (change >= s.trendChange) out.improving = { chance: Math.round(change), confidence, reasons: [{ code: 'trendUp', a: was, b: now }] };
    if (change <= -s.trendChange) risks.push({ code: 'trendDown', a: was, b: now });
  }
  if (rate < s.atRiskRate) risks.push({ code: 'lowRate', a: rate, b: days.length });
  if (streak >= 3) risks.push({ code: 'streak', a: streak });
  // Someone clearly recovering is shown as improving, not as both.
  if (risks.length && !(out.improving && streak < 3)) out.atRisk = { chance: Math.round(100 - rate), confidence, reasons: risks };
  return out;
}

/** Who goes on which list, highest first. */
export type ListName = 'absent' | 'late' | 'early' | 'improving' | 'atRisk';
export interface Named { personId: number; name: string; group: string | null }
export type Ranked = Named & Estimate;
const RANK: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };
export function rankLists(people: Array<{ who: Named; f: Forecast }>, s: PredictionSettings): Record<ListName, Ranked[]> & { notEnough: Array<Named & { days: number }> } {
  const list = (k: ListName, min: number): Ranked[] => people.flatMap(({ who, f }) => (f[k] && f[k].chance >= min ? [{ ...who, ...f[k] }] : []))
    .sort((a, b) => b.chance - a.chance || RANK[a.confidence] - RANK[b.confidence] || a.name.localeCompare(b.name));
  return {
    absent: list('absent', s.minChance), late: list('late', s.minChance), early: list('early', Math.max(50, s.minChance)), improving: list('improving', 0), atRisk: list('atRisk', 0),
    notEnough: people.filter(({ f }) => !f.enough).map(({ who, f }) => ({ ...who, days: f.days })),
  };
}

/**
 * An honest check: repeat the estimate for the latest school days using only what was known before each one,
 * then count how many of the listed people really were absent (or late), against everybody.
 */
export interface Accuracy { days: number; listed: number; right: number; everyone: number }
export function checkAccuracy(people: PastDay[][], kind: 'absent' | 'late', s: PredictionSettings, testDays = 10): Accuracy | null {
  const dates = [...new Set(people.flatMap((p) => p.map((d) => d.date)))].sort().slice(-testDays);
  let days = 0, listed = 0, right = 0, all = 0, hits = 0;
  for (const date of dates) {
    let any = false;
    for (const past of people) {
      const i = past.findIndex((d) => d.date === date);
      const known = i < 0 ? [] : past.slice(Math.max(0, i - s.lookbackWeeks * 5), i);
      if (known.length < s.minDays) continue;
      any = true; all++;
      const yes = past[i].outcome === kind;
      if (yes) hits++;
      // The same chance forecast() gives; the rest of the forecast is not needed here.
      if (chance(known, weekdayOf(date), (d) => d.outcome === kind) >= s.minChance) { listed++; if (yes) right++; }
    }
    if (any) days++;
  }
  // Fewer days or names than this would only show luck.
  return days >= 5 && listed >= 20 ? { days, listed, right: Math.round((right / listed) * 100), everyone: Math.round((hits / all) * 100) } : null;
}

/* ── opening day ────────────────────────────────────────────────────── */
/** first = the day school really opened that term; came = the first day this person attended */
export interface Opening { first: string; came: string }
export type OpeningGroup = 'dayOne' | 'late' | 'notEnough';
export interface OpeningForecast { when: OpeningGroup; onTime: number; of: number; /** usual delay in days, when ever late */ delay: number | null; confidence: Confidence }
/** Needs two earlier openings. More than half on day one → likely on day one. */
export function forecastOpening(openings: Opening[]): OpeningForecast {
  const of = openings.length, onTime = openings.filter((o) => o.came <= o.first).length;
  const delays = openings.filter((o) => o.came > o.first).map((o) => daysBetween(o.first, o.came));
  return {
    when: of < 2 ? 'notEnough' : onTime * 2 > of ? 'dayOne' : 'late', onTime, of,
    delay: delays.length ? Math.round(delays.reduce((a, b) => a + b, 0) / delays.length) : null, confidence: of >= 4 ? 'high' : of === 3 ? 'medium' : 'low',
  };
}
/**
 * One person's earlier openings. A term counts only when it is certain they belonged to the school on the first day:
 * they attended it, or were marked absent on it. Anything else (joined later, left, device down) is left out.
 */
export function openingsOf(terms: Array<{ first: string }>, days: PastDay[]): Opening[] {
  return terms.flatMap(({ first }) => {
    const onFirst = days.find((d) => d.date === first);
    if (!onFirst) return [];
    const came = days.find((d) => d.date >= first && d.outcome !== 'absent' && daysBetween(first, d.date) <= 42);
    return came ? [{ first, came: came.date }] : [];
  });
}
