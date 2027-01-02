/**
 * Subscription rules: pure functions (no database, Edge-safe), so every date decision is unit-tested.
 *
 *   active -> grace (7 days, everything still works) -> expired (look, download and pay; nothing can be changed)
 *
 * All dates are calendar days in Uganda, as YYYY-MM-DD. The end date is the last day that is paid for.
 */
import { isAlwaysOpen } from '@/lib/modules/access';

export const GRACE_DAYS = 7;
/** Expired this long: the Control Center flags the school. Nothing is ever deleted automatically. */
export const LONG_EXPIRED_DAYS = 180;
export const DURATIONS = { month: 1, term: 4, year: 12 } as const;
export type Duration = keyof typeof DURATIONS;
export const isDuration = (d: unknown): d is Duration => typeof d === 'string' && Object.hasOwn(DURATIONS, d);

const DAY_MS = 86_400_000;
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** A date column (Date or text) as YYYY-MM-DD; null when empty or unreadable. */
export function dayOf(v: unknown): string | null {
  if (v == null || v === '') return null;
  const s = v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString()) : String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(ms(s.slice(0, 10))) ? s.slice(0, 10) : null;
}
export const today = (nowMs = Date.now()): string => iso(nowMs + 3 * 3_600_000);
export const addDays = (day: string, n: number): string => iso(ms(day) + n * DAY_MS);
export const daysBetween = (from: string, to: string): number => Math.round((ms(to) - ms(from)) / DAY_MS);
/** Calendar months later; 31 January plus one month is the last day of February. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(d, last)));
}

export interface SubscriptionRow { subscription_status?: string | null; subscription_end_date?: unknown; trial_end_date?: unknown }
export interface SchoolState {
  state: 'active' | 'grace' | 'expired';
  trial: boolean;
  /** null: no end date is known. When active, that means it never ends. */
  endDate: string | null;
  /** Days until the end date (0 on the last day, negative afterwards). */
  daysLeft: number | null;
  /** In grace: days left before the school is stopped, counting today. */
  graceDaysLeft: number | null;
}

export function schoolState(row: SubscriptionRow, day: string): SchoolState {
  const status = String(row.subscription_status ?? '').toLowerCase();
  const paid = dayOf(row.subscription_end_date);
  const trialEnd = dayOf(row.trial_end_date);
  const later = [paid, trialEnd].filter((x): x is string => !!x).sort().pop() ?? null;
  const trial = status === 'trial';
  // "Extend" on a trial moves the subscription date, so the later one counts.
  const endDate = trial || status === 'expired' ? later : paid;
  const daysLeft = endDate ? daysBetween(day, endDate) : null;
  const off = (): SchoolState => ({ state: 'expired', trial, endDate, daysLeft, graceDaysLeft: null });
  if (!['active', 'trial', 'expired'].includes(status)) return off();
  // 'expired' is written by hand or once the grace period is over; before that the dates decide.
  if (status === 'expired' && (daysLeft == null || daysLeft >= 0)) return off();
  if (daysLeft == null || daysLeft >= 0) return { state: 'active', trial, endDate, daysLeft, graceDaysLeft: null };
  if (-daysLeft > GRACE_DAYS) return off();
  return { state: 'grace', trial, endDate, daysLeft, graceDaysLeft: GRACE_DAYS + daysLeft + 1 };
}

/**
 * The time a payment buys. Paying early or in the grace period adds on to the end date; it never resets or loses days.
 * After expiry the new time starts today. null: the subscription has no end date, so there is nothing to buy.
 */
export function renewal(s: SchoolState, months: number, day: string): { startDate: string; endDate: string } | null {
  if (s.state === 'expired') return { startDate: day, endDate: addMonths(day, months) };
  if (!s.endDate) return null;
  return { startDate: addDays(s.endDate, 1), endDate: addMonths(s.endDate, months) };
}

/** Another plan starts with the new time, but a trial, a school without a plan and a lapsed one change at once. */
export const planStartsNow = (s: SchoolState, currentPlan: string | null, startDate: string, day: string): boolean =>
  s.trial || !currentPlan || startDate <= day;

