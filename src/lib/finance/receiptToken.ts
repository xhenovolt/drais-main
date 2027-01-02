/**
 * Receipt verification token. The printed QR encodes a verify URL carrying this
 * token so anyone can confirm a receipt is genuine, while random receipt-number
 * guessing fails (the token can't be forged without the server secret).
 */
import crypto from 'node:crypto';
import { derivedSecrets, sameSecret } from '@/lib/security/server-secret';

/**
 * Before January 2027 a server without RECEIPT_VERIFY_SECRET used this value,
 * which anyone could read in the code. It makes no new tokens. Receipts already
 * in parents' hands were printed with it, so it still confirms payments older than the change.
 */
const PRINTED_BEFORE = { value: 'drais-receipt-v1', until: Date.parse('2027-01-04T00:00:00Z') };

const secrets = () => [...(process.env.RECEIPT_VERIFY_SECRET ? [process.env.RECEIPT_VERIFY_SECRET] : []), ...derivedSecrets('receipt')];
const make = (receiptNo: string, paymentId: number | string, secret: string) =>
  crypto.createHash('sha256').update(`${receiptNo}:${paymentId}:${secret}`).digest('hex').slice(0, 16);

/** null when this server has no secret: the receipt then prints without a code to check. */
export function receiptToken(receiptNo: string, paymentId: number | string): string | null {
  const [secret] = secrets();
  return secret ? make(receiptNo, paymentId, secret) : null;
}

export function verifyReceiptToken(receiptNo: string, paymentId: number | string, token: string | null | undefined, paidAt?: string | Date | null): boolean {
  if (!token) return false;
  if (secrets().some((s) => sameSecret(token, make(receiptNo, paymentId, s)))) return true;
  const paid = paidAt ? new Date(paidAt).getTime() : NaN;
  return !process.env.RECEIPT_VERIFY_SECRET && paid < PRINTED_BEFORE.until && sameSecret(token, make(receiptNo, paymentId, PRINTED_BEFORE.value));
}
