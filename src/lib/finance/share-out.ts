/**
 * Shares one payment over a learner's unpaid fee items.
 * The payment's own term comes first, then the oldest item. What is left over
 * stays on the learner's account as credit; no item is ever paid past its amount.
 */
export interface UnpaidItem { id: number; termId: number | null; owed: number }

export function shareOut(items: UnpaidItem[], amount: number, termId?: number | null) {
  const cents = (v: number) => Math.round(v * 100);
  const first = (i: UnpaidItem) => (termId && i.termId === termId ? 0 : 1);
  let left = cents(amount);
  const out: { student_fee_item_id: number; amount: number }[] = [];
  for (const i of [...items].sort((a, b) => first(a) - first(b) || a.id - b.id)) {
    const part = Math.min(left, Math.max(0, cents(i.owed)));
    if (part <= 0) continue;
    out.push({ student_fee_item_id: i.id, amount: part / 100 });
    left -= part;
  }
  return out;
}
