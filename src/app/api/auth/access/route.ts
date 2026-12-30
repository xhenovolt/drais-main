/** GET /api/auth/access — what the signed-in user may open: their school's subscription, and their own roles. Called by the middleware, which cannot reach the database itself. */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { getSchoolAccess } from '@/lib/modules/school-access';
import { getSubscriptionInfo } from '@/lib/subscription';
import { getRoleAccess } from '@/lib/rbac/role-access-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const [school, role, sub] = await Promise.all([getSchoolAccess(session.schoolId), getRoleAccess(session), getSubscriptionInfo(session.schoolId)]);
  return NextResponse.json({ ...school, role, expired: sub?.state === 'expired' }, { headers: { 'Cache-Control': 'no-store' } });
}
