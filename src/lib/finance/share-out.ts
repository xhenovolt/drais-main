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

export interface PastPayment { amount: number; termId: number | null }

/**
 * Money a learner paid that no fee item shows as paid, and where it would go.
 * Payments are taken oldest first and shared like a new one. When the items already
 * show more than was paid, nothing is moved: a person must look at it (`over`).
 */
export function planMatch(payments: PastPayment[], items: (UnpaidItem & { paid: number })[]) {
  const cents = (v: number) => Math.round(v * 100);
  const received = payments.reduce((n, p) => n + cents(p.amount), 0);
  const counted = items.reduce((n, i) => n + cents(i.paid), 0);
  let left = received - counted;
  const open = items.map((i) => ({ ...i }));
  const parts = new Map<number, number>();
  for (const p of payments) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, cents(p.amount)));
    left -= take;
    for (const part of shareOut(open, take / 100, p.termId)) {
      const c = cents(part.amount);
      parts.set(part.student_fee_item_id, (parts.get(part.student_fee_item_id) ?? 0) + c);
      const item = open.find((i) => i.id === part.student_fee_item_id)!;
      item.owed = (cents(item.owed) - c) / 100;
    }
  }
  const amount = [...parts.values()].reduce((n, c) => n + c, 0);
  return {
    received: received / 100,
    counted: counted / 100,
    amount: amount / 100,
    credit: Math.max(0, received - counted - amount) / 100,
    over: Math.max(0, counted - received) / 100,
    parts: [...parts].map(([student_fee_item_id, c]) => ({ student_fee_item_id, amount: c / 100 })),
  };
}
