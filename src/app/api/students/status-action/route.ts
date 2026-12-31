import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/db';
import { getSessionSchoolId } from '@/lib/auth';

export async function POST(req: NextRequest) {
  let connection;
  try {
    // Enforce multi-tenant isolation
    const session = await getSessionSchoolId(req);
    if (!session) {
      return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
    }
    const schoolId = session.schoolId;

    const body = await req.json();
    const { student_id, action, details } = body;

    if (!student_id || !action) {
      return NextResponse.json({ success: false, error: 'student_id and action are required' }, { status: 400 });
    }

    const allowedActions = ['suspended', 'expelled', 'active']; // active = back at school
    if (!allowedActions.includes(action)) {
      return NextResponse.json({ success: false, error: 'action must be suspended, expelled or active' }, { status: 400 });
    }

    connection = await getConnection();

    // The learner must belong to the caller's school.
    const [rows] = await connection.execute(
      'SELECT id FROM students WHERE id = ? AND school_id = ? AND deleted_at IS NULL',
      [student_id, schoolId]
    ) as any[];

    if (!rows || rows.length === 0) {
      return NextResponse.json({ success: false, error: 'Student not found' }, { status: 404 });
    }

    // Update student's status in DB (students.status)
    await connection.beginTransaction();
    await connection.execute(
      'UPDATE students SET status = ?, updated_at = NOW() WHERE id = ? AND school_id = ?',
      [action, student_id, schoolId]
    );

    // record audit_log as status history; the letter can be made again from these details
    const actor_user_id = session.userId;
    const changes = {
      action,
      details: details || null,
      timestamp: new Date().toISOString()
    };
    await connection.execute(
      `INSERT INTO audit_log (actor_user_id, action, entity_type, entity_id, changes_json, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        actor_user_id,
        `status_${action}`,
        'student_status',
        student_id,
        JSON.stringify(changes),
        null,
        null
      ]
    );
    await connection.commit();

    return NextResponse.json({ success: true, message: 'Status updated' });

  } catch (err: any) {
    try { await connection?.rollback(); } catch { }
    console.error('status-action error', err);
    return NextResponse.json({ success: false, error: err?.message || 'Server error' }, { status: 500 });
  } finally {
    if (connection) {
      try { await connection.end(); } catch { }
    }
  }
}
