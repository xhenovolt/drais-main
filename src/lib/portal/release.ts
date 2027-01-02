/**
 * What parents may see of results, report cards and attendance, and from when. The rules only; reading and saving are
 * in release-server.ts. A school that never chose anything gets the defaults, which are how DRAIS always worked.
 */
export interface ParentAccess {
  /** false: nothing of it is shown to any parent. */
  show: { attendance: boolean; results: boolean; reports: boolean };
  /** auto: a finished report set is visible at once. manual: after someone publishes it. */
  release: 'auto' | 'manual';
  /** Results and report cards wait while the learner owes more than this. null: fees play no part. */
  feeLimit: number | null;
}
export const DEFAULT_ACCESS: ParentAccess = { show: { attendance: true, results: true, reports: true }, release: 'auto', feeLimit: null };

/** Anything unreadable falls back part by part, so one bad value never opens or closes the rest. */
export function parseAccess(raw: unknown): ParentAccess {
  let v: any = raw;
  if (typeof raw === 'string') { try { v = JSON.parse(raw); } catch { v = null; } }
  if (!v || typeof v !== 'object') return structuredClone(DEFAULT_ACCESS);
  const fee = v.feeLimit === null || v.feeLimit === undefined || v.feeLimit === '' ? NaN : Number(v.feeLimit);
  return {
    show: { attendance: v.show?.attendance !== false, results: v.show?.results !== false, reports: v.show?.reports !== false },
    release: v.release === 'manual' ? 'manual' : 'auto',
    feeLimit: Number.isFinite(fee) && fee >= 0 ? fee : null,
  };
}

export type ReleaseState = 'published' | 'hidden';
export interface ReleaseRow { state: ReleaseState; releaseAt: number | null }
export type SetStatus = 'visible' | 'waiting' | 'scheduled' | 'hidden';

/** One report set, for the whole school. */
export function setStatus(a: ParentAccess, rel: ReleaseRow | undefined, now: number): SetStatus {
  if (rel?.state === 'hidden') return 'hidden';
  if (rel?.state === 'published') return rel.releaseAt != null && rel.releaseAt > now ? 'scheduled' : 'visible';
  return a.release === 'auto' ? 'visible' : 'waiting';
}

export type LearnerRule = 'allow' | 'hold';
/** Why a parent sees nothing: the school shares none of it, holds this learner's, or waits for fees. */
export type Held = 'off' | 'held' | 'fees';

/** Results or report cards of one learner. null: open. "allow" only lifts the fee rule, never a switch that is off. */
export function heldFor(a: ParentAccess, part: 'results' | 'reports', rule: LearnerRule | undefined, balance: number | null): Held | null {
  if (!a.show[part]) return 'off';
  if (rule === 'hold') return 'held';
  if (rule === 'allow' || a.feeLimit == null) return null;
  // A balance that could not be worked out never holds a learner's results.
  return balance != null && balance > a.feeLimit ? 'fees' : null;
}
