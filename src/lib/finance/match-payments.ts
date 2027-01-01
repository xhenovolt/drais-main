/**
 * Matching old payments to fee items.
 *
 * Before 2.54.23 a payment made without naming its fees was saved (finance_payments,
 * student_ledger, receipt) but student_fee_items.paid did not move, so screens that
 * read the items show a debt that was already paid. This raises `paid` by exactly the
 * missing amount. It never touches a payment, a receipt or the ledger, and every match
 * is written to finance_actions so it can be undone.
 */
import { randomUUID } from 'crypto';
import { query, withTransaction } from '@/lib/db';
import { planMatch } from './share-out';

const MATCHED = 'match_old_payments';
const UNDONE = 'match_old_payments_undone';
/** Learners handled in one request, so it ends well inside the hosting time limit. */
export const MATCH_CHUNK = 50;

/**
 * Moves what a fee item shows as paid, and its status with it.
 * `balance` is worked out by the database from `paid`, so it is never written.
 */
export async function addToItemPaid(conn: any, studentId: number, itemId: number, amount: number, paidToday = false): Promise<void> {
  await conn.execute(
    `UPDATE student_fee_items
        SET status = CASE
              WHEN COALESCE(waived,0) > 0 AND COALESCE(waived,0) >= amount THEN 'waived'
              WHEN COALESCE(paid,0) + ? >= amount - COALESCE(discount,0) - COALESCE(waived,0) THEN 'paid'
              WHEN COALESCE(paid,0) + ? > 0 THEN 'partial'
              WHEN due_date IS NOT NULL AND due_date < CURDATE() THEN 'overdue'
              ELSE 'pending' END,
            paid = COALESCE(paid,0) + ?${paidToday ? ', last_payment_date = CURDATE()' : ''}
      WHERE id = ? AND student_id = ?`,
    [amount, amount, amount, itemId, studentId],
  );
}

const marks = (ids: unknown[]) => ids.map(() => '?').join(',');
const paymentSql = (where: string) =>
  `SELECT fp.student_id, fp.amount, MAX(sl.term_id) AS term_id
     FROM finance_payments fp LEFT JOIN student_ledger sl ON sl.payment_id = fp.id
    WHERE fp.school_id = ? AND ${where}
    GROUP BY fp.id, fp.student_id, fp.amount ORDER BY fp.id`;
const ITEM_COLUMNS = `sfi.id, sfi.student_id, sfi.term_id, sfi.item, COALESCE(sfi.paid,0) AS paid,
  sfi.amount - COALESCE(sfi.discount,0) - COALESCE(sfi.waived,0) - COALESCE(sfi.paid,0) AS owed`;

const term = (v: unknown) => (v == null ? null : Number(v));
const plan = (payments: any[], items: any[]) => planMatch(
  payments.map((p) => ({ amount: Number(p.amount), termId: term(p.term_id) })),
  items.map((i) => ({ id: Number(i.id), termId: term(i.term_id), owed: Number(i.owed), paid: Number(i.paid) })),
);
const byStudent = (rows: any[]) => {
  const m = new Map<number, any[]>();
  for (const r of rows) m.set(Number(r.student_id), [...(m.get(Number(r.student_id)) ?? []), r]);
  return m;
};

