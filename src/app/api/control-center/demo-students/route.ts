/**
 * PUT /api/control-center/demo-students { kind?: 'students' | 'schools', total: number | null }
 * Set or switch off a demo total (kind defaults to students). XHENVOLT_SUPER_ADMIN only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit } from '@/lib/control/auth';
import { DEMO_KEYS, MAX_DEMO, parseDemo, setDemo, type DemoKind } from '@/lib/control/demo-students';
import { requireControl } from '@/lib/control/guard';

export const runtime = 'nodejs';

export async function PUT(req: NextRequest) {
  const g = await requireControl(req);
  if (g.res) return g.res;
  if (g.user.role !== 'XHENVOLT_SUPER_ADMIN') return NextResponse.json({ error: 'Only a super admin can change this' }, { status: 403 });
  const body = await req.json().catch(() => null) as { kind?: unknown; total?: unknown } | null;
  const kind = (body?.kind ?? 'students') as DemoKind;
  if (kind !== 'students' && kind !== 'schools') return NextResponse.json({ error: 'Unknown demo total' }, { status: 400 });
  const total = body?.total === null ? null : parseDemo(body?.total);
  if (!body || (total === null && body.total !== null)) return NextResponse.json({ error: `Enter a whole number from 1 to ${MAX_DEMO.toLocaleString('en')}` }, { status: 400 });
  if (!(await setDemo(kind, total))) return NextResponse.json({ error: 'Could not save' }, { status: 500 });
  await controlAudit(g.user.id, `demo_${kind}_${total === null ? 'off' : 'set'}`, `platform_settings:${DEMO_KEYS[kind]}`, { total }, clientIp(req));
  return NextResponse.json({ success: true, kind, total });
}
