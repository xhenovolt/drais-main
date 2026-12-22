/**
 * GET /api/attendance/insight-reports?report=&role=student|staff&period=week|month|term|year&date=&exam=
 * Named people, so: learners for admins, directors of studies and teachers (own classes only); staff for admins only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { checkModule } from '@/lib/auth/requireModule';
import { canAny } from '@/lib/rbac/fallback';
import { getDbMode } from '@/lib/db/db-mode';
import { schoolLocalToday } from '@/lib/datetime/local-date';
import { resolveTimePolicy } from '@/lib/attendance/device-clock';
import { classScopeFor } from '@/lib/attendance/insights/access';
import { loadReport, REPORTS, type ReportName } from '@/lib/attendance/insights/report-data';
import type { PeriodKind } from '@/lib/attendance/insights/timeline';

export const runtime = 'nodejs';
const KINDS = ['week', 'month', 'term', 'year'];

export async function GET(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { schoolId } = session;
  const denied = await checkModule(schoolId, 'attendance');
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const report = sp.get('report') as ReportName, kind = sp.get('period') ?? 'term', date = sp.get('date');
  // Punctuality is about staff; the weekly summary, marks and learning time are about learners.
  const role = report === 'punctuality' ? 'staff' : ['weekly', 'marks', 'lost'].includes(report) ? 'student' : sp.get('role') ?? 'student';
  if (!REPORTS.includes(report) || !KINDS.includes(kind) || (role !== 'student' && role !== 'staff')
    || (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))))) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const gate = { userId: session.userId, schoolId, isSuperAdmin: !!session.isSuperAdmin };
  const admin = await canAny(gate, [], ['admin']);
  const scope = role === 'student' ? await classScopeFor(gate, session.staffId ?? null) : null;
  if (role === 'staff' ? !admin : !scope?.allowed || !scope.individuals) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
  if (getDbMode() === 'local-sqlite') return NextResponse.json({ success: true, offline: true });

  try {
    const offsetMin = (await resolveTimePolicy(schoolId)).offsetMinutes;
    const today = schoolLocalToday(offsetMin);
    const data = await loadReport({
      schoolId, report, role, kind: kind as PeriodKind, date: date && date < today ? date : today, today, offsetMin,
      classIds: scope?.allowed ? scope.classIds : undefined, examId: Number(sp.get('exam')) || undefined,
    });
    return NextResponse.json({ success: true, admin, ownClassesOnly: !!(scope?.allowed && scope.classIds), ...data });
  } catch (err) {
    console.error('[attendance/insight-reports]', err);
    return NextResponse.json({ error: 'Failed to load report' }, { status: 500 });
  }
}
