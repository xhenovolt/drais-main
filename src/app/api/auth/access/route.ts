/** GET /api/auth/access — what the signed-in user's school may open. Called by the middleware, which cannot reach the database itself. */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { getSchoolAccess } from '@/lib/modules/school-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  return NextResponse.json(await getSchoolAccess(session.schoolId), { headers: { 'Cache-Control': 'no-store' } });
}
