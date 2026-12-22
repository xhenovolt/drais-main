/**
 * GET /api/attendance/group-analysis?period=week|month|term|year&date=&by=class|stream|gender|residence&class=&sex=male|female
 * Totals only, no names: anyone who may see class attendance; teachers receive their own classes only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { checkModule } from '@/lib/auth/requireModule';
import { getDbMode } from '@/lib/db/db-mode';
import { schoolLocalToday } from '@/lib/datetime/local-date';
import { resolveTimePolicy } from '@/lib/attendance/device-clock';
import { classScopeFor } from '@/lib/attendance/insights/access';
import { loadGroupAnalysis } from '@/lib/attendance/insights/group-data';
import type { Breakdown } from '@/lib/attendance/insights/group';
import type { PeriodKind } from '@/lib/attendance/insights/timeline';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { schoolId } = session;
  const denied = await checkModule(schoolId, 'attendance');
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const kind = sp.get('period') ?? 'term', by = sp.get('by') ?? 'class', date = sp.get('date'), sex = sp.get('sex'), classId = Number(sp.get('class') ?? 0);
  if (!['week', 'month', 'term', 'year'].includes(kind) || !['class', 'stream', 'gender', 'residence'].includes(by) || (sex && sex !== 'male' && sex !== 'female')
    || !Number.isInteger(classId) || classId < 0 || (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))))) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  const scope = await classScopeFor({ userId: session.userId, schoolId, isSuperAdmin: !!session.isSuperAdmin }, session.staffId ?? null);
  if (!scope.allowed) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
  if (getDbMode() === 'local-sqlite') return NextResponse.json({ success: true, offline: true });

  try {
    const today = schoolLocalToday((await resolveTimePolicy(schoolId)).offsetMinutes);
    const data = await loadGroupAnalysis(
      { schoolId, kind: kind as PeriodKind, date: date && date < today ? date : today, today, classIds: scope.classIds },
      { classId: classId || undefined, sex: (sex as 'male' | 'female' | null) ?? undefined }, by as Breakdown,
    );
    return NextResponse.json({ success: true, ownClassesOnly: !!scope.classIds, noTerm: !data, ...data });
  } catch (err) {
    console.error('[attendance/group-analysis]', err);
    return NextResponse.json({ error: 'Failed to load analysis' }, { status: 500 });
  }
}
