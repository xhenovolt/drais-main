/**
 * What a school can pay for, and what happens when the money is confirmed.
 *
 * `fulfil` runs INSIDE the transaction that marks the payment successful, on that transaction's connection: both are
 * saved or neither is. It must only use `conn`, and must throw if it cannot deliver.
 */
import type { Connection } from 'mysql2/promise';
import { getSmsPosition } from '@/lib/sms/usage';
import { buildTopupConfirmationSms } from '@/lib/sms/topup-math';
import type { Payment } from './service';

export interface Purpose {
  label: string;
  fulfil(conn: Connection, p: Payment): Promise<void>;
  /** The confirmation text message sent to the payer. */
  receiptSms(p: Payment, schoolName: string): Promise<string>;
}

export const PURPOSES: Record<string, Purpose> = {
  sms: {
    label: 'SMS',
    async fulfil(conn, p) {
      const units = Number(p.item.units);
      if (!Number.isInteger(units) || units <= 0) throw new Error('The purchase has no SMS quantity');
      // updated_at is the date usage is counted from: adding SMS must not reset it.
      await conn.query(
        `INSERT INTO sms_allocations (school_id, quota_sms, note) VALUES (?, ?, 'Online top-up')
         ON DUPLICATE KEY UPDATE quota_sms = quota_sms + VALUES(quota_sms), updated_at = updated_at`,
        [p.schoolId, units],
      );
    },
    async receiptSms(p, school) {
      const position = await getSmsPosition(p.schoolId).catch(() => null);
      return buildTopupConfirmationSms({ school, amountUgx: p.amountUgx, units: Number(p.item.units), remaining: position?.remaining ?? null, ref: p.receiptNo });
    },
  },
  machine: {
    label: 'Machine fee',
    fulfil: async (conn, p) => (await import('@/lib/machines/service')).deliverMachineFee(conn, p),
    receiptSms: async (p, school) => (await import('@/lib/machines/service')).machineReceiptSms(p, school),
  },
  // Loaded when needed: the subscription service itself starts payments.
  subscription: {
    label: 'Subscription',
    fulfil: async (conn, p) => (await import('@/lib/subscriptions/service')).deliverSubscription(conn, p),
    receiptSms: async (p, school) => (await import('@/lib/subscriptions/service')).subscriptionReceiptSms(p, school),
  },
};
