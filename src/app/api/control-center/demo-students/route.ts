/** PUT /api/control-center/demo-students { total: number | null } — set or switch off the demo learner total. XHENVOLT_SUPER_ADMIN only. */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit } from '@/lib/control/auth';
import { MAX_DEMO, parseDemo, setDemoStudents } from '@/lib/control/demo-students';
import { requireControl } from '@/lib/control/guard';

export const runtime = 'nodejs';

export async function PUT(req: NextRequest) {
  const g = await requireControl(req);
  if (g.res) return g.res;
  if (g.user.role !== 'XHENVOLT_SUPER_ADMIN') return NextResponse.json({ error: 'Only a super admin can change this' }, { status: 403 });
  const body = await req.json().catch(() => null) as { total?: unknown } | null;
  const total = body?.total === null ? null : parseDemo(body?.total);
  if (!body || (total === null && body.total !== null)) return NextResponse.json({ error: `Enter a whole number from 1 to ${MAX_DEMO.toLocaleString('en')}` }, { status: 400 });
  if (!(await setDemoStudents(total))) return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  await controlAudit(g.user.id, total === null ? 'demo_students_off' : 'demo_students_set', 'platform_settings:control_demo_students', { total }, clientIp(req));
  return NextResponse.json({ success: true, total });
}
