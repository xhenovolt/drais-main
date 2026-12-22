/**
 * When will school most likely reopen, if next term's dates are not in DRAIS yet? — PURE.
 *
 *   1. ministry  the Ministry of Education and Sports calendar for that year, when published (below)
 *   2. estimate  this school's own same term a year earlier, moved forward 52 weeks
 *   3. estimate  the Ministry's usual pattern: Term 1 on the first Monday of February, Term 2 sixteen
 *                weeks later, Term 3 sixteen weeks after that (true of the 2025, 2026 and 2027 calendars)
 * Always shown as "most likely", never as a confirmed date.
 */
import { addDays, daysBetween, type TermSpan } from './holiday';

/** Opening days as published. Add a line each year when the new calendar comes out (usually November). */
const MINISTRY: Record<number, string[]> = {
  2027: ['2027-02-01', '2027-05-24', '2027-09-13'],
};
export type ReopenSource = 'system' | 'ministry' | 'estimate';
export interface LikelyReopening { date: string; source: Exclude<ReopenSource, 'system'> }

function usualOpenings(year: number): string[] {
  const feb1 = new Date(Date.UTC(year, 1, 1)).getUTCDay(); // 0 = Sunday
  const term1 = addDays(`${year}-02-01`, (8 - feb1) % 7);
  return [term1, addDays(term1, 112), addDays(term1, 224)];
}

export function likelyReopening(lastTermEnd: string, terms: TermSpan[], uganda: boolean): LikelyReopening | null {
  const from = addDays(lastTermEnd, 7); // no break is shorter than a week
  const y = Number(from.slice(0, 4));
  const own = terms.map((t) => addDays(t.start, 364)).filter((d) => d >= from && daysBetween(lastTermEnd, d) <= 100).sort()[0];
  if (!uganda) return own ? { date: own, source: 'estimate' } : null;
  const next = [y, y + 1].flatMap((yr) => (MINISTRY[yr] ?? usualOpenings(yr)).map((date) => ({ date, official: yr in MINISTRY })))
    .find((c) => c.date >= from)!;
  if (next.official) return { date: next.date, source: 'ministry' };
  return { date: own && Math.abs(daysBetween(own, next.date)) <= 21 ? own : next.date, source: 'estimate' };
}
