/**
 * What schools on one plan may open.
 *   GET → the plan, every school-facing page and API with the feature it belongs to, and the schools on the plan
 *   PUT { features: string[], enforce: boolean, blocked_routes: string[] }
 * Enforced by src/middleware.ts within about 20 seconds of saving.
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit } from '@/lib/control/auth';
import { query } from '@/lib/control/db';
import { requireControl, scopeClause } from '@/lib/control/guard';
import { getPlanByCode, setPlanAccess } from '@/lib/control/subscriptions';
import { isAlwaysOpen } from '@/lib/modules/access';
import { ROUTE_CATALOG } from '@/lib/modules/catalog';
import { MODULE_CATALOG } from '@/lib/school-modules';
import { isModuleCode } from '@/lib/school-modules-codes';

export const runtime = 'nodejs';
type Ctx = { params: Promise<{ code: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const g = await requireControl(req, 'plans.view');
  if (g.res) return g.res;
  const { code } = await params;
  const plan = await getPlanByCode(code);
  if (!plan) return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
  const scope = scopeClause(g.user, 's.id');
  const rows = (await query(
    `SELECT s.id, s.name, m.module_code FROM schools s LEFT JOIN school_modules m ON m.school_id = s.id AND m.is_enabled = 0
      WHERE s.subscription_plan = ? AND s.deleted_at IS NULL${scope.sql} ORDER BY s.name`, [code, ...scope.params])) as any[];
  const schools = new Map<number, { id: number; name: string; off: string[] }>();
  for (const r of rows) {
    const s = schools.get(Number(r.id)) ?? { id: Number(r.id), name: r.name, off: [] };
    if (r.module_code) s.off.push(r.module_code);
    schools.set(s.id, s);
  }
  return NextResponse.json({
    success: true,
    plan: { code: plan.code, name: plan.name, features: plan.features, enforce: plan.enforce_features, blocked_routes: plan.blocked_routes },
    features: MODULE_CATALOG.map((m) => ({ code: m.code, label: m.label, description: m.description })),
    routes: ROUTE_CATALOG,
    schools: [...schools.values()],
  });
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const g = await requireControl(req, 'plans.edit');
  if (g.res) return g.res;
  const { code } = await params;
  const b = await req.json().catch(() => null);
  if (!Array.isArray(b?.features) || !Array.isArray(b?.blocked_routes) || typeof b?.enforce !== 'boolean') {
    return NextResponse.json({ error: 'features, blocked_routes and enforce are required' }, { status: 400 });
  }
  const before = await getPlanByCode(code);
  if (!before) return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
  const known = new Set(ROUTE_CATALOG.map((r) => r.path));
  const blocked: string[] = [...new Set((b.blocked_routes as unknown[]).map(String))];
  // A route removed from the code since it was blocked may stay on the list; a new one must exist and be blockable.
  const bad = blocked.find((r) => !before.blocked_routes.includes(r) && (!known.has(r) || isAlwaysOpen(r)));
  if (bad) return NextResponse.json({ error: `${bad.slice(0, 120)} cannot be blocked` }, { status: 400 });
  // Codes the system has no feature for (parent_portal, hr) stay on the plan untouched.
  const features = [...new Set([...before.features.filter((f) => !isModuleCode(f)), ...(b.features as unknown[]).filter(isModuleCode)])];
  await setPlanAccess(code, { features, enforce: b.enforce, blockedRoutes: blocked });
  await controlAudit(g.user.id, 'plan_access_saved', `plans:${code}`, {
    before: { features: before.features, enforce: before.enforce_features, blocked_routes: before.blocked_routes },
    after: { features, enforce: b.enforce, blocked_routes: blocked },
  }, clientIp(req));
  return NextResponse.json({ success: true });
}
