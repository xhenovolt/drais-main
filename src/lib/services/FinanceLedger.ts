/**
 * DRAIS Finance v2 — Ledger Service
 *
 * "Every shilling must have a source, destination, and history."
 *
 * IMMUTABLE RULES:
 *  1. Balance is NEVER stored — always calculated: SUM(debit) - SUM(credit)
 *  2. Ledger entries are NEVER deleted or updated after creation
 *  3. Every fee charge = debit entry, every payment = credit entry
 *  4. Fee assignment is idempotent (fee_assignment_log prevents duplicates)
 */
import { shareOut } from '@/lib/finance/share-out';
import { belongsToSchool } from '@/lib/auth/school-scope';
import { query, withTransaction } from '@/lib/db';
import { emit } from '@/lib/comm';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface LedgerEntry {
  id: number;
  student_id: number;
  school_id: number;
  type: 'debit' | 'credit';
  amount: number;
  reference: string;
  fee_item_id: number | null;
  payment_id: number | null;
  term_id: number | null;
  notes: string | null;
  created_at: string;
  // joined
  student_name?: string;
  admission_no?: string;
}

export interface StudentBalance {
  student_id: number;
  school_id: number;
  total_charged: number;   // SUM(debit)
  total_paid: number;      // SUM(credit)
  balance: number;         // total_charged - total_paid  (positive = student owes)
  entry_count: number;
}

export interface FinanceFeeItem {
  id: number;
  name: string;
  amount: number;
  class_id: number | null;
  program_id: number | null;
  term_id: number | null;
  school_id: number;
  account_id: number | null;
  description: string | null;
  is_active: boolean;
}

export interface FinancePayment {
  id: number;
  student_id: number;
  school_id: number;
  amount: number;
  account_id: number | null;
  method: string;
  reference: string | null;
  receipt_no: string | null;
  paid_by: string | null;
  payer_contact: string | null;
  notes: string | null;
  created_at: string;
}

// ─── Balance Calculation ──────────────────────────────────────────────────────

/**
 * Calculate a single student's balance from the ledger.
 * O(1) aggregation — indexed on (student_id, school_id).
 */
export async function getStudentBalance(
  studentId: number,
  schoolId: number
): Promise<StudentBalance> {
  const rows: any[] = await query(
    `SELECT
       COALESCE(SUM(CASE WHEN type = 'debit'  THEN amount ELSE 0 END), 0) AS total_charged,
       COALESCE(SUM(CASE WHEN type = 'credit' THEN amount ELSE 0 END), 0) AS total_paid,
       COUNT(*) AS entry_count
     FROM student_ledger
     WHERE student_id = ? AND school_id = ?`,
    [studentId, schoolId]
  );
  const r = rows[0] ?? { total_charged: 0, total_paid: 0, entry_count: 0 };
  return {
    student_id: studentId,
    school_id: schoolId,
    total_charged: Number(r.total_charged),
    total_paid: Number(r.total_paid),
    balance: Number(r.total_charged) - Number(r.total_paid),
    entry_count: Number(r.entry_count),
  };
}

/**
 * Get balances for many students at once (used by student list).
 * Returns a Map<studentId, StudentBalance>.
 */
export async function getBalancesForStudents(
  studentIds: number[],
  schoolId: number
): Promise<Map<number, StudentBalance>> {
  if (!studentIds.length) return new Map();
  const placeholders = studentIds.map(() => '?').join(',');
  const rows: any[] = await query(
    `SELECT
       student_id,
       COALESCE(SUM(CASE WHEN type = 'debit'  THEN amount ELSE 0 END), 0) AS total_charged,
       COALESCE(SUM(CASE WHEN type = 'credit' THEN amount ELSE 0 END), 0) AS total_paid,
       COUNT(*) AS entry_count
     FROM student_ledger
     WHERE school_id = ? AND student_id IN (${placeholders})
     GROUP BY student_id`,
    [schoolId, ...studentIds]
  );
  const map = new Map<number, StudentBalance>();
  for (const r of rows) {
    const sid = Number(r.student_id);
    map.set(sid, {
      student_id: sid,
      school_id: schoolId,
      total_charged: Number(r.total_charged),
      total_paid: Number(r.total_paid),
      balance: Number(r.total_charged) - Number(r.total_paid),
      entry_count: Number(r.entry_count),
    });
  }
  // Fill zeros for students with no ledger entries
  for (const id of studentIds) {
    if (!map.has(id)) {
      map.set(id, { student_id: id, school_id: schoolId, total_charged: 0, total_paid: 0, balance: 0, entry_count: 0 });
    }
  }
  return map;
}