/** What would be matched. Changes nothing. */
export async function previewMatches(schoolId: number) {
  const learners = (await query(
    `SELECT s.id, s.admission_no, TRIM(CONCAT_WS(' ', p.first_name, p.last_name)) AS name, c.name AS class_name
       FROM students s
       JOIN people p ON p.id = s.person_id
       LEFT JOIN (SELECT student_id, SUM(amount) AS total FROM finance_payments WHERE school_id = ? GROUP BY student_id) fp ON fp.student_id = s.id
       LEFT JOIN (SELECT i.student_id, SUM(i.paid) AS total FROM student_fee_items i
                    JOIN students x ON x.id = i.student_id AND x.school_id = ? GROUP BY i.student_id) it ON it.student_id = s.id
       LEFT JOIN (SELECT student_id, MAX(id) AS id FROM enrollments WHERE status = 'active' GROUP BY student_id) le ON le.student_id = s.id
       LEFT JOIN enrollments e ON e.id = le.id
       LEFT JOIN classes c ON c.id = e.class_id
      WHERE s.school_id = ? AND s.deleted_at IS NULL AND COALESCE(fp.total,0) <> COALESCE(it.total,0)
      ORDER BY c.name, name`,
    [schoolId, schoolId, schoolId],
  )) as any[];

  const payments: any[] = [];
  const items: any[] = [];
  const ids = learners.map((l) => Number(l.id));
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const [p, f] = await Promise.all([
      query(paymentSql(`fp.student_id IN (${marks(part)})`), [schoolId, ...part]),
      query(`SELECT ${ITEM_COLUMNS}, t.name AS term_name FROM student_fee_items sfi LEFT JOIN terms t ON t.id = sfi.term_id
              WHERE sfi.student_id IN (${marks(part)})`, part),
    ]);
    payments.push(...(p as any[]));
    items.push(...(f as any[]));
  }
  const paidBy = byStudent(payments);
  const itemsBy = byStudent(items);

  const rows = learners.map((l) => {
    const own = itemsBy.get(Number(l.id)) ?? [];
    const r = plan(paidBy.get(Number(l.id)) ?? [], own);
    return {
      id: Number(l.id), name: l.name || 'Unnamed learner', admission_no: l.admission_no, class_name: l.class_name,
      ...r,
      parts: r.parts.map((x) => {
        const item = own.find((i) => Number(i.id) === x.student_fee_item_id);
        return { item: item?.item ?? 'Fee', term: item?.term_name ?? null, amount: x.amount };
      }),
    };
  });
  return {
    match: rows.filter((r) => r.amount > 0),
    /** Paid more than all their fees: nothing to match, the money is credit. */
    creditOnly: rows.filter((r) => r.amount === 0 && r.credit > 0).length,
    check: rows.filter((r) => r.over > 0).map(({ id, name, class_name, received, counted, over }) => ({ id, name, class_name, received, counted, over })),
  };
}

/**
 * Matches the learners a person approved. Each is worked out again under a lock and
 * skipped when the amount is no longer the one they were shown.
 */
export async function applyMatches(schoolId: number, userId: number, chosen: { id: number; amount: number }[], batch: string = randomUUID()) {
  let matched = 0, amount = 0, changed = 0;
  for (const c of chosen) {
    await withTransaction(async (conn: any) => {
      const [own]: any = await conn.execute(
        `SELECT id FROM students WHERE id = ? AND school_id = ? AND deleted_at IS NULL FOR UPDATE`, [c.id, schoolId]);
      if (!own.length) { changed++; return; }
      const [items]: any = await conn.execute(`SELECT ${ITEM_COLUMNS} FROM student_fee_items sfi WHERE sfi.student_id = ? FOR UPDATE`, [c.id]);
      // Locked, so a payment made a moment ago is seen. Only the terms come from a plain read.
      const [payments]: any = await conn.execute(
        `SELECT id, amount FROM finance_payments WHERE student_id = ? AND school_id = ? ORDER BY id FOR UPDATE`, [c.id, schoolId]);
      const [terms]: any = await conn.execute(
        `SELECT payment_id, term_id FROM student_ledger WHERE student_id = ? AND payment_id IS NOT NULL AND term_id IS NOT NULL`, [c.id]);
      for (const p of payments) p.term_id = terms.find((t: any) => Number(t.payment_id) === Number(p.id))?.term_id ?? null;
      const r = plan(payments, items);
      if (r.amount <= 0 || Math.round(r.amount * 100) !== Math.round(c.amount * 100)) { changed++; return; }
      for (const p of r.parts) await addToItemPaid(conn, c.id, p.student_fee_item_id, p.amount);
      await conn.execute(
        `INSERT INTO finance_actions (school_id, actor_user_id, action, entity_type, entity_id, metadata, created_at)
         VALUES (?, ?, ?, 'student', ?, ?, NOW())`,
        [schoolId, userId, MATCHED, c.id, JSON.stringify({ batch, amount: r.amount, parts: r.parts })],
      );
      matched++; amount += r.amount;
    });
  }
  return { batch, matched, amount, changed };
}

