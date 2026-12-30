/**
 * Machine rules: pure functions (no database), so every reason a machine may or may not work is unit-tested.
 *
 *   active   its scans count
 *   pending  linked to a school, but its plan covers fewer machines and the fee is not paid
 *   blocked  with the reason
 *
 * A blocked or pending machine still connects and its uploads are kept, but nothing is counted from them.
 */
import { GRACE_DAYS, addDays, type SchoolState } from '@/lib/subscriptions/rules';

/** A claim is proved by a scan on the machine within this time. */
export const CLAIM_MINUTES = 10;
/** More records than this in one upload is the machine emptying its memory, not somebody scanning now. */
export const MAX_PROOF_RECORDS = 5;
export const MAX_CLAIMS_PER_HOUR = 10;
export const OPEN_ENDED = '9999-12-31';

export type Reason = 'retired' | 'released' | 'suspended' | 'wrong_key' | 'unlinked' | 'expired' | 'fee' | 'allowed';
export interface MachineState { state: 'active' | 'pending' | 'blocked'; reason: Reason | null }

export interface Machine {
  sn: string; status: string | null; deleted: boolean; schoolId: number | null;
  /** Xhenvolt allowed it until this day whatever the subscription says. */
  allowedUntil: string | null; feePaidUntil: string | null;
}

/** What the platform decided about the machine itself. Holds whether or not the subscription rule is switched on. */
export function platformStop(m: Pick<Machine, 'status' | 'deleted'>): Reason | null {
  const s = String(m.status ?? '').toLowerCase();
  return s === 'retired' ? 'retired' : s === 'suspended' ? 'suspended' : s === 'released' ? 'released' : null;
}

export const feeCovers = (feePaidUntil: string | null, day: string): boolean => !!feePaidUntil && (feePaidUntil === OPEN_ENDED || addDays(feePaidUntil, GRACE_DAYS) >= day);

/** Serial numbers a plan covers: machines with a paid fee use no place; the rest fill the places, longest-linked first. */
export function covered(machines: Machine[], limit: number | null | undefined, day: string): Set<string> {
  let places = limit ? Number(limit) : Infinity;
  const out = new Set<string>();
  for (const m of machines) {
    if (m.deleted || platformStop(m)) continue;
    if (feeCovers(m.feePaidUntil, day) || places-- > 0) out.add(m.sn);
  }
  return out;
}

export function machineState(m: Machine, school: SchoolState | null, isCovered: boolean, day: string): MachineState {
  const stop = platformStop(m);
  if (stop) return { state: 'blocked', reason: stop };
  if (m.schoolId == null) return { state: 'blocked', reason: 'unlinked' };
  if (m.allowedUntil && m.allowedUntil >= day) return { state: 'active', reason: 'allowed' };
  if (!school || school.state === 'expired') return { state: 'blocked', reason: 'expired' };
  return isCovered ? { state: 'active', reason: null } : { state: 'pending', reason: 'fee' };
}

/** The last day a machine fee paid now covers: the current subscription's end. null: renew (or choose a plan) first. */
export const feeEnd = (s: SchoolState): string | null => (s.state !== 'active' || s.trial ? null : s.endDate ?? OPEN_ENDED);

/** Serial number as printed on the machine; null when it cannot be one. */
export function cleanSerial(raw: unknown): string | null {
  const s = String(raw ?? '').replace(/\s/g, '').toUpperCase();
  return /^[A-Z0-9][A-Z0-9-]{4,63}$/.test(s) ? s : null;
}

export type ClaimAnswer = 'yours' | 'contact_support' | 'scan';
/** Who may claim a serial number. Never says who owns it. */
export function claimAnswer(m: Pick<Machine, 'status' | 'deleted' | 'schoolId'> | null, schoolId: number): ClaimAnswer {
  if (!m) return 'scan';
  const stop = platformStop(m);
  if (stop === 'released') return 'scan';
  if (stop) return 'contact_support';
  return m.schoolId == null ? 'scan' : m.schoolId === schoolId ? 'yours' : 'contact_support';
}

/**
 * The machine's own secret address. Until the machine has used it once, its ordinary address keeps working, so making
 * one stops nothing. From then on only the secret address counts.
 */
export function keyAccepted(m: { keyHash: string | null; keyUsed: boolean }, givenHash: string | null): boolean {
  if (!m.keyHash) return true;
  return givenHash ? givenHash === m.keyHash : !m.keyUsed;
}
/** Where a machine with its own secret address connects; /iclock/... follows it. Routed in next.config.js. */
export const MACHINE_PATH = (key: string): string => `/m/${key}`;
