/**
 * GET /api/finance/fee-reminder?student_id=
 * Who to remind about a learner's fees, and the words to send. Sends nothing:
 * the person checks the message, then it goes out through /api/sms/send.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { requirePermission } from '@/lib/rbac';
import { checkModule } from '@/lib/auth/requireModule';
import { query } from '@/lib/db';
import { learnerFeePosition } from '@/lib/finance/fee-position';
import { feeReminderText } from '@/lib/finance/fee-reminder-text';

export async function GET(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const moduleDenied = await checkModule(session.schoolId, 'finance');
  if (moduleDenied) return moduleDenied;
  try {
    await requirePermission(session.userId, session.schoolId, 'finance.view', session.isSuperAdmin);
    const studentId = Number(new URL(req.url).searchParams.get('student_id'));
    if (!studentId) return NextResponse.json({ error: 'Choose a learner' }, { status: 400 });

    const rows = (await query(
      `SELECT TRIM(CONCAT_WS(' ', p.first_name, p.last_name)) AS learner, sch.name AS school, sch.currency,
              TRIM(CONCAT_WS(' ', cp.first_name, cp.last_name)) AS guardian, cp.phone
         FROM students s
         JOIN people p ON p.id = s.person_id
         JOIN schools sch ON sch.id = s.school_id
         LEFT JOIN student_contacts sc ON sc.student_id = s.id
         LEFT JOIN contacts ct ON ct.id = sc.contact_id
         LEFT JOIN people cp ON cp.id = ct.person_id AND cp.deleted_at IS NULL
        WHERE s.id = ? AND s.school_id = ? AND s.deleted_at IS NULL
        ORDER BY (cp.phone IS NOT NULL AND cp.phone <> '') DESC, sc.is_primary DESC
        LIMIT 1`,
      [studentId, session.schoolId],
    )) as any[];
    if (!rows.length) return NextResponse.json({ error: 'That learner was not found in your school.' }, { status: 404 });

    const { balance } = await learnerFeePosition(studentId, session.schoolId);
    if (balance == null) return NextResponse.json({ error: 'The balance could not be read. Try again.' }, { status: 500 });
    const r = rows[0];
    return NextResponse.json({
      success: true,
      learner: r.learner,
      guardian: r.guardian || null,
      phone: r.phone || null,
      balance,
      message: balance > 0 ? feeReminderText(r.learner, balance, r.school, r.currency || 'UGX') : null,
    });
  } catch (e: any) {
    if (e?.statusCode === 403) return NextResponse.json({ error: e.message }, { status: 403 });
    console.error('[fee-reminder]', e);
    return NextResponse.json({ error: 'The reminder could not be prepared.' }, { status: 500 });
  }
}
