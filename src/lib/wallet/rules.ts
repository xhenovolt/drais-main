/**
 * Rules for taking money out of the MarzPay account: pure functions, so every decision is unit-tested.
 *
 * What an operator may withdraw is the LOWEST of: their most per withdrawal, their share of the balance, what is left
 * of their day and month, MarzPay's own maximum, and the money that is really free.
 */
export const MIN_WITHDRAWAL_UGX = 500;
export const MAX_WITHDRAWAL_UGX = 10_000_000;
export const MIN_BANK_UGX = 2_500;

/** MarzPay's published fee for a bank transfer (wallet.wearemarz.com, Public Pricing). It has no way to ask beforehand. */
export const bankFeeUgx = (amount: number): number => (amount <= 250_000 ? 5_000 : amount <= 1_000_000 ? 7_500 : amount <= 5_000_000 ? 10_000 : 15_000);
/** The published phone fee. Only a stand-in until a number is chosen and MarzPay can be asked for the exact one. */
export const phoneFeeUgx = (amount: number): number => (amount <= 50_000 ? 1_000 : amount <= 300_000 ? 1_500 : amount <= 750_000 ? 2_800 : 5_000);

/** Account number without spaces or dashes; null when it cannot be one. */
export function cleanAccountNumber(raw: string): string | null {
  const n = raw.replace(/[\s-]/g, '').toUpperCase();
  return /^[0-9A-Z]{6,30}$/.test(n) && /\d{4}/.test(n) ? n : null;
}

/** Is this the same account owner? Banks change capitals, punctuation and name order, never the names themselves. */
export function sameOwner(a: string, b: string): boolean {
  const names = (s: string) => s.normalize('NFKD').toUpperCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean).sort().join(' ');
  return names(a) !== '' && names(a) === names(b);
}

export const WITHDRAWAL_STATUSES = ['rejected', 'initiated', 'pending', 'completed', 'failed', 'review'] as const;
export type WithdrawalStatus = typeof WITHDRAWAL_STATUSES[number];

const NEXT: Record<WithdrawalStatus, WithdrawalStatus[]> = {
  rejected: [],
  initiated: ['pending', 'completed', 'failed', 'review'],
  pending: ['completed', 'failed', 'review'],
  completed: [],
  // Only after a fresh answer from MarzPay that contradicts the earlier one.
  failed: ['completed', 'review'],
  review: ['completed', 'failed'],
};
export const canMoveWithdrawal = (from: WithdrawalStatus, to: WithdrawalStatus): boolean => NEXT[from]?.includes(to) ?? false;

/** Money that left, may still leave, or may have left: it uses up the day's and month's limit. */
export const countsTowardLimits = (s: WithdrawalStatus): boolean => s !== 'rejected' && s !== 'failed';
/** Money that may not have left the balance yet: nobody else may spend it. */
export const isReserved = (s: WithdrawalStatus): boolean => s === 'initiated' || s === 'pending' || s === 'review';

export interface Limits { maxUgx: number; maxPercent: number; dailyUgx: number; monthlyUgx: number }

export function validateLimits(l: Limits): string | null {
  const whole = (n: number) => Number.isInteger(n) && n >= MIN_WITHDRAWAL_UGX;
  if (!whole(l.maxUgx) || l.maxUgx > MAX_WITHDRAWAL_UGX) return `The most per withdrawal must be between UGX ${fmt(MIN_WITHDRAWAL_UGX)} and UGX ${fmt(MAX_WITHDRAWAL_UGX)}`;
  if (!(l.maxPercent > 0 && l.maxPercent <= 100)) return 'The share of the balance must be more than 0% and at most 100%';
  if (!whole(l.dailyUgx)) return `The daily limit must be at least UGX ${fmt(MIN_WITHDRAWAL_UGX)}`;
  if (!whole(l.monthlyUgx) || l.monthlyUgx < l.dailyUgx) return 'The monthly limit cannot be lower than the daily limit';
  return null;
}

