/**
 * GET /api/attendance/holiday-status — is this school on holiday today, and when does it reopen?
 * Everyone signed in sees the greeting. Last term's numbers follow attendance access: named people
 * only for admins/director of studies (whole school) and teachers (their own classes). Read-only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { checkModule } from '@/lib/auth/requireModule';
import { getDbMode } from '@/lib/db/db-mode';
import { schoolLocalToday } from '@/lib/datetime/local-date';
import { resolveTimePolicy } from '@/lib/attendance/device-clock';
import { classScopeFor } from '@/lib/attendance/insights/access';
import { loadHolidayState, loadRecap } from '@/lib/attendance/insights/holiday-data';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { schoolId } = session;
  if (getDbMode() === 'local-sqlite') return NextResponse.json({ success: true, kind: 'none' });

  try {
    const today = schoolLocalToday((await resolveTimePolicy(schoolId)).offsetMinutes);
    const { lastTerm, ...state } = await loadHolidayState(schoolId, today);
    if (state.kind !== 'break' || !lastTerm || (await checkModule(schoolId, 'attendance'))) {
      return NextResponse.json({ success: true, ...state });
    }
    const scope = await classScopeFor({ userId: session.userId, schoolId, isSuperAdmin: !!session.isSuperAdmin }, session.staffId ?? null);
    if (!scope.allowed) return NextResponse.json({ success: true, ...state });

    // The greeting must still appear if last term's numbers cannot be worked out.
    const found = await loadRecap(schoolId, lastTerm, scope.classIds).catch((err) => { console.error('[attendance/holiday-status] recap', err); return null; });
    const recap = found && (scope.individuals ? found : { ...found, improved: null, improvedStaff: null });
    return NextResponse.json({
      success: true, ...state, recap, ownClassesOnly: !!scope.classIds, canSetDates: scope.individuals && !scope.classIds,
    });
  } catch (err) {
    console.error('[attendance/holiday-status]', err);
    return NextResponse.json({ error: 'Failed to load holiday status' }, { status: 500 });
  }
}
