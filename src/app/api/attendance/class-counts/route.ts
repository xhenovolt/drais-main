/**
 * GET /api/attendance/class-counts?date=YYYY-MM-DD
 * Present / late / absent: learners per class, staff per department. Read-only.
 * School comes from the session only; teachers receive their own classes only and no staff numbers.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { checkModule } from '@/lib/auth/requireModule';
import { getDbMode } from '@/lib/db/db-mode';
import { schoolLocalToday } from '@/lib/datetime/local-date';
import { resolveTimePolicy } from '@/lib/attendance/device-clock';
import { getBoardingPolicy, getPeriodFor, getTermForDate, modeForDate } from '@/lib/attendance/boarding-policy';
import { classScopeFor } from '@/lib/attendance/insights/access';
import { loadHolidayState } from '@/lib/attendance/insights/holiday-data';
import { buildCounts, loadClassCountRows, loadStaffCountRows } from '@/lib/attendance/insights/class-counts';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { schoolId } = session;
  const denied = await checkModule(schoolId, 'attendance');
  if (denied) return denied;

  const scope = await classScopeFor({ userId: session.userId, schoolId, isSuperAdmin: !!session.isSuperAdmin }, session.staffId ?? null);
  if (!scope.allowed) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

  // Attendance history is not part of the offline database.
  if (getDbMode() === 'local-sqlite') return NextResponse.json({ success: true, offline: true });

  try {
    const today = schoolLocalToday((await resolveTimePolicy(schoolId)).offsetMinutes);
    const asked = req.nextUrl.searchParams.get('date');
    const valid = !!asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(`${asked}T00:00:00Z`));
    if (asked && !valid) return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 });
    const date = asked && asked < today ? asked : today;

    const isToday = date === today;
    const [term, policy] = await Promise.all([getTermForDate(schoolId, date), getBoardingPolicy(schoolId)]);
    const period = isToday && modeForDate(policy, date) === 'REPORTED_ONCE' ? await getPeriodFor(schoolId, policy, date) : null;

    // On a holiday nobody is expected, so nobody is "not yet recorded". Whoever did come is still counted.
    const holiday = isToday && (await loadHolidayState(schoolId, date)).kind !== 'none';
    const wholeSchool = !scope.classIds;
    const [learners, staff] = await Promise.all([
      loadClassCountRows({
        schoolId, date, isToday: isToday && !holiday, termId: term?.id ?? null, reportedPeriodKey: period?.key ?? null, classIds: scope.classIds,
      }),
      wholeSchool ? loadStaffCountRows(schoolId, date, isToday && !holiday) : null,
    ]);
    return NextResponse.json({
      success: true, date, isToday, holiday, ownClassesOnly: !wholeSchool,
      learners: buildCounts(learners), staff: staff && buildCounts(staff),
    });
  } catch (err) {
    console.error('[attendance/class-counts]', err);
    return NextResponse.json({ error: 'Failed to load class attendance' }, { status: 500 });
  }
}