// ─── Ledger Entries ───────────────────────────────────────────────────────────

/**
 * Get full ledger history for a student (newest first).
 */
export async function getStudentLedger(
  studentId: number,
  schoolId: number,
  limit = 200
): Promise<LedgerEntry[]> {
  return query(
    `SELECT sl.*, t.name AS term_name
     FROM student_ledger sl
     LEFT JOIN terms t ON sl.term_id = t.id
     WHERE sl.student_id = ? AND sl.school_id = ?
     ORDER BY sl.created_at DESC
     LIMIT ?`,
    [studentId, schoolId, limit]
  );
}

/**
 * Add a raw debit entry (fee charge). Low-level — prefer assignFeesToStudent.
 */
export async function addDebitEntry(params: {
  studentId: number;
  schoolId: number;
  amount: number;
  reference: string;
  feeItemId?: number;
  termId?: number;
  createdBy?: number;
  notes?: string;
}): Promise<number> {
  const result: any = await query(
    `INSERT INTO student_ledger
       (student_id, school_id, type, amount, reference, fee_item_id, term_id, created_by, notes)
     VALUES (?, ?, 'debit', ?, ?, ?, ?, ?, ?)`,
    [
      params.studentId, params.schoolId, params.amount,
      params.reference, params.feeItemId ?? null,
      params.termId ?? null, params.createdBy ?? null,
      params.notes ?? null,
    ]
  );
  return result.insertId;
}

/**
 * Add a raw credit entry (payment / waiver). Low-level — prefer recordPayment.
 */
export async function addCreditEntry(params: {
  studentId: number;
  schoolId: number;
  amount: number;
  reference: string;
  paymentId?: number;
  termId?: number;
  createdBy?: number;
  notes?: string;
}): Promise<number> {
  const result: any = await query(
    `INSERT INTO student_ledger
       (student_id, school_id, type, amount, reference, payment_id, term_id, created_by, notes)
     VALUES (?, ?, 'credit', ?, ?, ?, ?, ?, ?)`,
    [
      params.studentId, params.schoolId, params.amount,
      params.reference, params.paymentId ?? null,
      params.termId ?? null, params.createdBy ?? null,
      params.notes ?? null,
    ]
  );
  return result.insertId;
}

// ─── Fee Assignment Engine ────────────────────────────────────────────────────

/**
 * Assign applicable fees to a student based on their class and programs.
 * IDEMPOTENT: uses fee_assignment_log to prevent double-charging.
 *
 * Returns the number of NEW fee entries created (0 if all already assigned).
 */
export async function assignFeesToStudent(params: {
  studentId: number;
  schoolId: number;
  classId: number;
  programIds?: number[];
  termId?: number;
  createdBy?: number;
}): Promise<{ assigned: number; skipped: number; entries: number[] }> {
  const { studentId, schoolId, classId, programIds = [], termId, createdBy } = params;

  // Find all applicable fee items for this student
  let feeQuery = `
    SELECT * FROM finance_fee_items
    WHERE school_id = ? AND is_active = 1
      AND (
        class_id IS NULL
        OR class_id = ?
        ${programIds.length ? `OR program_id IN (${programIds.map(() => '?').join(',')})` : ''}
      )
      ${termId ? 'AND (term_id IS NULL OR term_id = ?)' : ''}
  `;
  const feeParams: any[] = [schoolId, classId, ...programIds];
  if (termId) feeParams.push(termId);

  const feeItems: FinanceFeeItem[] = await query(feeQuery, feeParams);

  let assigned = 0;
  let skipped = 0;
  const entries: number[] = [];

  for (const item of feeItems) {
    // Idempotency: check if already assigned
    const existing: any[] = await query(
      `SELECT id FROM fee_assignment_log
       WHERE student_id = ? AND fee_item_id = ? AND (term_id = ? OR (term_id IS NULL AND ? IS NULL))`,
      [studentId, item.id, termId ?? null, termId ?? null]
    );
    if (existing.length > 0) {
      skipped++;
      continue;
    }

    // Create debit entry in student_ledger
    const termLabel = termId ? ` (Term ${termId})` : '';
    const ledgerId = await addDebitEntry({
      studentId, schoolId,
      amount: item.amount,
      reference: `${item.name}${termLabel}`,
      feeItemId: item.id,
      termId: termId ?? undefined,
      createdBy,
    });

    // Record in assignment log
    await query(
      `INSERT INTO fee_assignment_log (student_id, fee_item_id, term_id, school_id, ledger_id)
       VALUES (?, ?, ?, ?, ?)`,
      [studentId, item.id, termId ?? null, schoolId, ledgerId]
    );

    entries.push(ledgerId);
    assigned++;
  }

  return { assigned, skipped, entries };
}

