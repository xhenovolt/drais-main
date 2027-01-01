import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/db';
import { FinanceService } from '@/lib/services/FinanceService';

import { getSessionSchoolId } from '@/lib/auth';
import { requirePermission } from '@/lib/rbac';
import { checkModule } from '@/lib/auth/requireModule';
// GET /api/finance/ledger/fees
// Central Fees Ledger - View all learners with their fees status
export async function GET(req: NextRequest) {
  let connection;
  
  try {
    // Enforce multi-tenant isolation: derive school_id from session
    const session = await getSessionSchoolId(req);
    if (!session) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }
    await requirePermission(session.userId, session.schoolId, 'finance.view', session.isSuperAdmin);
    const schoolId = session.schoolId;

    const { searchParams } = new URL(req.url);
    // school_id derived from session below
    const classId = searchParams.get('class_id');
    const sectionId = searchParams.get('section_id');
    const termId = searchParams.get('term_id');
    const academicYear = searchParams.get('academic_year');
    const status = searchParams.get('status'); // paid, partial, pending, overdue, waived
    const search = searchParams.get('search');
    const page = parseInt(searchParams.get('page') || '1', 10);
    const limit = parseInt(searchParams.get('limit') || '50', 10);
    
    connection = await getConnection();
    
    // Get all students with their fee items summary
    let sql = `
      SELECT 
        s.id as student_id,
        s.admission_no,
        p.first_name,
        p.last_name,
        p.phone as parent_phone,
        c.name as class_name,
        COALESCE(st.name, 'N/A') as section_name,
        COALESCE(SUM(sfi.amount), 0) as total_expected,
        COALESCE(SUM(sfi.discount), 0) as total_discount,
        COALESCE(SUM(sfi.waived), 0) as total_waived,
        COALESCE(SUM(sfi.paid), 0) as total_paid,
        COALESCE(SUM(sfi.balance), 0) as total_balance,
        COUNT(sfi.id) as fee_items_count,
        COUNT(CASE WHEN sfi.balance = 0 THEN 1 END) as paid_items_count,
        COUNT(CASE WHEN sfi.balance > 0 AND sfi.paid > 0 THEN 1 END) as partial_items_count,
        COUNT(CASE WHEN sfi.paid = 0 THEN 1 END) as pending_items_count,
        MAX(sfi.last_payment_date) as last_payment_date,
        CASE 
          WHEN COUNT(sfi.id) = 0 THEN 'no fees'
          WHEN SUM(sfi.balance) = 0 THEN 'paid'
          WHEN SUM(sfi.paid) > 0 THEN 'partial'
          WHEN MAX(sfi.due_date) < CURDATE() AND SUM(sfi.paid) = 0 THEN 'overdue'
          ELSE 'pending'
        END as overall_status
      FROM students s
      JOIN people p ON s.person_id = p.id
      -- ONE enrollment per learner, never a fan-out.
      --
      -- Filtering on status alone multiplies every fee row by the number of
      -- active enrollments a learner has. Measured at ALBAYAN: 695 learners
      -- have more than one and student 392629 has SIX, so its 28 fee rows
      -- rendered as 168 identical rows sharing one primary key, and every SUM
      -- over them was six times the real balance.
      --
      -- The data itself is clean: 16,608 rows, 16,608 distinct
      -- (learner, fee, term). The duplication was made by the join.
      --
      -- A derived table, NOT a subquery in ON: TiDB rejects the latter with
      -- "ON condition doesn't support subqueries yet" — which tsc cannot catch,
      -- so it would have failed only at runtime, in production.
      LEFT JOIN (
        SELECT student_id, MAX(id) AS id
          FROM enrollments
         WHERE status = 'active'
         GROUP BY student_id
      ) le ON le.student_id = s.id
      LEFT JOIN enrollments e ON e.id = le.id
      LEFT JOIN classes c ON e.class_id = c.id
      LEFT JOIN streams st ON e.stream_id = st.id
      LEFT JOIN student_fee_items sfi ON s.id = sfi.student_id
        ${termId ? 'AND sfi.term_id = ?' : ''}
        ${academicYear ? 'AND sfi.academic_year = ?' : ''}
      WHERE s.school_id = ? AND s.deleted_at IS NULL
    `;
    
    const params: any[] = [];
    
    if (termId) {
      params.push(parseInt(termId, 10));
    }
    if (academicYear) {
      params.push(academicYear);
    }
    params.push(schoolId);
    
    if (classId) {
      sql += ' AND c.id = ?';
      params.push(parseInt(classId, 10));
    }
    
    if (sectionId) {
      sql += ' AND e.stream_id = ?';
      params.push(parseInt(sectionId, 10));
    }
    
    if (search) {
      sql += ` AND (LOWER(p.first_name) LIKE ? OR LOWER(p.last_name) LIKE ? OR s.admission_no LIKE ?)`;
      const likeSearch = `%${String(search).toLowerCase()}%`;
      params.push(likeSearch, likeSearch, `%${search}%`);
    }
    
    sql += ` GROUP BY s.id, s.admission_no, p.first_name, p.last_name, p.phone, c.name, st.name`;
    // A status is worked out from totals, so it is filtered after grouping (in WHERE the query fails).
    if (status) {
      sql += ' HAVING overall_status = ?';
      params.push(status);
    }
    sql += ` ORDER BY total_balance DESC, p.first_name ASC`;
    const safeLimit = Math.max(1, Math.min(1000, Number(limit) || 50));
    const safeOffset = Math.max(0, Number((page - 1) * limit) || 0);
    sql += ` LIMIT ${safeLimit} OFFSET ${safeOffset}`;
    
    const [students] = await connection.execute(sql, params);
    
    // Get total count
    let countSql = `
      SELECT COUNT(DISTINCT s.id) as total
      FROM students s
      JOIN people p ON s.person_id = p.id
      -- ONE enrollment per learner, never a fan-out.
      --
      -- Filtering on status alone multiplies every fee row by the number of
      -- active enrollments a learner has. Measured at ALBAYAN: 695 learners
      -- have more than one and student 392629 has SIX, so its 28 fee rows
      -- rendered as 168 identical rows sharing one primary key, and every SUM
      -- over them was six times the real balance.
      --
      -- The data itself is clean: 16,608 rows, 16,608 distinct
      -- (learner, fee, term). The duplication was made by the join.
      --
      -- A derived table, NOT a subquery in ON: TiDB rejects the latter with
      -- "ON condition doesn't support subqueries yet" — which tsc cannot catch,
      -- so it would have failed only at runtime, in production.
      LEFT JOIN (
        SELECT student_id, MAX(id) AS id
          FROM enrollments
         WHERE status = 'active'
         GROUP BY student_id
      ) le ON le.student_id = s.id
      LEFT JOIN enrollments e ON e.id = le.id
      LEFT JOIN classes c ON e.class_id = c.id
      LEFT JOIN streams st ON e.stream_id = st.id
      LEFT JOIN student_fee_items sfi ON s.id = sfi.student_id
      WHERE s.school_id = ? AND s.deleted_at IS NULL
    `;
    const countParams = [schoolId];
    
    if (classId) {
      countSql += ' AND c.id = ?';
      countParams.push(parseInt(classId, 10));
    }
    if (sectionId) {
      countSql += ' AND e.stream_id = ?';
      countParams.push(parseInt(sectionId, 10));
    }
    
    const [countResult] = await connection.execute(countSql, countParams);
    const total = (countResult as any)[0]?.total || 0;
    
    // Get summary statistics.
    // NOTE: per-student aggregates are computed in a derived table first,
    // then aggregated — you cannot nest SUM() inside COUNT(CASE ...) in a
    // single ungrouped SELECT (MySQL/TiDB: "Invalid use of group function").
    const statsSql = `
      SELECT
        COUNT(*) as total_students,
        COALESCE(SUM(te), 0) as total_expected,
        COALESCE(SUM(paid), 0) as total_collected,
        COALESCE(SUM(bal), 0) as total_outstanding,
        SUM(CASE WHEN te > 0 AND bal = 0 THEN 1 ELSE 0 END) as fully_paid,
        SUM(CASE WHEN paid > 0 AND bal > 0 THEN 1 ELSE 0 END) as partially_paid,
        SUM(CASE WHEN te > 0 AND paid = 0 THEN 1 ELSE 0 END) as not_paid
      FROM (
        SELECT s.id,
               COALESCE(SUM(sfi.amount), 0)  as te,
               COALESCE(SUM(sfi.paid), 0)    as paid,
               COALESCE(SUM(sfi.balance), 0) as bal
          FROM students s
          LEFT JOIN student_fee_items sfi ON s.id = sfi.student_id
         WHERE s.school_id = ? AND s.deleted_at IS NULL
         GROUP BY s.id
      ) t
    `;
    const [stats] = await connection.execute(statsSql, [schoolId]);
    
    return NextResponse.json({
      success: true,
      data: students,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      },
      summary: stats[0] || {}
    });
    
  } catch (error: any) {
    if (error?.statusCode === 403) return NextResponse.json({ success: false, error: error.message }, { status: 403 });
    console.error('Fees ledger fetch error:', error);
    return NextResponse.json({
      success: false,
      error: error.message || 'Failed to fetch fees ledger'
    }, { status: 500 });
  } finally {
    if (connection) await connection.end();
  }
}
