/** GET/PUT /api/attendance/settings/predictions — limits used by the attendance predictions. School admins only. */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { canAny } from '@/lib/rbac/fallback';
import { loadPredictionSettings, savePredictionSettings } from '@/lib/attendance/insights/prediction-data';

export const runtime = 'nodejs';

async function handle(req: NextRequest, save: boolean) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { schoolId } = session;
  if (!(await canAny({ userId: session.userId, schoolId, isSuperAdmin: !!session.isSuperAdmin }, [], ['admin']))) {
    return NextResponse.json({ error: 'Only a school admin can change this' }, { status: 403 });
  }
  try {
    if (!save) return NextResponse.json({ success: true, settings: await loadPredictionSettings(schoolId) });
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
    return NextResponse.json({ success: true, settings: await savePredictionSettings(schoolId, body) });
  } catch (err) {
    console.error('[attendance/settings/predictions]', err);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
export const GET = (req: NextRequest) => handle(req, false);
export const PUT = (req: NextRequest) => handle(req, true);
