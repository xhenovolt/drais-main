import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/db';
import { getSessionSchoolId } from '@/lib/auth';

/**
 * POST /api/students/bulk/delete
 * 
 * Soft delete multiple students (mark as deleted_at = NOW()).
 * 
 * Request:
 * {
 *   "student_ids": [1, 2, 3]
 * }
 * 
 * Security:
 * - Requires authentication
 * - All students must belong to the school
 * - Soft delete only (records recoverable with admin access)
 */
export async function POST(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  const conn = await getConnection();
  try {
    const schoolId = session.schoolId;
    const body = await req.json();
    const student_ids = Array.isArray(body.student_ids)
      ? [...new Set<number>(body.student_ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))]
      : null;

    if (!student_ids?.length) {
      return NextResponse.json(
        { error: 'Invalid student_ids' },
        { status: 400 }
      );
    }

    // Verify all students belong to school
    const [verification]: any = await conn.execute(
      `SELECT COUNT(*) as cnt FROM students WHERE school_id = ? AND id IN (${student_ids.map(() => '?').join(',')})`,
      [schoolId, ...student_ids]
    );

    if (Number(verification[0].cnt) !== student_ids.length) {
      return NextResponse.json(
        { error: 'Some students do not belong to your school' },
        { status: 403 }
      );
    }

    await conn.beginTransaction();

    // Soft delete students
    await conn.execute(
      `UPDATE students SET deleted_at = NOW() WHERE school_id = ? AND id IN (${student_ids.map(() => '?').join(',')})`,
      [schoolId, ...student_ids]
    );

    // Readiness audit, Phase 2 — the orphaned-enrolments root cause: a
    // soft-deleted student kept an 'active' enrollment forever, since
    // nothing closed it. Close their active enrollments in the same
    // transaction so the two writes can't drift apart. 'closed' is an
    // existing status value already in real use (see enrollments.status),
    // not a new one introduced here.
    await conn.execute(
      `UPDATE enrollments SET status = 'closed' WHERE school_id = ? AND status = 'active' AND student_id IN (${student_ids.map(() => '?').join(',')})`,
      [schoolId, ...student_ids]
    );

    await conn.commit();

    return NextResponse.json({
      success: true,
      message: `Deleted ${student_ids.length} student(s)`,
      deleted: student_ids.length
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('Bulk delete error:', error);
    return NextResponse.json(
      { error: 'Failed to process bulk delete' },
      { status: 500 }
    );
  } finally {
    await conn.end();
  }
}
