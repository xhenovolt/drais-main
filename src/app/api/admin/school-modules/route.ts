import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { getSchoolAccess } from '@/lib/modules/school-access';
import { getRoleAccess } from '@/lib/rbac/role-access-server';
import { getSchoolModuleStatus, MODULE_CATALOG } from '@/lib/school-modules';

/**
 * GET /api/admin/school-modules → what the caller's own school may open, and what the caller's roles may (for the menus).
 *
 * Read-only on purpose. Until 2026-12 a school's own super admin could POST here and switch a feature back on
 * after Xhenvolt had switched it off. Features follow the subscription, so they are set in the Control Center only
 * (Schools → Features, Plans → Routes).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }
  const [modules, access, role] = await Promise.all([getSchoolModuleStatus(session.schoolId), getSchoolAccess(session.schoolId), getRoleAccess(session)]);
  return NextResponse.json({
    success: true,
    schoolId: session.schoolId,
    catalog: MODULE_CATALOG,
    modules: modules.map((m) => ({ ...m, isEnabled: !access.off.some((o) => o.code === m.code) })),
    access,
    role,
  });
}

export async function POST(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }
  return NextResponse.json({ error: "Features follow your school's subscription. Contact DRAIS support to change them." }, { status: 403 });
}