export type LimitedBy = 'none_set' | 'per_withdrawal' | 'percent' | 'daily' | 'monthly' | 'marzpay' | 'balance';
export interface LimitInput {
  availableUgx: number; reservedUgx: number;
  /** null: no limits have been set for this person. */
  limits: Limits | null;
  /** A super admin without limits is held back only by the balance. Anyone else without limits cannot withdraw. */
  unlimitedWithoutLimits: boolean;
  usedTodayUgx: number; usedMonthUgx: number;
}
export interface EffectiveLimit { maxUgx: number; by: LimitedBy; freeUgx: number }

/** The most this person can withdraw right now, before MarzPay's fee, and which rule decides it. */
export function effectiveLimit(i: LimitInput): EffectiveLimit {
  const free = Math.max(0, Math.floor(i.availableUgx - i.reservedUgx));
  if (!i.limits && !i.unlimitedWithoutLimits) return { maxUgx: 0, by: 'none_set', freeUgx: free };
  const caps: Array<[number, LimitedBy]> = i.limits ? [
    [i.limits.maxUgx, 'per_withdrawal'],
    [Math.floor((free * i.limits.maxPercent) / 100), 'percent'],
    [i.limits.dailyUgx - i.usedTodayUgx, 'daily'],
    [i.limits.monthlyUgx - i.usedMonthUgx, 'monthly'],
  ] : [];
  caps.push([MAX_WITHDRAWAL_UGX, 'marzpay'], [free, 'balance']);
  const [max, by] = caps.reduce((low, c) => (c[0] < low[0] ? c : low));
  return { maxUgx: max >= MIN_WITHDRAWAL_UGX ? max : 0, by, freeUgx: free };
}

const fmt = (n: number) => n.toLocaleString('en-US');

const WHY: Record<LimitedBy, string> = {
  none_set: 'No withdrawal limits have been set for you, so you cannot withdraw. Ask a super admin.',
  per_withdrawal: 'your limit per withdrawal',
  percent: 'your share of the current balance',
  daily: 'what is left of your daily limit',
  monthly: 'what is left of your monthly limit',
  marzpay: "MarzPay's maximum",
  balance: 'the money available',
};
export const limitReason = (by: LimitedBy): string => WHY[by];

/** Null when allowed, otherwise the reason in plain words. The fee must fit in the free balance as well. */
export function refuseWithdrawal(amount: number, chargeUgx: number, e: EffectiveLimit): string | null {
  if (!Number.isInteger(amount) || amount < MIN_WITHDRAWAL_UGX) return `The least you can withdraw is UGX ${fmt(MIN_WITHDRAWAL_UGX)}`;
  if (e.by === 'none_set') return WHY.none_set;
  if (amount > e.maxUgx) return `You can withdraw at most UGX ${fmt(e.maxUgx)} now (${WHY[e.by]})`;
  if (amount + chargeUgx > e.freeUgx) return `The balance does not cover UGX ${fmt(amount)} plus MarzPay's fee of UGX ${fmt(chargeUgx)}`;
  return null;
}

/** Start of today and of this month in Uganda (UTC+3 all year), as unix seconds. */
export function kampalaPeriods(nowMs: number): { dayStart: number; monthStart: number } {
  const off = 3 * 3600_000;
  const d = new Date(nowMs + off);
  const at = (day: number) => (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day) - off) / 1000;
  return { dayStart: at(d.getUTCDate()), monthStart: at(1) };
}

/** What MarzPay says about a payout, against what we asked for. */
export function judgePayout(p: { status: string | null; mode: string | null; amountRaw: number | null; currency: string | null; expectedUgx: number }):
  { kind: 'completed' | 'wait' } | { kind: 'failed' | 'review'; reason: string } {
  const s = String(p.status ?? '').toLowerCase();
  if (s === 'sandbox' || String(p.mode ?? '').toLowerCase() === 'sandbox') return { kind: 'failed', reason: 'MarzPay is in sandbox mode: no real money moved' };
  if (s === 'failed' || s === 'cancelled') return { kind: 'failed', reason: 'MarzPay did not complete it. The money stays in the balance.' };
  if (s !== 'completed') return { kind: 'wait' };
  if (p.currency !== 'UGX' || p.amountRaw !== p.expectedUgx) return { kind: 'review', reason: `MarzPay reports ${p.currency ?? '?'} ${p.amountRaw ?? '?'}, not UGX ${fmt(p.expectedUgx)}` };
  return { kind: 'completed' };
}