export type NoticeStage = 'in_14' | 'in_7' | 'in_3' | 'in_1' | 'ended' | 'expired' | 'long_expired';
/**
 * The one notice that is due. A missed day sends only the latest one. Notices about the past are sent within a few days
 * of the event or not at all, so schools that lapsed long ago do not suddenly get messages.
 */
export function noticeStage(s: SchoolState): NoticeStage | null {
  if (s.daysLeft == null) return null;
  const d = s.daysLeft;
  if (s.state === 'active') return d <= 1 ? 'in_1' : d <= 3 ? 'in_3' : d <= 7 ? 'in_7' : d <= 14 ? 'in_14' : null;
  if (s.state === 'grace') return -d <= 3 ? 'ended' : null;
  const since = -d;
  if (since > GRACE_DAYS && since <= GRACE_DAYS + 3) return 'expired';
  return since >= LONG_EXPIRED_DAYS && since < LONG_EXPIRED_DAYS + 3 ? 'long_expired' : null;
}

/** Changes an expired school can still make: paying, its own notices, and requests that only look or download. */
const STILL_ALLOWED = [
  /^\/api\/(subscription|payments|notifications)(\/|$)/,
  /^\/api\/(finance\/fee-rules|promotions|issuance\/batches\/[^/]+)\/preview$/,
  /^\/api\/(passouts|visitation)\/verify$/,
  /^\/api\/schools\/offline-export$/,
];
export function blockedWhileExpired(method: string, pathname: string): boolean {
  if (!pathname.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) return false;
  return !isAlwaysOpen(pathname) && !STILL_ALLOWED.some((r) => r.test(pathname));
}
export const EXPIRED_MESSAGE = "Your school's subscription has expired. You can look at and download your records, but changes are stopped until it is renewed.";

const CYCLE_MONTHS: Record<string, number> = { monthly: 1, termly: 4, annual: 12 };
/**
 * What a school's subscription brings in each month: its latest invoice shared over the months that invoice covers, or the
 * plan's price when there is no invoice for a period. null: no price is known, or it is paid once and does not repeat.
 */
export function perMonth(r: { billed?: unknown; billed_from?: unknown; billed_to?: unknown; price?: unknown; billing_cycle?: unknown }): number | null {
  const from = dayOf(r.billed_from); const to = dayOf(r.billed_to); const billed = Number(r.billed);
  if (from && to && to > from && billed > 0) {
    const days = daysBetween(from, to);
    return Math.round(days < 25 ? (billed * 365) / 12 / days : billed / Math.round(days / 30.44));
  }
  const months = CYCLE_MONTHS[String(r.billing_cycle)]; const price = Number(r.price);
  return months && price > 0 ? Math.round(price / months) : null;
}

export interface SchoolBilling { periods: Array<[string, string]>; paid: number; owes: Array<{ id: number; amount: number; due: string | null }> }
/** For each school: the periods it paid for in full, all it has paid, and what is open on its invoices. Free invoices are no paid period. */
export function billingBySchool(invoices: Array<{ id: unknown; school_id: unknown; period_start?: unknown; period_end?: unknown; amount: unknown; due_date?: unknown; paid_at?: unknown; paid: unknown }>): Map<number, SchoolBilling> {
  const out = new Map<number, SchoolBilling>();
  for (const i of invoices) {
    const school = Number(i.school_id); const b = out.get(school) ?? { periods: [], paid: 0, owes: [] }; out.set(school, b);
    const amount = Number(i.amount); const paid = Number(i.paid); const from = dayOf(i.period_start); const to = dayOf(i.period_end);
    const done = amount > 0 && (!!i.paid_at || paid >= amount);
    b.paid += paid;
    if (done && from && to && to >= from) b.periods.push([from, to]);
    if (!done && amount > paid) b.owes.push({ id: Number(i.id), amount: Math.round((amount - paid) * 100) / 100, due: dayOf(i.due_date) });
  }
  return out;
}
