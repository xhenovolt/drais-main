/**
 * How the DRAIS login and sign-up pages look (themes.login).
 *   GET                                     draft, what is live, and earlier versions
 *   POST { action: 'draft', design }        keep a draft; visitors see nothing new
 *   POST { action: 'publish', design }      make it live
 *   POST { action: 'restore', id }          make an earlier version live again
 *   POST { action: 'original' }             back to the original pages
 *   POST { action: 'greetings', greetings } what the login page says on holidays (live at once)
 */
import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { clientIp, controlAudit } from '@/lib/control/auth';
import { requireControl } from '@/lib/control/guard';
import { controlCan } from '@/lib/control/permissions';
import { cleanDesign } from '@/lib/theme/login-design';
import { cleanGreetings } from '@/lib/theme/greetings';
import { getDesignState, getGreetings, published, saveDesignState, saveGreetings } from '@/lib/theme/login-store';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const g = await requireControl(req, 'themes.view');
  if (g.res) return g.res;
  return NextResponse.json({ success: true, can_edit: controlCan(g.user, 'themes.login'), ...(await getDesignState()), greetings: await getGreetings() });
}

export async function POST(req: NextRequest) {
  const g = await requireControl(req, 'themes.login');
  if (g.res) return g.res;
  const b = await req.json().catch(() => ({}));
  const refresh = () => { for (const p of ['/login', '/signup', '/auth/login', '/forgot-password']) revalidatePath(p); };
  if (b.action === 'greetings') {
    const before = await getGreetings(); const after = cleanGreetings(b.greetings);
    try { await saveGreetings(after); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
    await controlAudit(g.user.id, 'login_greetings_saved', 'platform_settings:login_greetings', { before, after }, clientIp(req));
    refresh();
    return NextResponse.json({ success: true });
  }
  const now = await getDesignState();
  const by = g.user.name || 'Operator';
  let next; let did: string;
  if (b.action === 'draft' && b.design) { next = { ...now, draft: cleanDesign(b.design) }; did = 'login_design_draft_saved'; }
  else if (b.action === 'publish' && b.design) { next = published(now, cleanDesign(b.design), by); did = 'login_design_published'; }
  else if (b.action === 'original') { next = published(now, null, by); did = 'login_design_removed'; }
  else if (b.action === 'restore') {
    const v = now.past.find((x) => x.id === String(b.id));
    if (!v) return NextResponse.json({ error: 'That version is no longer kept.' }, { status: 404 });
    next = published(now, v.design, by); did = 'login_design_restored';
  } else return NextResponse.json({ error: 'Nothing to do' }, { status: 400 });

  try { await saveDesignState(next); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
  await controlAudit(g.user.id, did, 'platform_settings:login_design', did.endsWith('draft_saved') ? { draft: next.draft } : { before: now.live?.design ?? null, after: next.live?.design ?? null, restored: b.action === 'restore' ? String(b.id) : undefined }, clientIp(req));
  // The pages are kept ready-made (see LoginDesignLayout): make them again now.
  if (b.action !== 'draft') refresh();
  return NextResponse.json({ success: true, ...next });
}
