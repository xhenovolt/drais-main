/**
 * GET /api/attendance/predictions?role=student|staff — estimates for the next school day.
 * Named people, so: learners for admins, directors of studies and teachers (own classes only); staff for admins only. Read-only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { checkModule } from '@/lib/auth/requireModule';
import { canAny } from '@/lib/rbac/fallback';
import { getDbMode } from '@/lib/db/db-mode';
import { schoolLocalToday } from '@/lib/datetime/local-date';
import { resolveTimePolicy } from '@/lib/attendance/device-clock';
import { classScopeFor } from '@/lib/attendance/insights/access';
import { loadPredictions } from '@/lib/attendance/insights/prediction-data';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { schoolId } = session;
  const denied = await checkModule(schoolId, 'attendance');
  if (denied) return denied;
  const role = req.nextUrl.searchParams.get('role') ?? 'student';
  if (role !== 'student' && role !== 'staff') return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  const gate = { userId: session.userId, schoolId, isSuperAdmin: !!session.isSuperAdmin };
  const admin = await canAny(gate, [], ['admin']);
  const scope = role === 'student' ? await classScopeFor(gate, session.staffId ?? null) : null;
  if (role === 'staff' ? !admin : !scope?.allowed || !scope.individuals) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
  if (getDbMode() === 'local-sqlite') return NextResponse.json({ success: true, offline: true });

  try {
    const offsetMin = (await resolveTimePolicy(schoolId)).offsetMinutes;
    const classIds = scope?.allowed ? scope.classIds : undefined;
    const data = await loadPredictions({ schoolId, role, today: schoolLocalToday(offsetMin), offsetMin, classIds });
    return NextResponse.json({ success: true, admin, ownClassesOnly: !!classIds, ...data });
  } catch (err) {
    console.error('[attendance/predictions]', err);
    return NextResponse.json({ error: 'Failed to load predictions' }, { status: 500 });
  }
}
