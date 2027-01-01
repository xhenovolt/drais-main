/**
 * POST /api/control-center/schools/provision — one-click new-school onboarding
 * (P20). Creates school + SuperAdmin + first admin (forced password reset) and
 * assigns a plan. Requires the schools.manage capability. Audited.
 */
import { after, NextRequest, NextResponse } from 'next/server';
import { getControlSession, clientIp } from '@/lib/control/auth';
import { isScoped } from '@/lib/control/guard';
import { controlCan } from '@/lib/control/permissions';
import { validateProvisionInput, provisionSchool } from '@/lib/control/provisioning';
import { schoolsNamed } from '@/lib/control/school-record';
import { confirmAfterChange } from '@/lib/subscriptions/confirmation';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!controlCan(user, 'schools.create')) {
    return NextResponse.json({ error: 'You do not have permission to provision schools' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = validateProvisionInput(body || {});
  if (!parsed.ok) {
    const reason = 'reason' in parsed ? parsed.reason : 'Invalid input';
    return NextResponse.json({ error: reason }, { status: 400 });
  }

  // Two schools can share a name, so this only asks. The person says yes with same_name_ok.
  if (body?.same_name_ok !== true) {
    const same = await schoolsNamed(parsed.value.name);
    if (same.length) {
      const where = isScoped(user) ? '' : same.map((s) => s.district).filter(Boolean).join(', ');
      return NextResponse.json({ error: `DRAIS already has a school called ${same[0].name}${where ? ` (${where})` : ''}.`, code: 'SAME_NAME' }, { status: 409 });
    }
  }

  const res = await provisionSchool(parsed.value, user.id, clientIp(req));
  if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 400 });

  if (res.plan && res.schoolId) after(() => confirmAfterChange(res.schoolId!, user.id, clientIp(req)));
  return NextResponse.json({
    success: true,
    school_id: res.schoolId,
    admin_email: res.adminEmail,
    temp_password: res.tempPassword,
    plan: res.plan,
  });
}