// ─── Payment Recording ────────────────────────────────────────────────────────

/**
 * Record a payment:
 *  1. Insert into finance_payments
 *  2. Insert a 'credit' entry into student_ledger
 *  Both in a single transaction.
 */
export async function recordPayment(params: {
  studentId: number;
  schoolId: number;
  amount: number;
  method?: string;
  accountId?: number;
  reference?: string;
  receiptNo?: string;
  paidBy?: string;
  payerContact?: string;
  termId?: number;
  notes?: string;
  createdBy?: number;
  /** What the payment is for. Left out, it is shared over the unpaid items (see share-out.ts). */
  items?: Array<{ student_fee_item_id: number; amount: number }>;
  discountApplied?: number;
  taxAmount?: number;
  /** A person pressed the button: the same payment again within 20 seconds returns the first one. */
  guardRepeat?: boolean;
}): Promise<{ paymentId: number; ledgerId: number; receiptNo: string; receiptUrl: string }> {
  // The learner must be this school's: an id typed for another school's learner must never take money.
  if (!(await belongsToSchool(params.schoolId, 'student', params.studentId))) {
    throw new Error('That learner was not found in your school.');
  }
  let receiptNo = params.receiptNo ?? generateReceiptNo();

  let paymentId = 0;
  let ledgerId = 0;
  let repeated = false;

  // CANONICAL payment writer (ledger-based). One transaction:
  //   finance_payments → student_ledger credit → receipts → reconciliation
  //   → optional per-item allocation → finance_actions audit.
  await withTransaction(async (conn: any) => {
    // One payment at a time for a learner, so two cannot fill the same item.
    // The reads below lock too: TiDB answers a plain read from when the transaction began.
    await conn.execute(`SELECT id FROM students WHERE id = ? AND school_id = ? FOR UPDATE`, [params.studentId, params.schoolId]);

    if (params.guardRepeat) {
      const [same]: any = await conn.execute(
        `SELECT fp.id, fp.receipt_no, sl.id AS ledger_id
           FROM finance_payments fp LEFT JOIN student_ledger sl ON sl.payment_id = fp.id
          WHERE fp.student_id = ? AND fp.school_id = ? AND fp.amount = ? AND fp.method = ?
            AND COALESCE(fp.reference, '') = ? AND COALESCE(fp.created_by, 0) = ?
            AND fp.created_at >= DATE_SUB(NOW(), INTERVAL 20 SECOND)
          ORDER BY fp.id DESC LIMIT 1 FOR UPDATE`,
        [params.studentId, params.schoolId, params.amount, params.method ?? 'cash', params.reference ?? '', params.createdBy ?? 0],
      );
      if (same.length) {
        repeated = true;
        paymentId = Number(same[0].id);
        ledgerId = Number(same[0].ledger_id ?? 0);
        receiptNo = same[0].receipt_no ?? receiptNo;
        return;
      }
    }

    let items = params.items ?? [];
    if (!items.length) {
      const [unpaid]: any = await conn.execute(
        `SELECT id, term_id, amount - COALESCE(discount,0) - COALESCE(waived,0) - COALESCE(paid,0) AS owed
           FROM student_fee_items WHERE student_id = ? FOR UPDATE`,
        [params.studentId],
      );
      items = shareOut(
        unpaid.map((u: any) => ({ id: Number(u.id), termId: u.term_id == null ? null : Number(u.term_id), owed: Number(u.owed) })),
        params.amount, params.termId,
      );
    }

    const [payResult]: any = await conn.execute(
      `INSERT INTO finance_payments
         (student_id, school_id, amount, account_id, method, reference, receipt_no,
          paid_by, payer_contact, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.studentId, params.schoolId, params.amount,
        params.accountId ?? null, params.method ?? 'cash',
        params.reference ?? null, receiptNo,
        params.paidBy ?? null, params.payerContact ?? null,
        params.notes ?? null, params.createdBy ?? null,
      ]
    );
    paymentId = payResult.insertId;

    const [ledResult]: any = await conn.execute(
      `INSERT INTO student_ledger
         (student_id, school_id, type, amount, reference, payment_id, term_id, created_by)
       VALUES (?, ?, 'credit', ?, ?, ?, ?, ?)`,
      [
        params.studentId, params.schoolId, params.amount,
        `Payment — ${receiptNo}`, paymentId,
        params.termId ?? null, params.createdBy ?? null,
      ]
    );
    ledgerId = ledResult.insertId;

    // Receipt (with QR verify payload). receipts.payment_id references the
    // canonical finance_payments row.
    await conn.execute(
      `INSERT INTO receipts
         (school_id, student_id, payment_id, receipt_no, amount, payment_method,
          reference, payer_name, payer_contact, notes, qr_code_data, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.schoolId, params.studentId, paymentId, receiptNo, params.amount,
        params.method ?? 'cash', params.reference ?? null,
        params.paidBy ?? null, params.payerContact ?? null, params.notes ?? null,
        `/finance/receipts/${receiptNo}`,
        JSON.stringify({
          discount_applied: params.discountApplied ?? 0,
          tax_amount: params.taxAmount ?? 0,
          term_id: params.termId ?? null,
          items,
          generated_by: params.createdBy ?? null,
        }),
      ]
    );

    // Reconciliation row (pending until matched against a statement).
    await conn.execute(
      `INSERT INTO payment_reconciliations (school_id, payment_id, status) VALUES (?, ?, 'pending')`,
      [params.schoolId, paymentId]
    );

    // Keeps the per-item pages in step with the payments.
    if (items.length) {
      for (const it of items) {
        // NOTE: student_fee_items.balance is a STORED GENERATED column — it
        // recomputes from `paid` automatically, so we must NOT write it.
        await conn.execute(
          `UPDATE student_fee_items
              SET paid = COALESCE(paid,0) + ?, last_payment_date = CURDATE()
            WHERE id = ? AND student_id = ?`,
          [it.amount, it.student_fee_item_id, params.studentId]
        );
      }
    }

    // Audit.
    await conn.execute(
      `INSERT INTO finance_actions (school_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES (?, ?, 'create_payment', 'payment', ?, ?)`,
      [params.schoolId, params.createdBy ?? null, paymentId,
       JSON.stringify({ amount: params.amount, method: params.method ?? 'cash', receiptNo })]
    );
  });

  if (repeated) return { paymentId, ledgerId, receiptNo, receiptUrl: `/finance/receipts/${receiptNo}` };

  // Notify (fire-and-forget — never delay/abort the payment on a slow provider).
  try {
    const rows = (await query(
      `SELECT TRIM(CONCAT_WS(' ', pe.first_name, pe.last_name)) AS name
         FROM students s LEFT JOIN people pe ON pe.id = s.person_id
        WHERE s.id = ? AND s.school_id = ?`,
      [params.studentId, params.schoolId],
    )) as Array<{ name: string }>;
    void emit('finance.payment.received', {
      schoolId: params.schoolId,
      studentId: params.studentId,
      studentName: rows?.[0]?.name || `Student #${params.studentId}`,
      amount: Number(params.amount),
      receiptNo,
      source: 'auto',
      triggeredBy: params.createdBy ?? null,
    }).catch((err) => console.error('[recordPayment] comm emit failed:', err));
  } catch (err) {
    console.error('[recordPayment] comm emit setup failed:', err);
  }

  return { paymentId, ledgerId, receiptNo, receiptUrl: `/finance/receipts/${receiptNo}` };
}

