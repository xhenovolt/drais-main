/**
 * What one learner has been charged and has paid.
 *
 * Charged: student_fee_items, after discounts and waivers.
 * Paid: finance_payments, written by every payment.
 *
 * `fee_payments` is the old table. Nothing writes to it, so a screen reading it
 * shows a debt that was already paid. Use this function instead.
 */
import { query } from '@/lib/db';

export interface FeePosition { expected: number | null; paid: number | null; balance: number | null }

export const toFeePosition = (row: { expected?: unknown; paid?: unknown } | undefined): FeePosition => {
  const num = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const expected = num(row?.expected);
  const paid = num(row?.paid);
  return { expected, paid, balance: expected != null && paid != null ? expected - paid : null };
};

/** Unknown amounts come back as null, never as zero. */
export async function learnerFeePosition(studentId: number, schoolId: number): Promise<FeePosition> {
  try {
    const rows = (await query(
      `SELECT
         (SELECT COALESCE(SUM(sfi.amount - COALESCE(sfi.discount,0) - COALESCE(sfi.waived,0)),0)
            FROM student_fee_items sfi WHERE sfi.student_id = ?) AS expected,
         (SELECT COALESCE(SUM(amount),0)
            FROM finance_payments WHERE student_id = ? AND school_id = ?) AS paid`,
      [studentId, studentId, schoolId],
    )) as any[];
    return toFeePosition(rows[0]);
  } catch (err) {
    console.error('[fees] position failed:', (err as Error)?.message);
    return toFeePosition(undefined);
  }
}
