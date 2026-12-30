/**
 * Online payment rules: pure functions (no database, no network), so every decision is unit-tested.
 *
 *   initiated -> pending -> successful | failed | expired | review
 *
 * `expired` only means "not approved in time": the money may still arrive, so it can become successful later.
 * `successful` is the end: nothing moves a payment out of it.
 */
export const PAYMENT_STATUSES = ['initiated', 'pending', 'successful', 'failed', 'expired', 'review'] as const;
export type PaymentStatus = typeof PAYMENT_STATUSES[number];

const NEXT: Record<PaymentStatus, PaymentStatus[]> = {
  initiated: ['pending', 'successful', 'failed', 'expired', 'review'],
  pending: ['successful', 'failed', 'expired', 'review'],
  expired: ['successful', 'failed', 'review'],
  // Reached only after a fresh answer from MarzPay that contradicts the earlier one.
  failed: ['successful', 'review'],
  review: ['successful', 'failed'],
  successful: [],
};
export const canMove = (from: PaymentStatus, to: PaymentStatus): boolean => NEXT[from]?.includes(to) ?? false;

/** Still worth asking MarzPay about without anyone's request. */
export const isOpen = (s: PaymentStatus): boolean => s === 'initiated' || s === 'pending' || s === 'expired';

/** A second prompt for the same thing is refused for this long; the first one has lapsed on the phone by then. */
export const PROMPT_HOLD_MINUTES = 5;
/** No answer after this long: shown as "not approved in time". */
export const EXPIRE_AFTER_MINUTES = 30;
/** What a card payment's `network` says; it has no phone number. */
export const CARD = 'card';
/** An unfinished card page is offered again, rather than a second one, while it is this fresh. */
export const CARD_PAGE_MINUTES = EXPIRE_AFTER_MINUTES;

/** After this MarzPay is no longer asked automatically. The superadmin can still recheck. */
export const STOP_CHECKING_HOURS = 72;

/** MarzPay allows one status check per payment every 10 seconds; a page asks us more often than that. */
export const MIN_SECONDS_BETWEEN_CHECKS = 10;

/** Minutes until the next automatic check, given the payment's age. Null: stop checking. */
export function nextCheckMinutes(ageMinutes: number): number | null {
  if (ageMinutes >= STOP_CHECKING_HOURS * 60) return null;
  if (ageMinutes < 10) return 1;
  if (ageMinutes < 60) return 5;
  if (ageMinutes < 24 * 60) return 30;
  return 180;
}

export type MobileNetwork = 'mtn' | 'airtel';
/** The mobile money network of a normalised +256 number, by its prefix. Null: neither MTN nor Airtel. */
export function ugNetwork(phone: string | null | undefined): MobileNetwork | null {
  const p = /^\+256(\d{2})\d{7}$/.exec(String(phone ?? ''))?.[1];
  if (!p) return null;
  if (['76', '77', '78', '79', '31', '39'].includes(p)) return 'mtn';
  if (['70', '74', '75'].includes(p)) return 'airtel';
  return null;
}

/**
 * What a reply to "start a collection" means. Only a clear refusal (4xx) proves that no prompt was sent. After a
 * timeout, a server error or a reply without an id, the prompt may be on the phone, so the payment stays open.
 */
export function startOutcome(r: { ok: boolean; status: number; bodyStatus?: string | null; errorCode?: string | null; uuid?: string | null }): 'started' | 'refused' | 'unknown' {
  // MarzPay already has a payment with this reference, so an earlier try did get through.
  if (r.errorCode === 'DUPLICATE_REFERENCE') return 'unknown';
  if (r.ok && String(r.bodyStatus ?? '').toLowerCase() === 'error') return 'refused';
  if (r.ok) return r.uuid ? 'started' : 'unknown';
  if (r.status >= 400 && r.status < 500 && r.status !== 408) return 'refused';
  return 'unknown';
}

export const receiptNumber = (id: number): string => `DR-${String(id).padStart(6, '0')}`;

export const isReference = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);
