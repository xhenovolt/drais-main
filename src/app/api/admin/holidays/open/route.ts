/**
 * PUT /api/admin/holidays/open  { token, open }
 * Choose whether this school stays open, and tracks attendance as usual, on a holiday. School admins only;
 * the choice always applies to the caller's own school, even for a national holiday.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { query } from '@/lib/db';
import { canAny } from '@/lib/rbac/fallback';
import { setHolidayOpen } from '@/lib/attendance/insights/open-holidays';
import { publicHolidays } from '@/lib/attendance/insights/public-holidays';

export const runtime = 'nodejs';

export async function PUT(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { schoolId } = session;
  if (!(await canAny({ userId: session.userId, schoolId, isSuperAdmin: !!session.isSuperAdmin }, [], ['admin']))) {
    return NextResponse.json({ error: 'Only a school admin can change this' }, { status: 403 });
  }
  const body = await req.json().catch(() => null) as { token?: unknown; open?: unknown } | null;
  const token = body?.token, open = body?.open;
  if (typeof token !== 'string' || typeof open !== 'boolean') return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  const id = /^id:(\d+)$/.exec(token)?.[1];
  const known = id
    ? ((await query(`SELECT 1 FROM holidays WHERE id = ? AND (school_id = ? OR school_id IS NULL) LIMIT 1`, [Number(id), schoolId])) as any[]).length > 0
    : publicHolidays(2026).some((h) => h.key === token); // 2026 holds all 14
  if (!known) return NextResponse.json({ error: 'Holiday not found' }, { status: 404 });

  try {
    await setHolidayOpen(schoolId, token, open);
    return NextResponse.json({ success: true, token, open });
  } catch (err) {
    console.error('[admin/holidays/open]', err);
    return NextResponse.json({ error: 'Failed to save' }, { status: 500 });
  }
}
