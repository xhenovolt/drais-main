/**
 * GET /api/attendance/person-timeline?personId=&role=student|staff&period=week|month|term|year&date=
 * One person's attendance. Learners: admins, directors of studies, and teachers of the learner's class.
 * Staff: admins only. Someone the caller may not see reads exactly like someone who does not exist.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { checkModule } from '@/lib/auth/requireModule';
import { canAny } from '@/lib/rbac/fallback';
import { getDbMode } from '@/lib/db/db-mode';
import { schoolLocalToday } from '@/lib/datetime/local-date';
import { resolveTimePolicy } from '@/lib/attendance/device-clock';
import { classScopeFor } from '@/lib/attendance/insights/access';
import { loadPerson, loadTimeline } from '@/lib/attendance/insights/timeline-data';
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
  const personId = Number(sp.get('personId')), role = sp.get('role'), kind = sp.get('period') ?? 'term', date = sp.get('date');
  if (!Number.isInteger(personId) || personId <= 0 || (role !== 'student' && role !== 'staff') || !KINDS.includes(kind)
    || (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))))) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  if (getDbMode() === 'local-sqlite') return NextResponse.json({ success: true, offline: true });

  try {
    const gate = { userId: session.userId, schoolId, isSuperAdmin: !!session.isSuperAdmin };
    const hidden = () => NextResponse.json({ error: 'Not available' }, { status: 404 });
    const scope = role === 'student' ? await classScopeFor(gate, session.staffId ?? null) : null;
    if (role === 'staff' ? !(await canAny(gate, [], ['admin'])) : !scope?.allowed || !scope.individuals) return hidden();
    const person = await loadPerson(schoolId, role, personId);
    if (!person) return hidden();
    if (scope?.allowed && scope.classIds && !person.classIds.some((c) => scope.classIds!.includes(c))) return hidden();

    const offsetMin = (await resolveTimePolicy(schoolId)).offsetMinutes;
    const today = schoolLocalToday(offsetMin);
    const timeline = await loadTimeline({
      schoolId, role, personId, person, kind: kind as PeriodKind, date: date && date < today ? date : today, today, offsetMin,
    });
    return NextResponse.json({ success: true, name: person.name, today, noTerm: !timeline, ...timeline });
  } catch (err) {
    console.error('[attendance/person-timeline]', err);
    return NextResponse.json({ error: 'Failed to load attendance' }, { status: 500 });
  }
}
