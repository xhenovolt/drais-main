/**
 * Which ready-made themes schools on one plan may choose.
 *   GET → the plan, its allowed themes (null = all) and the theme each school on it uses now
 *   PUT { themes: string[] | null }
 * Checked by /api/settings/branding when a school saves. A school keeps the theme it already has.
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit } from '@/lib/control/auth';
import { query } from '@/lib/control/db';
import { requireControl, scopeClause } from '@/lib/control/guard';
import { getPlanByCode, setPlanThemes } from '@/lib/control/subscriptions';
import { allowedThemes, themeOf } from '@/lib/theme/school-themes';

export const runtime = 'nodejs';
type Ctx = { params: Promise<{ code: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const g = await requireControl(req, 'plans.view');
  if (g.res) return g.res;
  const plan = await getPlanByCode((await params).code);
  if (!plan) return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
  const scope = scopeClause(g.user, 's.id');
  const rows = (await query(
    `SELECT s.id, s.name, t.primary_color, t.secondary_color, t.accent_color
       FROM schools s LEFT JOIN school_theme_settings t ON t.school_id = s.id
      WHERE s.subscription_plan = ? AND s.deleted_at IS NULL${scope.sql} ORDER BY s.name`, [plan.code, ...scope.params])) as any[];
  return NextResponse.json({
    success: true,
    plan: { code: plan.code, name: plan.name, themes: plan.allowed_themes },
    schools: rows.map((r) => ({ id: Number(r.id), name: r.name, theme: themeOf({ primary: r.primary_color, secondary: r.secondary_color, accent: r.accent_color }) })),
  });
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const g = await requireControl(req, 'plans.edit');
  if (g.res) return g.res;
  const b = await req.json().catch(() => null);
  if (!b || !(b.themes === null || Array.isArray(b.themes))) return NextResponse.json({ error: 'themes is required: a list, or null for all' }, { status: 400 });
  const plan = await getPlanByCode((await params).code);
  if (!plan) return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
  const themes = allowedThemes(b.themes);
  await setPlanThemes(plan.code, themes);
  await controlAudit(g.user.id, 'plan_themes_saved', `plans:${plan.code}`, { before: plan.allowed_themes, after: themes }, clientIp(req));
  return NextResponse.json({ success: true, themes });
}
