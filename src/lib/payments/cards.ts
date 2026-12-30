/**
 * Card payments are off until a super admin switches them on, because MarzPay must enable them on the account first.
 * The payer types the card on MarzPay's own page (`payUrl`); no card detail ever reaches DRAIS.
 */
import type { NextRequest } from 'next/server';
import { getSetting } from '@/lib/control/platform-settings';
import { marzConfigured } from './marzpay';

export const CARD_SWITCH = 'card_payments';
export const cardsOn = async (): Promise<boolean> => marzConfigured() && (await getSetting(CARD_SWITCH)) === 'on';

/**
 * Where MarzPay sends the payer's browser back to; the payment's reference is added to it. It must be the address the
 * payer is signed in on, so the request decides it. Arriving there proves nothing: that page asks MarzPay.
 */
export const cardReturnBase = (req: NextRequest): string => {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0] ?? req.nextUrl.protocol.replace(':', '');
  return `${proto}://${host}/admin/payments/`;
};

/** What a page sent about how it wants to pay. */
export const payWith = (req: NextRequest, body: any): { card: string | null } => ({ card: body?.method === 'card' ? cardReturnBase(req) : null });
