/**
 * Control Center — subscription plan catalog API (Roadmap P5 / full CRUD).
 *   GET             → all plans + per-plan school count + the module catalog
 *   POST            → create/update a plan { code, name, tier?, limits?, features?, is_active? }
 *   DELETE ?code=   → remove a plan (refused while schools are still assigned)
 * Read requires a control session; write/delete require canManage. Audited.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getControlSession, controlAudit, clientIp } from '@/lib/control/auth';
import { denied } from '@/lib/control/guard';
import { controlCan } from '@/lib/control/permissions';
import { listPlans, upsertPlan, deletePlan, getPlanByCode, onlinePriceError, setOnlinePrices, setPlanAccess, setPlanThemes, type OnlinePrices } from '@/lib/control/subscriptions';
import { MODULE_CATALOG } from '@/lib/school-modules';
import { query } from '@/lib/control/db';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!['plans.view', 'schools.view'].some((p) => controlCan(user, p))) return denied('plans.view');
  const plans = await listPlans().catch(() => []);
  const counts = (await query(
    `SELECT subscription_plan code, COUNT(*) n FROM schools
      WHERE deleted_at IS NULL AND subscription_plan IS NOT NULL GROUP BY subscription_plan`, [],
  ).catch(() => [])) as any[];
  const byCode = new Map(counts.map((r: any) => [r.code, Number(r.n)]));
  return NextResponse.json({
    success: true,
    plans: plans.map(p => ({ ...p, schools: byCode.get(p.code) || 0 })),
    module_catalog: MODULE_CATALOG.map(m => ({ code: m.code, label: m.label })),
  });
}

export async function POST(req: NextRequest) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!['plans.create', 'plans.edit'].some((p) => controlCan(user, p))) return denied('plans.edit');

  const b = await req.json().catch(() => null);
  if (!b?.code || !b?.name) return NextResponse.json({ error: 'code and name are required' }, { status: 400 });

  const prices: OnlinePrices | null = 'price_month_ugx' in b || 'price_term_ugx' in b || 'price_year_ugx' in b
    ? { price_month_ugx: Number(b.price_month_ugx) || null, price_term_ugx: Number(b.price_term_ugx) || null, price_year_ugx: Number(b.price_year_ugx) || null } : null;
  const wrong = prices && onlinePriceError(prices, Number(b.installation_fee) || 0);
  if (wrong) return NextResponse.json({ error: wrong }, { status: 400 });

  try {
    const money = (p: Awaited<ReturnType<typeof getPlanByCode>>) => p && { price: p.price, installation: p.installation_fee, month: p.price_month_ugx, term: p.price_term_ugx, year: p.price_year_ugx };
    const before = await getPlanByCode(String(b.code).trim().toLowerCase().replace(/[^a-z0-9_]/g, '_'));
    const plan = await upsertPlan({
      code: String(b.code), name: String(b.name), tier: Number(b.tier) || 0,
      limits: b.limits && typeof b.limits === 'object' ? b.limits : {},
      features: Array.isArray(b.features) ? b.features.map(String) : [],
      is_active: b.is_active !== false,
      price: Number(b.price) || 0, installation_fee: Number(b.installation_fee) || 0,
      currency: b.currency ? String(b.currency) : 'UGX',
      billing_cycle: b.billing_cycle, installments: Number(b.installments) || 1,
      deliverables: Array.isArray(b.deliverables) ? b.deliverables.map(String) : [],
    });
    if (prices) await setOnlinePrices(plan.code, prices);
    // A duplicated plan keeps the original's restrictions; losing them silently would open everything again.
    const source = b._copyOf ? await getPlanByCode(String(b._copyOf)) : null;
    if (source && source.code !== plan.code) await setPlanAccess(plan.code, { features: plan.features, enforce: source.enforce_features, blockedRoutes: source.blocked_routes });
    if (source?.allowed_themes && source.code !== plan.code) await setPlanThemes(plan.code, source.allowed_themes);
    await controlAudit(user.id, 'plan_saved', `plans:${plan.code}`, { name: plan.name, tier: plan.tier, old: money(before), new: money(await getPlanByCode(plan.code)) }, clientIp(req));
    return NextResponse.json({ success: true, plan });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Failed to save plan' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!controlCan(user, 'plans.delete')) return denied('plans.delete');
  const code = new URL(req.url).searchParams.get('code');
  if (!code) return NextResponse.json({ error: 'code is required' }, { status: 400 });
  const res = await deletePlan(code, user.id, clientIp(req));
  if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 409 });
  return NextResponse.json({ success: true });
}
