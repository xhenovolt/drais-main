/**
 * How the Control Center itself looks. It has nothing to do with any school's theme.
 *   GET → for every signed-in operator, because every page is drawn with it
 *   PUT { code, look } | { reset: true } → themes.edit
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit } from '@/lib/control/auth';
import { requireControl } from '@/lib/control/guard';
import { controlCan } from '@/lib/control/permissions';
import { lookEntry, mergeLook } from '@/lib/theme/look';
import { getConsoleLook, saveConsoleLook } from '@/lib/theme/look-store';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const g = await requireControl(req);
  if (g.res) return g.res;
  const now = await getConsoleLook();
  return NextResponse.json({ success: true, can_edit: controlCan(g.user, 'themes.edit'), current: { code: now?.code ?? null, look: now?.look ?? null } });
}

export async function PUT(req: NextRequest) {
  const g = await requireControl(req, 'themes.edit');
  if (g.res) return g.res;
  const b = await req.json().catch(() => ({}));
  const entry = b.reset === true ? null : lookEntry(b.code);
  if (!entry && b.reset !== true) return NextResponse.json({ error: 'That theme does not exist. Choose another one.' }, { status: 400 });
  const before = await getConsoleLook();
  const next = entry ? { code: entry.code, look: mergeLook(entry.look, b.look) } : null;
  await saveConsoleLook(next);
  if (JSON.stringify(await getConsoleLook()) !== JSON.stringify(next)) return NextResponse.json({ error: 'The theme could not be saved. Try again.' }, { status: 500 });
  await controlAudit(g.user.id, 'console_theme_saved', 'platform_settings:console_look', { before, after: next }, clientIp(req));
  return NextResponse.json({ success: true });
}