// ─── Bulk Import (Opening Balances) ──────────────────────────────────────────

export interface BulkBalanceRow {
  student_id: number;
  balance: number;           // positive = student owes (debit), negative = credit
  reference?: string;
}

/**
 * Import opening balances for multiple students.
 * INSERT only — never overwrites existing entries.
 * Returns per-student results.
 */
export async function bulkImportBalances(
  rows: BulkBalanceRow[],
  schoolId: number,
  termId?: number,
  createdBy?: number
): Promise<{ success: number; failed: number; errors: string[] }> {
  let success = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const row of rows) {
    try {
      if (!row.student_id || !row.balance) continue;
      const type = row.balance > 0 ? 'debit' : 'credit';
      const amount = Math.abs(row.balance);
      const ref = row.reference || 'Opening Balance';
      await query(
        `INSERT INTO student_ledger (student_id, school_id, type, amount, reference, term_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [row.student_id, schoolId, type, amount, ref, termId ?? null, createdBy ?? null]
      );
      success++;
    } catch (err: any) {
      failed++;
      errors.push(`student_id=${row.student_id}: ${err.message}`);
    }
  }
  return { success, failed, errors };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function generateReceiptNo(): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const rand = Math.floor(Math.random() * 9000) + 1000;
  return `REC-${yy}${mm}-${rand}`;
}