const meta = (v: unknown) => { try { return typeof v === 'string' ? JSON.parse(v) : (v as any) ?? {}; } catch { return {}; } };

async function history(schoolId: number) {
  const rows = (await query(
    `SELECT fa.id, fa.action, fa.entity_id, fa.metadata, fa.created_at, TRIM(CONCAT_WS(' ', u.first_name, u.last_name)) AS who
       FROM finance_actions fa LEFT JOIN users u ON u.id = fa.actor_user_id
      WHERE fa.school_id = ? AND fa.action IN (?, ?) ORDER BY fa.id`,
    [schoolId, MATCHED, UNDONE],
  )) as any[];
  return rows.map((r) => ({ ...r, metadata: meta(r.metadata), studentId: Number(r.entity_id) }));
}

/** Past matches, newest first, with how many learners are still matched. */
export async function listMatches(schoolId: number) {
  const all = new Map<string, { batch: string; at: unknown; who: string; learners: number; amount: number; undone: number }>();
  for (const r of await history(schoolId)) {
    const key = String(r.metadata.batch ?? '');
    const b = all.get(key) ?? { batch: key, at: r.created_at, who: r.who || '', learners: 0, amount: 0, undone: 0 };
    if (r.action === MATCHED) { b.learners++; b.amount += Number(r.metadata.amount) || 0; } else b.undone++;
    all.set(key, b);
  }
  return [...all.values()].reverse();
}

/** Takes back one match. A learner whose fee item has since gone below that amount is left alone and reported. */
export async function undoMatch(schoolId: number, userId: number, batch: string, skip: number[] = []) {
  const rows = (await history(schoolId)).filter((r) => r.metadata.batch === batch);
  const done = new Set([...skip, ...rows.filter((r) => r.action === UNDONE).map((r) => r.studentId)]);
  const todo = rows.filter((r) => r.action === MATCHED && !done.has(r.studentId));
  let undone = 0;
  const kept: number[] = [];
  for (const r of todo.slice(0, MATCH_CHUNK)) {
    const ok = await withTransaction(async (conn: any) => {
      const [own]: any = await conn.execute(`SELECT id FROM students WHERE id = ? AND school_id = ? FOR UPDATE`, [r.studentId, schoolId]);
      const [already]: any = await conn.execute(
        `SELECT metadata FROM finance_actions WHERE school_id = ? AND action = ? AND entity_id = ? FOR UPDATE`, [schoolId, UNDONE, r.studentId]);
      if (already.some((a: any) => meta(a.metadata).batch === batch)) return true;
      const [items]: any = await conn.execute(`SELECT id, COALESCE(paid,0) AS paid FROM student_fee_items WHERE student_id = ? FOR UPDATE`, [r.studentId]);
      const parts = r.metadata.parts as { student_fee_item_id: number; amount: number }[];
      const fits = own.length && parts.every((p) => {
        const item = items.find((i: any) => Number(i.id) === p.student_fee_item_id);
        return item && Number(item.paid) + 0.001 >= p.amount;
      });
      if (!fits) return false;
      for (const p of parts) await addToItemPaid(conn, r.studentId, p.student_fee_item_id, -p.amount);
      await conn.execute(
        `INSERT INTO finance_actions (school_id, actor_user_id, action, entity_type, entity_id, metadata, created_at)
         VALUES (?, ?, ?, 'student', ?, ?, NOW())`,
        [schoolId, userId, UNDONE, r.studentId, JSON.stringify({ batch, amount: r.metadata.amount })],
      );
      return true;
    });
    if (ok) undone++; else kept.push(r.studentId);
  }
  return { undone, kept, remaining: Math.max(0, todo.length - MATCH_CHUNK) };
}
